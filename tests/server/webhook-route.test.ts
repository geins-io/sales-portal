import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createHmac } from 'node:crypto';

import {
  processConfigRefresh,
  WEBHOOK_DEDUP_TTL_SECONDS,
  type WebhookRequest,
  type KvStorage,
} from '../../server/utils/webhook-handler';
import { MAX_WEBHOOK_BODY_SIZE } from '../../server/utils/webhook';

// Mock useStorage for KV-backed rate limiter
const mockRateLimitStore = new Map<string, unknown>();
vi.stubGlobal('useStorage', () => ({
  getItem: async <T>(key: string): Promise<T | null> =>
    (mockRateLimitStore.get(key) as T) ?? null,
  setItem: async (key: string, value: unknown) => {
    mockRateLimitStore.set(key, value);
  },
  removeItem: async (key: string) => {
    mockRateLimitStore.delete(key);
  },
  getKeys: async (prefix: string) =>
    [...mockRateLimitStore.keys()].filter((k) => k.startsWith(prefix)),
}));

// Mock logger
vi.mock('../../server/utils/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

function signStripe(body: string, secret: string, timestamp?: number): string {
  const ts = timestamp ?? Math.floor(Date.now() / 1000);
  const signedPayload = `${ts}.${body}`;
  const hex = createHmac('sha256', secret).update(signedPayload).digest('hex');
  return `t=${ts},v1=${hex}`;
}

function createMockKvStorage(overrides?: Partial<KvStorage>): {
  storage: KvStorage;
  setItem: ReturnType<typeof vi.fn>;
} {
  const setItem = vi.fn();
  return {
    storage: {
      getItem: overrides?.getItem ?? (() => Promise.resolve(null)),
      setItem: overrides?.setItem ?? setItem,
    },
    setItem,
  };
}

/** The refresh itself is covered in tenant-refresh.test.ts. */
const refresh = vi.fn(async (_hostname: string) => {});

function createRequest(overrides?: Partial<WebhookRequest>): WebhookRequest {
  const secret = 'test-secret';
  const body = JSON.stringify({ hostname: 'alpha.example' });
  const sig = signStripe(body, secret);

  return {
    clientIp: `10.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}.1`,
    secrets: [secret],
    rawBody: body,
    signatureHeader: sig,
    webhookId: `wh_${crypto.randomUUID()}`,
    contentLength: Buffer.byteLength(body, 'utf-8'),
    ...overrides,
  };
}

describe('processConfigRefresh', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRateLimitStore.clear();
  });

  describe('open mode (no secret configured)', () => {
    it('accepts an unsigned request with valid body and refreshes', async () => {
      const body = JSON.stringify({ hostname: 'alpha.example' });
      const request = createRequest({
        secrets: [],
        rawBody: body,
        contentLength: Buffer.byteLength(body, 'utf-8'),
        signatureHeader: undefined,
        webhookId: undefined,
      });
      const { storage: kv } = createMockKvStorage();

      const result = await processConfigRefresh(request, kv, refresh);

      expect(result).toEqual({ invalidated: true });
    });

    it('still rejects bodies missing hostname with 422', async () => {
      const body = JSON.stringify({ wrong: 'shape' });
      const request = createRequest({
        secrets: [],
        rawBody: body,
        contentLength: Buffer.byteLength(body, 'utf-8'),
        signatureHeader: undefined,
        webhookId: undefined,
      });
      const { storage: kv } = createMockKvStorage();

      await expect(
        processConfigRefresh(request, kv, refresh),
      ).rejects.toMatchObject({ statusCode: 422 });
    });

    it('still enforces the rate limiter so unauth callers cannot loop', async () => {
      const make = () => {
        const body = JSON.stringify({ hostname: 'alpha.example' });
        return createRequest({
          secrets: [],
          rawBody: body,
          contentLength: Buffer.byteLength(body, 'utf-8'),
          signatureHeader: undefined,
          webhookId: undefined,
          // Same IP so the rate limiter window matches.
          clientIp: '10.99.99.99',
        });
      };
      const { storage: kv } = createMockKvStorage();

      // First 10 calls are allowed; 11th must trip the limiter (10/min).
      for (let i = 0; i < 10; i++) {
        await processConfigRefresh(make(), kv, refresh);
      }
      await expect(
        processConfigRefresh(make(), kv, refresh),
      ).rejects.toMatchObject({ statusCode: 429 });
    });
  });

  it('should return 413 when contentLength exceeds limit', async () => {
    const request = createRequest({ contentLength: MAX_WEBHOOK_BODY_SIZE + 1 });
    const { storage: kv } = createMockKvStorage();

    await expect(
      processConfigRefresh(request, kv, refresh),
    ).rejects.toMatchObject({
      statusCode: 413,
    });
  });

  it('should return 413 when actual rawBody exceeds limit', async () => {
    const largeBody = 'x'.repeat(MAX_WEBHOOK_BODY_SIZE + 1);
    const request = createRequest({
      rawBody: largeBody,
      contentLength: 100, // Lies about size — actual body check catches it
    });
    const { storage: kv } = createMockKvStorage();

    await expect(
      processConfigRefresh(request, kv, refresh),
    ).rejects.toMatchObject({
      statusCode: 413,
    });
  });

  it('should return 401 when body is missing', async () => {
    const request = createRequest({ rawBody: undefined });
    const { storage: kv } = createMockKvStorage();

    await expect(
      processConfigRefresh(request, kv, refresh),
    ).rejects.toMatchObject({
      statusCode: 401,
    });
  });

  it('should return 401 when signature header is missing', async () => {
    const request = createRequest({ signatureHeader: undefined });
    const { storage: kv } = createMockKvStorage();

    await expect(
      processConfigRefresh(request, kv, refresh),
    ).rejects.toMatchObject({
      statusCode: 401,
    });
  });

  it('should return 401 for a malformed signature header', async () => {
    const request = createRequest({ signatureHeader: 'sha256=badhex' });
    const { storage: kv } = createMockKvStorage();

    await expect(
      processConfigRefresh(request, kv, refresh),
    ).rejects.toMatchObject({
      statusCode: 401,
    });
  });

  it('should return 401 for an invalid signature', async () => {
    const body = JSON.stringify({ hostname: 'test.com' });
    const ts = Math.floor(Date.now() / 1000);
    const request = createRequest({
      rawBody: body,
      signatureHeader: `t=${ts},v1=0000000000000000000000000000000000000000000000000000000000000000`,
      contentLength: Buffer.byteLength(body, 'utf-8'),
    });
    const { storage: kv } = createMockKvStorage();

    await expect(
      processConfigRefresh(request, kv, refresh),
    ).rejects.toMatchObject({
      statusCode: 401,
    });
  });

  it('should return 401 for a stale timestamp', async () => {
    const secret = 'test-secret';
    const body = JSON.stringify({ hostname: 'test.com' });
    const staleTs = Math.floor(Date.now() / 1000) - 400;
    const sig = signStripe(body, secret, staleTs);
    const request = createRequest({
      secrets: [secret],
      rawBody: body,
      signatureHeader: sig,
      contentLength: Buffer.byteLength(body, 'utf-8'),
    });
    const { storage: kv } = createMockKvStorage();

    await expect(
      processConfigRefresh(request, kv, refresh),
    ).rejects.toMatchObject({
      statusCode: 401,
    });
  });

  it('should return 422 when hostname is missing', async () => {
    const secret = 'test-secret';
    const body = JSON.stringify({ notHostname: 'test.com' });
    const sig = signStripe(body, secret);
    const request = createRequest({
      secrets: [secret],
      rawBody: body,
      signatureHeader: sig,
      contentLength: Buffer.byteLength(body, 'utf-8'),
    });
    const { storage: kv } = createMockKvStorage();

    await expect(
      processConfigRefresh(request, kv, refresh),
    ).rejects.toMatchObject({
      statusCode: 422,
    });
  });

  it('should return 401 when webhook ID is missing', async () => {
    const request = createRequest({ webhookId: undefined });
    const { storage: kv } = createMockKvStorage();

    await expect(
      processConfigRefresh(request, kv, refresh),
    ).rejects.toMatchObject({
      statusCode: 401,
    });
  });

  it('should return 409 for a duplicate webhook ID', async () => {
    const request = createRequest({ webhookId: 'wh_duplicate' });
    const { storage: kv } = createMockKvStorage({
      getItem: vi.fn().mockImplementation(async (key: string) => {
        if (key === 'webhook:processed:wh_duplicate') return true;
        return null;
      }),
    });

    await expect(
      processConfigRefresh(request, kv, refresh),
    ).rejects.toMatchObject({
      statusCode: 409,
    });
    expect(refresh).not.toHaveBeenCalled();
  });

  it('refreshes the named host, and answers and records the delivery only after it', async () => {
    const webhookId = 'wh_valid_123';
    const request = createRequest({ webhookId });
    const { storage: kv, setItem } = createMockKvStorage();
    let finish = () => {};
    refresh.mockImplementationOnce(
      () => new Promise<void>((resolve) => (finish = resolve)),
    );
    const answered = vi.fn();

    const answer = processConfigRefresh(request, kv, refresh).then(answered);
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    await new Promise((resolve) => setImmediate(resolve));
    expect(refresh).toHaveBeenCalledWith('alpha.example');
    expect(answered).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();

    finish();
    await answer;
    expect(answered).toHaveBeenCalledWith({ invalidated: true });
    expect(setItem).toHaveBeenCalledWith(
      `webhook:processed:${webhookId}`,
      true,
      { ttl: WEBHOOK_DEDUP_TTL_SECONDS },
    );
  });

  it('should pass with key rotation: sign with key2, secrets=[key1,key2]', async () => {
    const hostname = 'alpha.example';
    const body = JSON.stringify({ hostname });
    const sig = signStripe(body, 'old-key');

    const request = createRequest({
      secrets: ['new-key', 'old-key'],
      rawBody: body,
      signatureHeader: sig,
      contentLength: Buffer.byteLength(body, 'utf-8'),
    });

    const { storage: kv } = createMockKvStorage();

    const result = await processConfigRefresh(request, kv, refresh);
    expect(result).toEqual({ invalidated: true });
  });

  it('should return 429 when rate limit is exceeded', async () => {
    const fixedIp = `10.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}.1`;

    // Make 10 requests to exhaust the limit
    for (let i = 0; i < 10; i++) {
      const request = createRequest({ clientIp: fixedIp });
      const { storage: kv } = createMockKvStorage();
      await processConfigRefresh(request, kv, refresh);
    }

    // 11th request should be rate limited
    const request = createRequest({ clientIp: fixedIp });
    const { storage: kv } = createMockKvStorage();
    await expect(
      processConfigRefresh(request, kv, refresh),
    ).rejects.toMatchObject({
      statusCode: 429,
    });
  });
});
