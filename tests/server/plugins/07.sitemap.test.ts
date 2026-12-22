import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createError, type H3Event } from 'h3';

type Hook = (...args: unknown[]) => unknown;
const hooks: Record<string, Hook> = {};

vi.stubGlobal('createError', createError);
vi.stubGlobal(
  'defineNitroPlugin',
  (plugin: (nitroApp: unknown) => void) => plugin,
);
vi.stubGlobal(
  'setResponseHeader',
  (event: FakeEvent, name: string, value: string) => {
    event.headers[name] = value;
  },
);
vi.stubGlobal('getResponseStatus', (event: FakeEvent) => event.status);

interface FakeEvent {
  context: Record<string, unknown>;
  headers: Record<string, string>;
  status: number;
}

const plugin = (await import('../../../server/plugins/07.sitemap'))
  .default as unknown as (nitroApp: unknown) => void;

const fakeEvent = (context: Record<string, unknown> = {}): FakeEvent => ({
  context,
  headers: {},
  status: 200,
});
const REFUSAL = {
  statusCode: 404,
  statusMessage: 'Not Found',
  message: 'This site is not available.',
};

beforeEach(() => {
  plugin({
    hooks: {
      hook: (name: string, hook: Hook) => {
        hooks[name] = hook;
      },
    },
  });
});

const thrownBy = async (hook: string, ctx: unknown) => {
  try {
    await hooks[hook]!(ctx);
  } catch (error) {
    return error as { statusCode: number };
  }
  return null;
};

describe('server/plugins/07.sitemap', () => {
  it('answers 503, uncached, when there is no list', async () => {
    const event = fakeEvent();

    const error = await thrownBy('sitemap:resolved', { event, urls: [] });

    expect(error?.statusCode).toBe(503);
    expect(event.headers['Cache-Control']).toBe('no-store');
  });

  it('lets a filled sitemap through', async () => {
    const event = fakeEvent();

    const error = await thrownBy('sitemap:resolved', {
      event,
      urls: [{ loc: '/se/sv/' }],
    });

    expect(error).toBeNull();
    expect(event.headers).toEqual({});
  });

  it("answers a host that names no store with the refusal's status", async () => {
    const event = fakeEvent({ tenantRefusal: REFUSAL });

    const error = await thrownBy('sitemap:sources', { event, sources: [] });

    expect(error?.statusCode).toBe(404);
    expect(event.headers['Cache-Control']).toBe('no-store');
  });

  it('reads the sources for a known store', async () => {
    expect(
      await thrownBy('sitemap:sources', { event: fakeEvent(), sources: [] }),
    ).toBeNull();
  });

  it('lets shared caches keep a good sitemap for 10 minutes, no longer', async () => {
    const event = fakeEvent({ _isSitemap: true });

    await hooks.beforeResponse!(event as unknown as H3Event);

    expect(event.headers['Cache-Control']).toBe(
      'public, max-age=600, s-maxage=600',
    );
  });

  it.each([
    ['another response', {}, 200],
    ['a sitemap that is not a 200', { _isSitemap: true }, 503],
  ])('leaves the header of %s alone', async (_, context, status) => {
    const event = { ...fakeEvent(context), status };

    await hooks.beforeResponse!(event as unknown as H3Event);

    expect(event.headers).toEqual({});
  });
});
