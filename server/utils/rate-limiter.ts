import { isIP } from 'node:net';
import type { H3Event } from 'h3';
import { getHeader } from 'h3';
import { logger } from './logger';
import { firstForwardedEntry, isRunningInLitiumCloud } from './litium-cloud';

/**
 * Rate limiter configuration options
 */
export interface RateLimiterOptions {
  /** Maximum number of requests allowed within the time window */
  limit: number;
  /** Time window in milliseconds (default: 60000 = 1 minute) */
  windowMs: number;
  /** Storage key prefix for this limiter instance */
  prefix: string;
}

/**
 * Rate limiter result
 */
export interface RateLimitResult {
  /** Whether the request should be allowed */
  allowed: boolean;
  /** Number of requests remaining in the current window */
  remaining: number;
  /** Timestamp when the rate limit will reset */
  resetTime: number;
}

/**
 * KV-backed rate limiter for protecting endpoints from abuse.
 *
 * Uses a sliding window approach to track requests per IP address.
 * Backed by Nitro's `useStorage('kv')`: per-process memory by default, so
 * limits apply per instance; shared across instances when `kv` is on Redis
 * (`NUXT_STORAGE_DRIVER=redis`, see server/plugins/00.storage.ts).
 *
 * Every write carries a TTL of one window: once it has passed, every
 * timestamp in the key is outside the window, so the key counts nothing and
 * Redis drops it instead of keeping one per client IP for ever. The memory
 * driver ignores the TTL.
 */
export class RateLimiter {
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly prefix: string;

  constructor(options: RateLimiterOptions) {
    this.limit = options.limit;
    this.windowMs = options.windowMs;
    this.prefix = options.prefix;
  }

  /** One window in whole seconds, the TTL of every write (Redis takes >= 1). */
  private get ttlSeconds(): number {
    return Math.max(1, Math.ceil(this.windowMs / 1000));
  }

  private storageKey(key: string): string {
    return `rate-limit:${this.prefix}:${key}`;
  }

  /**
   * Check if a request should be rate limited
   * @param key - The identifier for rate limiting (typically IP address)
   * @returns Rate limit result with allowed status and metadata
   */
  async check(key: string): Promise<RateLimitResult> {
    const storage = useStorage('kv');
    const storageKey = this.storageKey(key);
    const now = Date.now();
    const windowStart = now - this.windowMs;

    // Get existing timestamps from KV
    const existingTimestamps =
      (await storage.getItem<number[]>(storageKey)) || [];

    // Filter to only requests within the current window
    const recentRequests = existingTimestamps.filter((t) => t > windowStart);

    // Check if rate limit exceeded
    if (recentRequests.length >= this.limit) {
      const oldestRequest = Math.min(...recentRequests);
      return {
        allowed: false,
        remaining: 0,
        resetTime: oldestRequest + this.windowMs,
      };
    }

    // Add current request timestamp and persist
    recentRequests.push(now);
    await storage.setItem(storageKey, recentRequests, {
      ttl: this.ttlSeconds,
    });

    return {
      allowed: true,
      remaining: this.limit - recentRequests.length,
      resetTime: now + this.windowMs,
    };
  }

  /**
   * Give back one slot (the newest timestamp), for limits that should only
   * count failures. Taking the slot first and refunding on success keeps a
   * burst of parallel attempts counted.
   */
  async refund(key: string): Promise<void> {
    const storage = useStorage('kv');
    const storageKey = this.storageKey(key);
    const timestamps = (await storage.getItem<number[]>(storageKey)) || [];
    if (timestamps.length <= 1) {
      await storage.removeItem(storageKey);
      return;
    }
    await storage.setItem(storageKey, timestamps.slice(0, -1), {
      ttl: this.ttlSeconds,
    });
  }

  /**
   * Reset the rate limiter for a specific key (useful for testing)
   */
  async reset(key?: string): Promise<void> {
    const storage = useStorage('kv');
    if (key) {
      await storage.removeItem(this.storageKey(key));
    } else {
      // Clear all keys with this prefix
      const keys = await storage.getKeys(`rate-limit:${this.prefix}`);
      await Promise.all(keys.map((k) => storage.removeItem(k)));
    }
  }

  /**
   * Get current request count for a key (useful for debugging)
   */
  async getRequestCount(key: string): Promise<number> {
    const storage = useStorage('kv');
    const timestamps =
      (await storage.getItem<number[]>(this.storageKey(key))) || [];
    const windowStart = Date.now() - this.windowMs;
    return timestamps.filter((t) => t > windowStart).length;
  }
}

let warnedUntrustedForwardedFor = false;

/** `a.b.c.d:port` and `[v6]:port` lose the port; a bare IPv6 is left whole. */
function stripPort(entry: string): string {
  if (entry.startsWith('[')) {
    return entry.slice(1, entry.indexOf(']'));
  }
  const parts = entry.split(':');
  return parts.length === 2 ? parts[0]! : entry;
}

/**
 * The client address a limit is keyed on.
 *
 * In Litium Cloud (`RUNNING_IN_LITIUM_CLOUD=true`) Litium CDN (Fastly)
 * replaces `X-Forwarded-For` with the client IP alone, dropping anything the
 * client sent (docs.litium.dev, Litium CDN, "Forwarded headers"), so its first
 * entry is trusted as is.
 *
 * Elsewhere `runtimeConfig.trustedProxyHops` is the trust boundary: the number
 * of proxies in front of the app that append to `X-Forwarded-For`. Azure App
 * Service is one, and it appends `ip:port` to whatever the client sent, so
 * every entry left of the one it wrote is client-chosen. With N hops the key
 * is the Nth entry from the right, port stripped. With 0 (local dev, e2e) the
 * header is ignored. Anything unexpected falls back to the connection address,
 * never to the leftmost entry.
 */
export function getClientIp(event: H3Event): string {
  const forwardedFor = getHeader(event, 'x-forwarded-for');

  if (isRunningInLitiumCloud()) {
    const ip = stripPort(firstForwardedEntry(forwardedFor));
    return isIP(ip) ? ip : event.node.req.socket.remoteAddress || 'unknown';
  }

  const hops = Number(useRuntimeConfig(event).trustedProxyHops) || 0;
  if (hops > 0 && forwardedFor) {
    const entries = forwardedFor.split(',');
    const entry = entries[entries.length - hops];
    const ip = entry === undefined ? '' : stripPort(entry.trim());
    if (isIP(ip)) {
      return ip;
    }
  } else if (forwardedFor && !warnedUntrustedForwardedFor) {
    warnedUntrustedForwardedFor = true;
    logger.warn(
      'X-Forwarded-For arrived but NUXT_TRUSTED_PROXY_HOPS is 0: rate limits key on the connection address',
    );
  }

  return event.node.req.socket.remoteAddress || 'unknown';
}

// --- Pre-configured rate limiter instances ---

export const loginRateLimiter = new RateLimiter({
  limit: 5,
  windowMs: 60000,
  prefix: 'auth-login',
});

export const registerRateLimiter = new RateLimiter({
  limit: 3,
  windowMs: 60000,
  prefix: 'auth-register',
});

export const refreshRateLimiter = new RateLimiter({
  limit: 10,
  windowMs: 60000,
  prefix: 'auth-refresh',
});

export const forgotPasswordRateLimiter = new RateLimiter({
  limit: 5,
  windowMs: 15 * 60 * 1000, // 15 minutes
  prefix: 'auth-forgot-password',
});

export const changePasswordRateLimiter = new RateLimiter({
  limit: 5,
  windowMs: 60000,
  prefix: 'auth-change-password',
});

export const resetPasswordRateLimiter = new RateLimiter({
  limit: 5,
  windowMs: 60000,
  prefix: 'auth-reset-password',
});

export const newsletterRateLimiter = new RateLimiter({
  limit: 5,
  windowMs: 60000,
  prefix: 'newsletter-subscribe',
});

export const createOrderRateLimiter = new RateLimiter({
  limit: 5,
  windowMs: 60000,
  prefix: 'checkout-create-order',
});

// Shared by the quote writes that move a quotation on: accept, reject,
// finalize, and creating and sending a request. A buyer's office reaches us
// from one IP, so the limit leaves room for several buyers.
export const quoteRespondRateLimiter = new RateLimiter({
  limit: 20,
  windowMs: 60000,
  prefix: 'quote-respond',
});

// Writes to a request draft, and deleting one. Editing a draft saves once per
// change, so a buyer adding and adjusting lines writes far more often.
export const quoteDraftRateLimiter = new RateLimiter({
  limit: 120,
  windowMs: 60000,
  prefix: 'quote-draft',
});

// Messages in a quotation's thread. Its own budget, so a conversation never
// uses up the room for answering a quotation.
export const quoteMessageRateLimiter = new RateLimiter({
  limit: 60,
  windowMs: 60000,
  prefix: 'quote-message',
});

export const reviewPostRateLimiter = new RateLimiter({
  limit: 5,
  windowMs: 15 * 60 * 1000, // 15 minutes
  prefix: 'product-review',
});

export const monitorAvailabilityRateLimiter = new RateLimiter({
  limit: 10,
  windowMs: 15 * 60 * 1000, // 15 minutes
  prefix: 'monitor-availability',
});

export const promoCodeRateLimiter = new RateLimiter({
  limit: 10,
  windowMs: 5 * 60 * 1000, // 5 minutes — tighter window to prevent brute-force
  prefix: 'cart-promo',
});

// Saved-list rate limiters removed — saved lists no longer have a server
// API. They live entirely in the SDK ListsSession (localStorage).
