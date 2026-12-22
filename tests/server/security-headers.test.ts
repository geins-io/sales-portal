import { describe, it, expect, vi, afterAll } from 'vitest';

/**
 * Verify that the nuxt-security module is correctly configured in nuxt.config.ts.
 * These are config-level tests that assert the PRODUCTION security configuration
 * shape rather than making HTTP requests.
 *
 * CSP, nonce, and SRI are only enabled in production (dev mode disables them
 * to avoid nonce mismatches between Vite's multi-pass SSR and the CSP header).
 */

// Set NODE_ENV to production and clear VITEST BEFORE importing nuxt.config so
// the conditional CSP/nonce/SRI branches and module list evaluate to their prod values.
const originalNodeEnv = process.env.NODE_ENV;
const originalVitest = process.env.VITEST;
process.env.NODE_ENV = 'production';
delete process.env.VITEST;

afterAll(() => {
  process.env.NODE_ENV = originalNodeEnv;
  if (originalVitest !== undefined) {
    process.env.VITEST = originalVitest;
  }
});

// Mock defineNuxtConfig to pass-through the config object
vi.stubGlobal('defineNuxtConfig', (config: Record<string, unknown>) => config);

// Dynamic import after env is set and mock is in place.
const { default: nuxtConfig } =
  (await import('../../nuxt.config')) as unknown as {
    default: Record<string, unknown>;
  };

const security = nuxtConfig.security as Record<string, unknown>;
const headers = security.headers as Record<string, unknown>;
const csp = headers.contentSecurityPolicy as Record<string, string[] | boolean>;

describe('nuxt-security configuration', () => {
  it('includes nuxt-security in modules', () => {
    const modules = nuxtConfig.modules as string[];
    expect(modules).toContain('nuxt-security');
  });

  it('has security config with expected keys', () => {
    expect(security).toHaveProperty('headers');
    expect(security).toHaveProperty('nonce');
    expect(security).toHaveProperty('sri');
  });

  it('enables nonce support for SSR in production', () => {
    expect(security.nonce).toBe(true);
  });

  it('enables SRI (Subresource Integrity) in production', () => {
    expect(security.sri).toBe(true);
  });

  describe('Content-Security-Policy directives', () => {
    it('sets default-src to none (strict mode)', () => {
      expect(csp['default-src']).toEqual(["'none'"]);
    });

    it('uses strict-dynamic with nonce for script-src', () => {
      const scriptSrc = csp['script-src'] as string[];
      expect(scriptSrc).toContain("'self'");
      expect(scriptSrc).toContain("'strict-dynamic'");
      expect(scriptSrc).toContain("'nonce-{{nonce}}'");
    });

    it('allows inline styles without a nonce or hash (Safari/WebKit safe)', () => {
      const styleSrc = csp['style-src'] as string[];
      expect(styleSrc).toContain("'self'");
      expect(styleSrc).toContain("'unsafe-inline'");
      expect(styleSrc).toContain('https://fonts.googleapis.com');
      // A nonce or hash on style-src silently breaks inline styles in WebKit,
      // so the policy must rely on neither for styles (see ADR-018).
      expect(styleSrc).not.toContain("'nonce-{{nonce}}'");
      expect(styleSrc.some((s) => s.startsWith("'sha"))).toBe(false);
      expect(styleSrc).not.toContain("'unsafe-hashes'");
    });

    it('allows Google Fonts in font-src', () => {
      expect(csp['font-src']).toContain("'self'");
      expect(csp['font-src']).toContain('https://fonts.gstatic.com');
    });

    it('allows data URIs and https in img-src', () => {
      expect(csp['img-src']).toContain("'self'");
      expect(csp['img-src']).toContain('data:');
      expect(csp['img-src']).toContain('https:');
    });

    it('allows Geins API, Sentry, GTM, and GA in connect-src', () => {
      const connectSrc = csp['connect-src'] as string[];
      expect(connectSrc).toContain("'self'");
      expect(connectSrc).toContain('https://merchantapi.geins.io');
      expect(connectSrc).toContain('https://*.sentry.io');
      expect(connectSrc).toContain('https://www.google-analytics.com');
      expect(connectSrc).toContain('https://www.googletagmanager.com');
    });

    it('allows framing from Geins Studio and Litium domains', () => {
      const frameAncestors = csp['frame-ancestors'] as string[];
      expect(frameAncestors).toContain("'self'");
      expect(frameAncestors).toContain('https://*.geins.io');
      expect(frameAncestors).toContain('https://*.litium.io');
    });

    it('allows framing only the YouTube and Vimeo embed hosts', () => {
      expect(csp['frame-src']).toEqual([
        "'self'",
        'https://www.youtube.com',
        'https://player.vimeo.com',
      ]);
    });

    it('restricts base-uri to none', () => {
      expect(csp['base-uri']).toEqual(["'none'"]);
    });

    it('restricts form-action to self', () => {
      expect(csp['form-action']).toEqual(["'self'"]);
    });

    it('blocks object embeds', () => {
      expect(csp['object-src']).toEqual(["'none'"]);
    });

    it('blocks inline event handlers', () => {
      expect(csp['script-src-attr']).toEqual(["'none'"]);
    });

    it('enables upgrade-insecure-requests', () => {
      expect(csp['upgrade-insecure-requests']).toBe(true);
    });

    it('allows self for worker-src', () => {
      expect(csp['worker-src']).toEqual(["'self'"]);
    });

    // Without these two, Replay starts its worker from a blob: URL, which
    // worker-src refuses.
    it('serves the Sentry Replay worker instead of bundling it', () => {
      expect(nuxtConfig.sentry).toMatchObject({
        bundleSizeOptimizations: { excludeReplayWorker: true },
      });
      expect(nuxtConfig.vite).toMatchObject({
        resolve: {
          alias: {
            '#sentry-replay-worker': expect.stringMatching(
              /worker-bundler\.js\?url$/,
            ),
          },
        },
      });
    });
  });

  describe('other security headers', () => {
    it('sets X-Content-Type-Options to nosniff', () => {
      expect(headers.xContentTypeOptions).toBe('nosniff');
    });

    it('disables X-Frame-Options (CSP frame-ancestors takes precedence)', () => {
      expect(headers.xFrameOptions).toBe(false);
    });

    it('sets Referrer-Policy to strict-origin-when-cross-origin', () => {
      expect(headers.referrerPolicy).toBe('strict-origin-when-cross-origin');
    });

    it('allows fullscreen only for self and the two video embed hosts', () => {
      // Only fullscreen is overridden; nuxt-security merges its other
      // Permissions-Policy defaults (camera, microphone, ...) back in.
      expect(headers.permissionsPolicy).toEqual({
        fullscreen: [
          'self',
          '"https://www.youtube.com"',
          '"https://player.vimeo.com"',
        ],
      });
    });

    it('disables Cross-Origin-Embedder-Policy', () => {
      expect(headers.crossOriginEmbedderPolicy).toBe(false);
    });
  });

  describe('disabled features', () => {
    it('disables rate limiter (handled by custom middleware)', () => {
      expect(security.rateLimiter).toBe(false);
    });

    it('disables request size limiter', () => {
      expect(security.requestSizeLimiter).toBe(false);
    });

    it('disables XSS validator', () => {
      expect(security.xssValidator).toBe(false);
    });

    it('disables CORS handler', () => {
      expect(security.corsHandler).toBe(false);
    });
  });
});
