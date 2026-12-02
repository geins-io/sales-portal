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

const listeners = new Map<string, (event: { persisted: boolean }) => void>();
const assign = vi.fn();
const original = vi.fn<typeof fetch>(async () => sessionExpired());
vi.stubGlobal('window', {
  fetch: original,
  location: { origin: 'https://shop.test', assign },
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
});
