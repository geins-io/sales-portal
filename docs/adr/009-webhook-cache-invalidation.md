---
title: Webhook-based config cache invalidation
status: accepted
created: 2026-02-16
updated: 2026-09-25
tags: [caching, webhooks, security]
---

# ADR-009: Webhook-Based Config Cache Invalidation

## Context

Tenant configuration is cached in two layers:

1. **KV storage** — `tenant:id:<hostname>` and `tenant:config:<storefront key>` entries
2. **Nitro handler cache** — SWR with 1-hour TTL on `/api/config`

When a merchant updates store settings in Geins Studio, stale config can persist for up to an hour. We need a way for Studio to notify us so we can bust the cache immediately.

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

### Cache busting

On a valid webhook, we invalidate:

1. KV storage: `tenant:id:<hostname>` for every hostname the config claims, plus
   `tenant:config:<storefront key>`
2. Nitro handler cache for `/api/config` and `/api/markets`
3. In-process: Geins SDK instances (`clearSdkCache`) and the negative tenant cache
   (`clearNegativeCache`) — note this clears only the hostname in the payload, not the aliases
   step 1 covers, so a negatively-cached alias survives its 5-minute TTL

The CMS LRUs and `/api/resolve-url` are left to their own short TTLs.

The Nitro key is derived in `server/utils/webhook-handler.ts` from a Nitro internal
(`nitro/handlers:_:<configResponseCacheKey>.json`, the hex of the config key, which Nitro's
non-word stripping leaves unchanged), and so is the `/api/markets` key
(`nitro/handlers:markets:<hex storefront key>.json`, from `marketsResponseCacheKey`), so a Nitro
major upgrade should re-verify both — a mismatch fails silently and serves stale settings for up
to the one-hour TTL.

**Amended 2026-09-25:** the storefront key replaced `tenantId` in every key above. The merchant
API answers the Geins account name as `tenantId` for every channel of an account, so two channels
shared one KV entry, one `/api/config` entry and one SDK instance, and a webhook for one cleared
the other. The key is now `{accountName}:{channel}|{tld}` (`storefrontKey()` in
`server/utils/tenant.ts`), falling back to the hostname when account or channel is empty. The
`/api/config` handler key is hex-encoded because Nitro strips non-word characters, which would
otherwise store `shop1:2|se` and `shop:12|se` as one entry.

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

- Config updates propagate immediately instead of waiting up to 1 hour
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
