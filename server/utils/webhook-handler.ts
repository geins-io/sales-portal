import { RateLimiter } from './rate-limiter';
import { createAppError, ErrorCode } from './errors';
import {
  MAX_WEBHOOK_BODY_SIZE,
  parseSignatureHeader,
  verifyWithSecrets,
  validateTimestamp,
} from './webhook';
import {
  tenantIdKey,
  tenantConfigKey,
  configResponseCacheKey,
  MARKETS_CACHE_NAME,
  CHANNEL_MARKETS_CACHE_NAME,
  marketsResponseCacheKey,
  collectAllHostnames,
  clearNegativeCache,
} from './tenant';
import { clearSdkCache } from '../services/_sdk';
import type { TenantConfig } from '#shared/types/tenant-config';
import { KV_STORAGE_KEYS } from '../../shared/constants/storage';
import { logger } from './logger';

const rateLimiter = new RateLimiter({
  limit: 10,
  windowMs: 60_000,
  prefix: 'webhook',
});

export interface WebhookRequest {
  clientIp: string;
  secrets: string[];
  rawBody: string | undefined;
  signatureHeader: string | undefined;
  webhookId: string | undefined;
  contentLength: number;
}

/**
 * How long a processed delivery ID is kept, in seconds. Long enough to outlast
 * any retry of the same delivery (a signed one is refused anyway once its
 * timestamp is 5 minutes old); without a limit the keys would pile up for
 * ever in a Redis `kv`. The memory driver ignores it, and loses them on
 * restart.
 */
export const WEBHOOK_DEDUP_TTL_SECONDS = 24 * 60 * 60;

export interface KvStorage {
  getItem<T>(key: string): Promise<T | null>;
  setItem(
    key: string,
    value: unknown,
    options?: { ttl?: number },
  ): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export interface CacheStorage {
  removeItem(key: string): Promise<void>;
}

/**
 * Core webhook handler logic for config cache invalidation.
 * Accepts plain data — no H3 dependency.
 *
 * Security mode is determined by `request.secrets`:
 *
 * - **Signed mode** (recommended) — at least one secret is configured.
 *   Every call must carry a valid HMAC signature header and a fresh
 *   timestamp; the rate limiter (10/min/IP) is a secondary defence.
 *
 * - **Open mode** (fallback) — `request.secrets` is empty. The receiver
 *   accepts requests without signature or timestamp checks. The rate
 *   limiter and body/hostname validation still run. This exists so an
 *   environment that hasn't shipped `NUXT_WEBHOOK_SECRET` yet can still
 *   bust caches operationally instead of returning 500 on every call;
 *   set the secret in the env to upgrade to signed mode automatically.
 *
 * Open mode is a deliberate availability/security tradeoff. Set the
 * secret as soon as the env supports it.
 */
export async function processConfigRefresh(
  request: WebhookRequest,
  kvStorage: KvStorage,
  cacheStorage: CacheStorage,
): Promise<{ invalidated: true }> {
  // 1. Rate limit (always on — primary defence in open mode, secondary in signed mode)
  const rateResult = await rateLimiter.check(request.clientIp);
  if (!rateResult.allowed) {
    throw createAppError(ErrorCode.RATE_LIMITED);
  }

  const signedMode = request.secrets.length > 0;
  if (!signedMode) {
    logger.warn(
      `[webhook] No secret configured — accepting unauthenticated invalidation request from ${request.clientIp}. Set NUXT_WEBHOOK_SECRET to enforce signature verification.`,
    );
  }

  // 2. Content-Length check
  if (request.contentLength > MAX_WEBHOOK_BODY_SIZE) {
    throw createAppError(ErrorCode.PAYLOAD_TOO_LARGE);
  }

  // 3. Raw body must be present + actual size check
  if (!request.rawBody) {
    throw createAppError(ErrorCode.UNAUTHORIZED, 'Missing body');
  }

  if (Buffer.byteLength(request.rawBody, 'utf-8') > MAX_WEBHOOK_BODY_SIZE) {
    throw createAppError(ErrorCode.PAYLOAD_TOO_LARGE);
  }

  // 4. Signature verification (signed mode only)
  if (signedMode) {
    if (!request.signatureHeader) {
      throw createAppError(ErrorCode.UNAUTHORIZED, 'Missing signature header');
    }

    const parsed = parseSignatureHeader(request.signatureHeader);
    if (!parsed) {
      throw createAppError(
        ErrorCode.UNAUTHORIZED,
        'Malformed signature header',
      );
    }

    const signedPayload = `${parsed.timestamp}.${request.rawBody}`;
    if (!verifyWithSecrets(signedPayload, parsed.signature, request.secrets)) {
      throw createAppError(ErrorCode.UNAUTHORIZED, 'Invalid webhook signature');
    }

    if (!validateTimestamp(parsed.timestamp)) {
      throw createAppError(
        ErrorCode.UNAUTHORIZED,
        'Stale or missing timestamp',
      );
    }
  }

  // 5. Parse JSON body, extract hostname
  let body: { hostname?: string };
  try {
    body = JSON.parse(request.rawBody);
  } catch {
    throw createAppError(ErrorCode.VALIDATION_ERROR, 'Invalid JSON body');
  }

  if (!body.hostname || typeof body.hostname !== 'string') {
    throw createAppError(
      ErrorCode.VALIDATION_ERROR,
      'Missing or invalid hostname',
    );
  }

  // 6. Webhook ID required in signed mode for dedup. In open mode the
  // rate limiter is the only abuse defence, so accept calls without a
  // delivery ID — duplicates are skipped silently rather than rejected.
  const webhookId = request.webhookId;
  if (signedMode && !webhookId) {
    throw createAppError(ErrorCode.UNAUTHORIZED, 'Missing webhook ID');
  }

  // 7. Deduplication — check if this delivery was already processed.
  // Skipped entirely in open mode when the caller didn't supply an id.
  if (webhookId) {
    const dedupKey = `${KV_STORAGE_KEYS.WEBHOOK_PROCESSED_PREFIX}${webhookId}`;
    const alreadyProcessed = await kvStorage.getItem(dedupKey);
    if (alreadyProcessed) {
      throw createAppError(ErrorCode.CONFLICT);
    }
  }

  // 12. Invalidate KV storage — clean up all hostname aliases
  const hostname = body.hostname;
  const storefront = await kvStorage.getItem<string>(tenantIdKey(hostname));
  const tid = storefront || hostname;
  const configKey = tenantConfigKey(tid);

  // Load config to find all hostnames (primary + aliases)
  const config = await kvStorage.getItem<TenantConfig>(configKey);

  // Every hostname the tenant answers on, plus the one the webhook named.
  // The latter is not always among the former: when an alias has been removed
  // from the tenant, KV can still map it while the stored config no longer
  // claims it. That hostname is precisely the one whose mapping and negative
  // entry need clearing, so it is included unconditionally.
  const hostnames = new Set([
    hostname,
    ...(config ? collectAllHostnames(config) : []),
  ]);
  await Promise.all(
    [...hostnames].map((h) => kvStorage.removeItem(tenantIdKey(h))),
  );

  // Remove config under the storefront key
  await kvStorage.removeItem(configKey);

  // 13. Invalidate in-memory caches (SDK instances, negative tenant cache)
  clearSdkCache(tid);
  // Every hostname, not just the one the webhook named. resolveTenant
  // consults the negative cache before KV, so an alias probed while the
  // tenant was still unknown keeps answering 404 for the rest of its TTL
  // with the refreshed config already in storage.
  for (const h of hostnames) {
    clearNegativeCache(h);
  }

  // 14. Invalidate Nitro handler cache.
  // Nitro 2.x stores defineCachedEventHandler entries at:
  //   {group}:{name}:{escapeKey(getKey())}.json
  // where group="nitro/handlers", name="_" (default), and escapeKey strips
  // all non-word characters (\W). The leading /cache: base is absorbed by
  // the useStorage("cache") namespace, so the key we remove here is:
  //   nitro/handlers:_:{configResponseCacheKey}.json
  // (hex, so escapeKey leaves it unchanged).
  const nitroCacheKey = `nitro/handlers:_:${configResponseCacheKey(tid)}.json`;
  await cacheStorage.removeItem(nitroCacheKey);
  // The same storefront's channel markets, then /api/markets, which is
  // built from them: the other order lets a request in between refill
  // /api/markets from the stale function entry.
  await cacheStorage.removeItem(
    `nitro/functions:${CHANNEL_MARKETS_CACHE_NAME}:${marketsResponseCacheKey(tid)}.json`,
  );
  await cacheStorage.removeItem(
    `nitro/handlers:${MARKETS_CACHE_NAME}:${marketsResponseCacheKey(tid)}.json`,
  );

  // 12. Store webhook ID for deduplication (only when one was supplied)
  if (webhookId) {
    const dedupKey = `${KV_STORAGE_KEYS.WEBHOOK_PROCESSED_PREFIX}${webhookId}`;
    await kvStorage.setItem(dedupKey, true, { ttl: WEBHOOK_DEDUP_TTL_SECONDS });
  }

  logger.info(
    `[webhook] Config cache invalidated for ${hostname} (storefront: ${tid})`,
  );

  return { invalidated: true };
}
