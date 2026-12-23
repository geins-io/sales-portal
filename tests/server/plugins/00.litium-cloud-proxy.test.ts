import {
  assert,
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
} from 'vitest';
import type { IncomingHttpHeaders } from 'node:http';

type RequestHook = (event: unknown) => void;

vi.stubGlobal(
  'defineNitroPlugin',
  (fn: (nitroApp: unknown) => void): Record<string, RequestHook> => {
    const hooks: Record<string, RequestHook> = {};
    fn({
      hooks: {
        hook: (name: string, cb: RequestHook) => {
          hooks[name] = cb;
        },
      },
    });
    return hooks;
  },
);

/** The plugin decides at load whether to register, so each case loads it anew. */
async function loadRequestHook(): Promise<RequestHook | undefined> {
  vi.resetModules();
  const hooks = (await import('../../../server/plugins/00.litium-cloud-proxy'))
    .default as unknown as Record<string, RequestHook>;
  return hooks.request;
}

function run(hook: RequestHook, headers: IncomingHttpHeaders) {
  hook({ node: { req: { headers } } });
  return headers;
}

describe('00.litium-cloud-proxy', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe('in Litium Cloud', () => {
    let hook: RequestHook;

    beforeEach(async () => {
      vi.stubEnv('RUNNING_IN_LITIUM_CLOUD', 'true');
      hook = (await loadRequestHook())!;
    });

    it('should take the host from the first X-Forwarded-Host entry', () => {
      const headers = run(hook, {
        host: 'app.internal:3000',
        'x-forwarded-host': ' shop.example.com , other.example.com',
      });

      expect(headers.host).toBe('shop.example.com');
    });

    it('should leave X-Forwarded-Host on the request', () => {
      const headers = run(hook, {
        host: 'app.internal',
        'x-forwarded-host': 'shop.example.com',
      });

      expect(headers['x-forwarded-host']).toBe('shop.example.com');
    });

    it('should keep the scheme the CDN reports', () => {
      for (const proto of ['http', 'https']) {
        const headers = run(hook, {
          host: 'app.internal',
          'x-forwarded-host': 'shop.example.com',
          'x-forwarded-proto': proto,
        });

        expect(headers['x-forwarded-proto']).toBe(proto);
      }
    });

    it.each([undefined, '', 'ftp'])(
      'should report https when X-Forwarded-Proto is %j',
      (proto) => {
        const headers = run(hook, {
          host: 'app.internal',
          ...(proto !== undefined && { 'x-forwarded-proto': proto }),
        });

        expect(headers['x-forwarded-proto']).toBe('https');
      },
    );

    it('should keep Host when X-Forwarded-Host is absent or empty', () => {
      expect(run(hook, { host: 'shop.example.com' }).host).toBe(
        'shop.example.com',
      );
      expect(
        run(hook, { host: 'shop.example.com', 'x-forwarded-host': ' ' }).host,
      ).toBe('shop.example.com');
    });
  });

  it.each([undefined, 'false'])(
    'should drop X-Forwarded-Host when RUNNING_IN_LITIUM_CLOUD is %j',
    async (value) => {
      vi.stubEnv('RUNNING_IN_LITIUM_CLOUD', value);
      const hook = await loadRequestHook();
      assert.isDefined(hook);

      const headers = run(hook, {
        host: 'shop.example.com',
        'x-forwarded-host': 'other.example',
        'x-forwarded-proto': 'http',
      });

      expect(headers).toEqual({
        host: 'shop.example.com',
        'x-forwarded-proto': 'http',
      });
    },
  );
});
