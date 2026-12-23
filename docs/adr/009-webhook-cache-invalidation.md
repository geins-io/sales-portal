---
title: Webhook-based config cache invalidation
status: accepted
created: 2026-02-16
updated: 2026-12-23
tags: [caching, webhooks, security]
---

# ADR-009: Webhook-Based Config Cache Invalidation

## Context

Tenant configuration is cached in KV storage, as `tenant:id:<hostname>` and
`tenant:config:<storefront key>` entries. `/api/config` maps it from the request on every call and
has no cache of its own. The storefront's channel markets, which `/api/markets` answers from, are
cached beside it in Nitro's function cache (`getChannelMarkets`, SWR with 1-hour TTL).

When a merchant updates store settings in Geins Studio, the stored config stays stale until something renews it. We need a way for Studio to notify us so the new settings show immediately.

### Security constraints

- The sales-portal repo is **open source** — secrets in code are visible.
- The merchant API (`merchantapi.geins.io/store-settings`) exposes the tenant's `apiKey` without authentication — anyone can obtain a tenant's API key.
- Using the API key as a webhook signing secret would be **forgeable** (visible in code + obtainable from the API).

## Decision

### Signed timestamp (Stripe-style)

The signature header uses the format `t=<unix_seconds>,v1=<hex_hmac>`:

```
x-webhook-signature: t=1700000000,v1=abc123def456...
```

The **signed payload** is `${timestamp}.${rawBody}` — the timestamp comes from the header, not the body. This binds the timestamp to the signature cryptographically, preventing an attacker from replaying a valid signature with a different timestamp.

HMAC is computed as `HMAC-SHA256(signed_payload, shared_secret)` and compared using `crypto.timingSafeEqual`.

### Delivery ID deduplication (`x-webhook-id`)

Each delivery includes a unique `x-webhook-id` header (UUID recommended). The receiver stores processed IDs in KV (`webhook:processed:<id>`) and rejects duplicates with `409 Conflict`. This prevents duplicate processing from retries. Each ID is kept for 24 hours (`WEBHOOK_DEDUP_TTL_SECONDS`), well past the 5-minute timestamp window, so the keys don't accumulate in a Redis `kv`.

### Body size limit (64 KB)

Requests with `Content-Length` exceeding 64 KB are rejected with `413 Payload Too Large` before reading the body. The actual body size is also checked after reading to catch spoofed `Content-Length` headers.

### Key rotation

`NUXT_WEBHOOK_SECRET` supports comma-separated values: `current_key,old_key`. The receiver tries each key in order and accepts on the first match. This allows zero-downtime secret rotation:

1. Add new key: `NUXT_WEBHOOK_SECRET=new_key,old_key`
2. Update sender to sign with `new_key`
3. Remove old key: `NUXT_WEBHOOK_SECRET=new_key`

### Open mode when no secret is configured

If `NUXT_WEBHOOK_SECRET` is unset (length 0 after `parseSecrets`), the receiver runs in **open mode**: signature parsing, replay-window validation, and the `x-webhook-id` requirement are all skipped. Rate limiting (10/min/IP) and body/hostname validation still apply.

Why this is acceptable: the previous behaviour returned `500 INTERNAL_ERROR` on every call when the secret hadn't been deployed, leaving operators with no way to bust caches except a redeploy. Open mode trades cryptographic auth for operational availability — the rate limiter remains the primary abuse defence in this state. Every accepted unauthenticated call logs `[webhook] No secret configured — accepting unauthenticated invalidation request from <ip>` so the gap is visible in observability.

This is a fallback, not a posture. Set `NUXT_WEBHOOK_SECRET` as soon as the env supports it; the receiver upgrades to signed mode automatically on the next request.

### Timestamp replay protection

Requests older than 5 minutes are rejected. This prevents replay attacks with captured valid signatures.

### Refresh, not delete

On a valid webhook we fetch the store's settings from the merchant API and store them, and answer
200 once that is done: Studio waits for the answer inside its save. The stored config is never
deleted first, so a merchant API that is down or answers something unreadable leaves the store
running on what it had.

- A hostname the merchant API does not know may be an alias taken off the store, so the store's
  other hostnames are asked too. The config is removed only when every one of them is unknown.
- What the receiving instance built from the config is cleared whether or not the answer changed:
  the Geins SDK instance (`clearSdkCache`), the storefront's channel markets in Nitro's function
  cache, and the negative tenant cache for the store's hostnames. Other instances sharing the `kv`
  clear theirs when they read a changed answer.
- A hostname with no stored config is not fetched; only the clearing runs.

### Age

Studio does not always send the webhook. A stored config 60 minutes old or more is therefore
still used, and refreshed once that response is sent, so the page that finds it old does not mix
old and new settings. At most once a minute per storefront. This refresh never removes a config,
and clears the items above only when the answer changed.

Where the webhook arrives, a Studio save shows at once. Where it does not (dev, the staging slot, or
a production save Studio sent no webhook for), it shows after up to 60 minutes and one page view.

`tenant:config:<storefront key>` holds `{ answer, fetchedAt }`: the merchant API's JSON as received
and when it was asked for. Each instance builds its `TenantConfig` from it once per answer and
keeps it in memory. An answer asked for before the stored one is ignored, so an age refresh that
was under way during a save cannot undo the webhook's.

The CMS LRUs and `/api/resolve-url` are left to their own short TTLs.

The Nitro key is derived in `server/utils/tenant.ts` from a Nitro internal
(`nitro/functions:channel-markets:<hex storefront key>.json`, from `marketsResponseCacheKey`).
Nitro stores a cached function's key unescaped and a colon in it becomes a storage level, so hex
keeps the storefront key one flat segment. A Nitro major upgrade should re-verify the format — a
mismatch fails silently and serves stale markets for up to the one-hour TTL, plus the one request
that triggers the refresh.

**Amended 2026-09-25:** the storefront key replaced `tenantId` in every key above. The merchant
API answers the Geins account name as `tenantId` for every channel of an account, so two channels
shared one KV entry and one SDK instance, and a webhook for one cleared the other. The key is now
`{accountName}:{channel}|{tld}` (`storefrontKey()` in `server/utils/tenant.ts`), falling back to
the hostname when account or channel is empty.

**Amended 2026-12-22:** the Nitro handler caches on `/api/config` and `/api/markets` are removed.
Both only reshaped data that was already on the request or cached one step down, so they saved no
work, while `/api/config` kept a second copy that could lag the stored config by an hour and
stored one entry per `?preview=1` request that nothing removed.

**Amended 2026-12-22 (refresh):** the webhook refreshes the stored config instead of deleting it,
and a stored config has an age. Deleting it made the store depend on the merchant API answering the
next request: 503 while it was down, and 404 for 5 minutes after an unreadable answer. A lost
webhook left old settings until the next deploy.

### Payload contract

```
POST /api/internal/webhook/config-refresh
Headers:
  x-webhook-signature: t=<unix_seconds>,v1=<hex_hmac>
  x-webhook-id: <unique_string>
  content-type: application/json
Body:
  { "hostname": "alpha.example" }
```

- **Signed payload** = `${timestamp}.${rawBody}` — timestamp from header, NOT in body
- **HMAC** = `HMAC-SHA256(signed_payload, shared_secret).hex()`
- **Webhook ID** must be unique per delivery (UUID recommended)
- **Body max** 64 KB

## Consequences

**Positive:**

- Config updates propagate immediately
- Signing secret is never exposed in code or API responses
- Stripe-style signed timestamp binds the timestamp cryptographically to the payload
- Delivery ID dedup prevents duplicate processing from retries
- Body size limit protects against oversized payloads
- Key rotation enables zero-downtime secret changes
- Handler logic is fully testable without H3 — plain data in, result out

**Negative:**

- Rate limiting (10 req/min per IP) keys on the client address App Service appends to
  `X-Forwarded-For` (`NUXT_TRUSTED_PROXY_HOPS`); entries the client sends itself are ignored.
  In Litium Cloud the edge sets the header and its first entry is used
- Requires coordination with Geins to configure the shared secret
- Single shared secret (not per-tenant) — compromise means all tenants are affected
- Rate limiter uses KV storage (`useStorage('kv')`): a per-process memory store by default, so
  limits apply per instance, and shared across instances when `kv` is on Redis
  (`NUXT_STORAGE_DRIVER=redis`)
- Processed delivery IDs expire after 24 hours on Redis; the memory driver ignores the TTL, so there
  they last until the instance restarts
