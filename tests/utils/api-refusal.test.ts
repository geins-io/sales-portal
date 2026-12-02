import { describe, it, expect, vi } from 'vitest';
import {
  buildLoginRedirect,
  createRefusalReactor,
  isOwnApiCall,
  isWatchedResponse,
  reactionTo,
  watchApiResponses,
  type ApiRefusalReaction,
} from '../../app/utils/api-refusal';

const ORIGIN = 'https://shop.test';

function jsonResponse(
  status: number,
  body: unknown,
  type = 'application/json',
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': type },
  });
}

const sessionExpired = () =>
  jsonResponse(401, {
    statusCode: 401,
    data: { code: 'SESSION_EXPIRED' },
  });

/** A fetch target, wrapped, whose original answers `answer`. */
function watched(answer: () => Promise<Response>) {
  const react = vi.fn();
  const original = vi.fn<typeof fetch>(answer);
  const target = { fetch: original };
  watchApiResponses(target, { origin: () => ORIGIN, react });
  return { target, original, react };
}

describe('api-refusal', () => {
  describe('isOwnApiCall', () => {
    it.each([
      '/api/user/profile',
      '/api/quotes?status=draft',
      `${ORIGIN}/api/orders`,
      new URL(`${ORIGIN}/api/orders`),
      new Request(`${ORIGIN}/api/orders`),
    ])('is true for a same-origin /api/ call: %s', (input) => {
      expect(isOwnApiCall(input, ORIGIN)).toBe(true);
    });

    it.each([
      'https://other.test/api/orders',
      'https://o1.ingest.sentry.io/api/123/envelope/',
      '/apix/orders',
      '/api',
      '/_nuxt/entry.js',
      '/_i18n/sv.json',
      '/se/sv/portal',
      new Request('https://other.test/api/orders'),
    ])('is false for anything else: %s', (input) => {
      expect(isOwnApiCall(input, ORIGIN)).toBe(false);
    });

    it('is false for an input it cannot parse', () => {
      expect(isOwnApiCall('http://[', ORIGIN)).toBe(false);
    });
  });

  describe('isWatchedResponse', () => {
    it.each([401, 403, 409, 503])('watches %i with a JSON body', (status) => {
      expect(
        isWatchedResponse('/api/x', jsonResponse(status, {}), ORIGIN),
      ).toBe(true);
    });

    it('accepts a JSON content type with a charset', () => {
      const response = jsonResponse(401, {}, 'application/json; charset=utf-8');
      expect(isWatchedResponse('/api/x', response, ORIGIN)).toBe(true);
    });

    it.each([200, 204, 400, 404, 422, 500, 502])('ignores %i', (status) => {
      const response =
        status === 204
          ? new Response(null, { status })
          : jsonResponse(status, {});
      expect(isWatchedResponse('/api/x', response, ORIGIN)).toBe(false);
    });

    it.each(['text/html', 'application/x-ndjson', 'application/jsonl'])(
      'ignores a body that is not JSON: %s',
      (type) => {
        const response = jsonResponse(401, {}, type);
        expect(isWatchedResponse('/api/x', response, ORIGIN)).toBe(false);
      },
    );

    it('ignores a response with no content type', () => {
      const response = new Response('x', { status: 401 });
      response.headers.delete('content-type');
      expect(isWatchedResponse('/api/x', response, ORIGIN)).toBe(false);
    });

    it('ignores another origin and paths outside /api/', () => {
      expect(
        isWatchedResponse('https://other.test/api/x', sessionExpired(), ORIGIN),
      ).toBe(false);
      expect(isWatchedResponse('/login', sessionExpired(), ORIGIN)).toBe(false);
    });
  });

  describe('reactionTo', () => {
    it('sends SESSION_EXPIRED to sign-in', () => {
      expect(reactionTo({ code: 'SESSION_EXPIRED' })).toEqual({
        kind: 'sign-in',
      });
    });

    it.each([
      ['SALES_REP_CUSTOMER_GONE', 'sales-rep-picker'],
      ['SALES_REP_INACTIVE', 'sales-rep-picker'],
      ['SALES_REP_SESSION_UNAVAILABLE', 'sales-rep-retry'],
    ])('answers %s with %s', (code, kind) => {
      expect(reactionTo({ code })).toEqual({ kind });
    });

    it('keeps its row when the data carries more fields', () => {
      expect(reactionTo({ code: 'SESSION_EXPIRED', now: 1 })?.kind).toBe(
        'sign-in',
      );
    });

    it.each([
      { code: 'UNAUTHORIZED' },
      { code: 'toString' },
      { code: '__proto__' },
      { code: 1 },
      { code: ['SESSION_EXPIRED'] },
      {},
      null,
      undefined,
      'SESSION_EXPIRED',
    ])('answers null for %j', (data) => {
      expect(reactionTo(data)).toBeNull();
    });
  });

  describe('watchApiResponses', () => {
    it('answers the same response object for a watched refusal and reacts', async () => {
      const response = sessionExpired();
      const { target, react } = watched(async () => response);

      expect(await target.fetch('/api/orders')).toBe(response);
      expect(react).toHaveBeenCalledExactlyOnceWith({ kind: 'sign-in' });
      expect((await response.json()).data.code).toBe('SESSION_EXPIRED');
    });

    it.each([
      ['a success', '/api/orders', () => jsonResponse(200, { ok: true })],
      [
        'another code',
        '/api/orders',
        () => jsonResponse(401, { data: { code: 'UNAUTHORIZED' } }),
      ],
      ['a third-party refusal', 'https://other.test/api/x', sessionExpired],
      [
        'a Sentry envelope',
        'https://o1.ingest.sentry.io/api/1/envelope/',
        sessionExpired,
      ],
    ])(
      'answers the same object for %s, without a reaction',
      async (_, url, make) => {
        const response = make();
        const { target, react } = watched(async () => response);

        expect(await target.fetch(url)).toBe(response);
        expect(react).not.toHaveBeenCalled();
      },
    );

    it('passes the request to the original unchanged', async () => {
      const { target, original } = watched(async () => jsonResponse(200, {}));
      const init = { method: 'PUT', body: '{}' };

      await target.fetch('/api/user/profile', init);

      expect(original).toHaveBeenCalledExactlyOnceWith(
        '/api/user/profile',
        init,
      );
      expect(original.mock.calls[0]?.[1]).toBe(init);
    });

    it('lets a rejection through as the same error', async () => {
      const error = new TypeError('Failed to fetch');
      const { target, react } = watched(() => Promise.reject(error));

      await expect(target.fetch('/api/orders')).rejects.toBe(error);
      expect(react).not.toHaveBeenCalled();
    });

    it.each([null, 'SESSION_EXPIRED', 401, ['SESSION_EXPIRED']])(
      'answers without a reaction for the JSON body %j',
      async (body) => {
        const response = jsonResponse(401, body);
        const { target, react } = watched(async () => response);

        expect(await target.fetch('/api/orders')).toBe(response);
        expect(react).not.toHaveBeenCalled();
      },
    );

    it('never throws on a JSON content type with a broken body', async () => {
      const response = jsonResponse(401, {});
      const broken = new Response('{not json', {
        status: 401,
        headers: response.headers,
      });
      const { target, react } = watched(async () => broken);

      expect(await target.fetch('/api/orders')).toBe(broken);
      expect(react).not.toHaveBeenCalled();
      expect(await broken.text()).toBe('{not json');
    });

    it('never throws when the reaction throws', async () => {
      const response = sessionExpired();
      const react = vi.fn(() => {
        throw new Error('navigation failed');
      });
      const target = { fetch: (async () => response) as typeof fetch };
      watchApiResponses(target, { origin: () => ORIGIN, react });

      expect(await target.fetch('/api/orders')).toBe(response);
      expect(react).toHaveBeenCalledOnce();
    });
  });

  describe('createRefusalReactor', () => {
    const signIn: ApiRefusalReaction = { kind: 'sign-in' };
    const retry: ApiRefusalReaction = { kind: 'sales-rep-retry' };

    it('leaves the page once, also for refusals that arrive together', async () => {
      const leave = vi.fn(() => true);
      const reactor = createRefusalReactor({ 'sign-in': leave });
      const target = { fetch: (async () => sessionExpired()) as typeof fetch };
      watchApiResponses(target, { origin: () => ORIGIN, react: reactor.react });

      await Promise.all(
        Array.from({ length: 5 }, () => target.fetch('/api/orders')),
      );

      expect(leave).toHaveBeenCalledOnce();
    });

    it('stays open to the next refusal when a handler stayed', () => {
      const stay = vi.fn(() => false);
      const leave = vi.fn(() => true);
      const reactor = createRefusalReactor({
        'sales-rep-retry': stay,
        'sign-in': leave,
      });

      reactor.react(retry);
      reactor.react(retry);
      reactor.react(signIn);
      reactor.react(signIn);

      expect(stay).toHaveBeenCalledTimes(2);
      expect(leave).toHaveBeenCalledOnce();
    });

    it('drops every reaction once a handler left, whatever its kind', () => {
      const leave = vi.fn(() => true);
      const stay = vi.fn(() => false);
      const reactor = createRefusalReactor({
        'sign-in': leave,
        'sales-rep-retry': stay,
      });

      reactor.react(signIn);
      reactor.react(retry);

      expect(stay).not.toHaveBeenCalled();
    });

    it('does nothing for a reaction it has no handler for, and stays open', () => {
      const leave = vi.fn(() => true);
      const reactor = createRefusalReactor({ 'sign-in': leave });

      expect(() => reactor.react({ kind: 'sales-rep-picker' })).not.toThrow();
      reactor.react(signIn);
      expect(leave).toHaveBeenCalledOnce();
    });

    it('leaves again after a reset (a page restored from the back-forward cache)', () => {
      const leave = vi.fn(() => true);
      const reactor = createRefusalReactor({ 'sign-in': leave });

      reactor.react(signIn);
      reactor.react(signIn);
      reactor.reset();
      reactor.react(signIn);

      expect(leave).toHaveBeenCalledTimes(2);
      expect(leave).toHaveBeenCalledWith(signIn);
    });
  });

  describe('buildLoginRedirect', () => {
    it('builds a redirect URL with encoded currentPath', () => {
      expect(
        buildLoginRedirect({
          loginPath: '/se/sv/login',
          currentPath: '/se/sv/portal/quotations',
        }),
      ).toBe('/se/sv/login?redirect=%2Fse%2Fsv%2Fportal%2Fquotations');
    });

    it('preserves query strings inside the redirect target', () => {
      expect(
        buildLoginRedirect({
          loginPath: '/se/sv/login',
          currentPath: '/se/sv/portal/orders?page=2',
        }),
      ).toBe('/se/sv/login?redirect=%2Fse%2Fsv%2Fportal%2Forders%3Fpage%3D2');
    });

    it('returns null when already on a login page (avoids loops)', () => {
      expect(
        buildLoginRedirect({
          loginPath: '/se/sv/login',
          currentPath: '/se/sv/login',
        }),
      ).toBeNull();
      expect(
        buildLoginRedirect({
          loginPath: '/se/sv/login',
          currentPath: '/se/sv/login?redirect=%2Fse%2Fsv%2Fportal',
        }),
      ).toBeNull();
    });

    it('drops unsafe redirect targets (protocol-relative) and navigates to bare login', () => {
      expect(
        buildLoginRedirect({
          loginPath: '/se/sv/login',
          currentPath: '//evil.com/steal',
        }),
      ).toBe('/se/sv/login');
    });

    it('drops unsafe redirect targets (absolute URL)', () => {
      expect(
        buildLoginRedirect({
          loginPath: '/se/sv/login',
          currentPath: 'https://evil.com/steal',
        }),
      ).toBe('/se/sv/login');
    });

    it('drops empty currentPath and navigates to bare login', () => {
      expect(
        buildLoginRedirect({
          loginPath: '/se/sv/login',
          currentPath: '',
        }),
      ).toBe('/se/sv/login');
    });

    it('builds a redirect for paths that merely contain the substring "login"', () => {
      const result = buildLoginRedirect({
        loginPath: '/se/sv/login',
        currentPath: '/se/sv/login-as-user',
      });
      expect(result).toBe(
        '/se/sv/login?redirect=' + encodeURIComponent('/se/sv/login-as-user'),
      );
    });

    it('builds a redirect for /checkout/login-return (no exact login segment)', () => {
      const result = buildLoginRedirect({
        loginPath: '/se/sv/login',
        currentPath: '/se/sv/checkout/login-return',
      });
      expect(result).toBe(
        '/se/sv/login?redirect=' +
          encodeURIComponent('/se/sv/checkout/login-return'),
      );
    });

    it('skips redirect when the path has an exact /login segment', () => {
      expect(
        buildLoginRedirect({
          loginPath: '/se/sv/login',
          currentPath: '/se/sv/login',
        }),
      ).toBeNull();
    });

    it('skips redirect when the path has a /login segment with trailing query', () => {
      expect(
        buildLoginRedirect({
          loginPath: '/se/sv/login',
          currentPath: '/se/sv/login?redirect=/foo',
        }),
      ).toBeNull();
    });
  });
});

describe('IDENTITY_CHANGED', () => {
  const now = { kind: 'customer', companyId: '4', name: 'Example Industri AB' };

  it('reacts with who the browser is now', () => {
    expect(reactionTo({ code: 'IDENTITY_CHANGED', now })).toEqual({
      kind: 'identity-changed',
      now,
    });
  });

  it.each([undefined, null, { kind: 'someone' }, { kind: 'buyer' }])(
    'has no reaction without a readable `now`: %j',
    (bad) => {
      expect(reactionTo({ code: 'IDENTITY_CHANGED', now: bad })).toBeNull();
    },
  );

  it('is read from a 409 by the fetch watcher', async () => {
    const { target, react } = watched(async () =>
      jsonResponse(409, { data: { code: 'IDENTITY_CHANGED', now } }),
    );

    await target.fetch('/api/cart/items', { method: 'POST' });

    expect(react).toHaveBeenCalledWith({ kind: 'identity-changed', now });
  });

  it('a dialog that stays leaves the page open to a later sign-in', () => {
    const handlers = {
      'identity-changed': vi.fn(() => false),
      'sign-in': vi.fn(() => true),
    };
    const { react } = createRefusalReactor(handlers);
    const changed: ApiRefusalReaction = {
      kind: 'identity-changed',
      now: { kind: 'signed-out' },
    };

    react(changed);
    react({ kind: 'sign-in' });

    expect(handlers['identity-changed']).toHaveBeenCalledWith(changed);
    expect(handlers['sign-in']).toHaveBeenCalledOnce();
  });

  it('a silent reload leaves: nothing after it acts', () => {
    const handlers = {
      'identity-changed': vi.fn(() => true),
      'sign-in': vi.fn(() => true),
    };
    const { react } = createRefusalReactor(handlers);

    react({ kind: 'identity-changed', now: { kind: 'signed-out' } });
    react({ kind: 'sign-in' });

    expect(handlers['sign-in']).not.toHaveBeenCalled();
  });
});
