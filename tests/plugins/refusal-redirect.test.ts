import { readdirSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach } from 'vitest';

type Route = { fullPath: string; path: string; params: Record<string, string> };
type Plugin = {
  name: string;
  enforce: string;
  setup: (nuxtApp: { $router: { currentRoute: { value: Route } } }) => void;
};
let captured: Plugin | null = null;

vi.mock('#app/nuxt', () => ({
  defineNuxtPlugin: (plugin: Plugin) => {
    captured = plugin;
    return plugin;
  },
}));

const sessionExpired = () =>
  new Response(JSON.stringify({ data: { code: 'SESSION_EXPIRED' } }), {
    status: 401,
    headers: { 'content-type': 'application/json' },
  });

const refused = (status: number, code: string) => () =>
  new Response(JSON.stringify({ data: { code } }), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const listeners = new Map<string, (event: { persisted: boolean }) => void>();
const assign = vi.fn();
const reload = vi.fn();
const original = vi.fn<typeof fetch>(async () => sessionExpired());
vi.stubGlobal('window', {
  fetch: original,
  location: { origin: 'https://shop.test', assign, reload },
  addEventListener: (
    type: string,
    listener: (event: { persisted: boolean }) => void,
  ) => listeners.set(type, listener),
});

await import('../../app/plugins/00.refusal-redirect.client');

const route = {
  value: {
    fullPath: '/se/nb/portal/account?tab=1',
    path: '/se/nb/portal/account',
    params: { market: 'se', locale: 'nb' },
  },
};
captured!.setup({ $router: { currentRoute: route } });

// First, before any pageshow: a fresh page reloads.
it('loads a fresh page again when a rep session cannot be renewed', async () => {
  const before = route.value;
  route.value = {
    fullPath: '/se/sv/portal',
    path: '/se/sv/portal',
    params: { market: 'se', locale: 'sv' },
  };
  original.mockImplementationOnce(async () =>
    refused(503, 'SALES_REP_SESSION_UNAVAILABLE')(),
  );

  await window.fetch('/api/cart');

  expect(reload).toHaveBeenCalledOnce();
  route.value = before;
  reload.mockClear();
});

describe('refusal-redirect plugin', () => {
  beforeEach(() => {
    assign.mockClear();
    listeners.get('pageshow')?.({ persisted: true });
  });

  it('runs early, sorted right after page-locale-fetch', () => {
    expect(captured?.enforce).toBe('pre');
    expect(captured?.name).toBe('refusal-redirect');
    const plugins = readdirSync('app/plugins').sort();
    const self = plugins.indexOf('00.refusal-redirect.client.ts');
    expect(plugins[self - 1]).toBe('00.page-locale-fetch.client.ts');
  });

  it("sends a refused call to the route's sign-in page, with the way back", async () => {
    await window.fetch('/api/user/profile', { method: 'PUT' });

    expect(assign).toHaveBeenCalledExactlyOnceWith(
      '/se/nb/login?redirect=%2Fse%2Fnb%2Fportal%2Faccount%3Ftab%3D1',
    );
  });

  it('leaves once per page, and again after a back-forward cache restore', async () => {
    await window.fetch('/api/orders');
    await window.fetch('/api/orders');
    expect(assign).toHaveBeenCalledOnce();

    listeners.get('pageshow')?.({ persisted: false });
    await window.fetch('/api/orders');
    expect(assign).toHaveBeenCalledOnce();

    listeners.get('pageshow')?.({ persisted: true });
    await window.fetch('/api/orders');
    expect(assign).toHaveBeenCalledTimes(2);
  });

  it('stays on the sign-in page itself', async () => {
    route.value = {
      fullPath: '/se/sv/login',
      path: '/se/sv/login',
      params: { market: 'se', locale: 'sv' },
    };

    await window.fetch('/api/auth/me');

    expect(assign).not.toHaveBeenCalled();
  });

  it('stays open on the sign-in page to a refusal that does leave', async () => {
    route.value = {
      fullPath: '/se/sv/login',
      path: '/se/sv/login',
      params: { market: 'se', locale: 'sv' },
    };
    original.mockImplementationOnce(async () => sessionExpired());
    await window.fetch('/api/auth/me');

    original.mockImplementationOnce(async () =>
      refused(409, 'SALES_REP_CUSTOMER_GONE')(),
    );
    await window.fetch('/api/cart');

    expect(assign).toHaveBeenCalledExactlyOnceWith(
      '/se/sv/sales-rep/choose-customer',
    );
  });

  describe("a rep's customer session", () => {
    const at = (path: string) => {
      const [, market = 'se', locale = 'sv'] = path.split('/');
      route.value = { fullPath: path, path, params: { market, locale } };
    };

    beforeEach(() => {
      reload.mockClear();
    });

    it.each([
      [409, 'SALES_REP_CUSTOMER_GONE'],
      [403, 'SALES_REP_INACTIVE'],
    ])(
      "sends a %i %s to the picker in the page's market and language",
      async (status, code) => {
        at('/fi/en/p/kopparror-12-mm');
        original.mockImplementation(async () => refused(status, code)());

        await window.fetch('/api/cart', { method: 'POST' });

        expect(assign).toHaveBeenCalledExactlyOnceWith(
          '/fi/en/sales-rep/choose-customer',
        );
      },
    );

    it('loads the picker again once on the picker itself, to show the inactive card', async () => {
      at('/se/sv/sales-rep/choose-customer');
      original.mockImplementation(async () =>
        refused(403, 'SALES_REP_INACTIVE')(),
      );

      await window.fetch('/api/sales-rep/session', { method: 'POST' });
      await window.fetch('/api/sales-rep/session', { method: 'POST' });

      expect(reload).toHaveBeenCalledOnce();
      expect(assign).not.toHaveBeenCalled();
    });

    it('loads a store page again once while the session cannot be renewed', async () => {
      at('/se/sv/portal');
      original.mockImplementation(async () =>
        refused(503, 'SALES_REP_SESSION_UNAVAILABLE')(),
      );

      await window.fetch('/api/cart');
      await window.fetch('/api/cart');

      expect(reload).toHaveBeenCalledOnce();
      expect(assign).not.toHaveBeenCalled();
    });

    it('never loads a rep-step page again, so the picker cannot loop', async () => {
      at('/se/sv/sales-rep/choose-customer');
      original.mockImplementation(async () =>
        refused(503, 'SALES_REP_SESSION_UNAVAILABLE')(),
      );

      await window.fetch('/api/cart');

      expect(reload).not.toHaveBeenCalled();
    });

    it('may load again after a back-forward cache restore', async () => {
      at('/se/sv/portal');
      original.mockImplementation(async () =>
        refused(503, 'SALES_REP_SESSION_UNAVAILABLE')(),
      );
      await window.fetch('/api/cart');

      listeners.get('pageshow')?.({ persisted: false });
      await window.fetch('/api/cart');
      expect(reload).toHaveBeenCalledOnce();

      listeners.get('pageshow')?.({ persisted: true });
      await window.fetch('/api/cart');
      expect(reload).toHaveBeenCalledTimes(2);
    });

    it('still sends to sign-in after a retry that stayed', async () => {
      at('/se/sv/sales-rep/choose-customer');
      original.mockImplementation(async () =>
        refused(503, 'SALES_REP_SESSION_UNAVAILABLE')(),
      );
      await window.fetch('/api/cart');

      original.mockImplementation(async () => sessionExpired());
      await window.fetch('/api/sales-rep/companies');

      expect(assign).toHaveBeenCalledOnce();
    });
  });
});

const mockIdentityReact = vi.fn();
vi.mock('../../app/stores/identity-change', () => ({
  useIdentityChangeStore: () => ({
    react: (...args: unknown[]) => {
      mockIdentityReact(...args);
      return false;
    },
  }),
}));

describe('a write refused because another tab changed who is signed in', () => {
  it('hands who the browser is now to the identity-change store, and stays', async () => {
    const now = {
      kind: 'customer',
      companyId: '4',
      name: 'Example Industri AB',
    };
    // A page of its own: the tests above left theirs.
    listeners.get('pageshow')?.({ persisted: true });
    assign.mockReset();
    reload.mockReset();
    original.mockImplementationOnce(
      async () =>
        new Response(
          JSON.stringify({ data: { code: 'IDENTITY_CHANGED', now } }),
          {
            status: 409,
            headers: { 'content-type': 'application/json' },
          },
        ),
    );

    await window.fetch('/api/cart/items', { method: 'POST' });

    expect(mockIdentityReact).toHaveBeenCalledWith(now);
    expect(assign).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });
});
