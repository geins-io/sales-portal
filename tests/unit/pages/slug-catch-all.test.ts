// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  computed,
  ref,
  defineComponent,
  h,
  Suspense,
  onErrorCaptured,
} from 'vue';
import { mount, flushPromises } from '@vue/test-utils';
import { defaultMountOptions } from '../../utils/component';
import {
  normalizeSlugToPath,
  stripLocaleMarketPrefix,
} from '../../../shared/utils/locale-market';
import { useCmsMenu } from '../../../app/composables/useCmsMenu';

/**
 * Tests the key computation logic used by [...slug].vue to ensure
 * different routes produce different component keys.
 *
 * The catch-all page uses normalizedPath as the :key for the dynamic component.
 * This must produce unique keys for different category/subcategory navigations
 * so Vue properly re-renders the component (resetting pagination, filters, etc).
 */
describe('[...slug] page: component key uniqueness', () => {
  function computeKey(slug: string[]): string {
    return stripLocaleMarketPrefix(normalizeSlugToPath(slug));
  }

  it('produces different keys for parent vs subcategory', () => {
    const parentKey = computeKey(['se', 'sv', 'material']);
    const subKey = computeKey(['se', 'sv', 'material', 'epoxy']);

    expect(parentKey).toBe('/material');
    expect(subKey).toBe('/material/epoxy');
    expect(parentKey).not.toBe(subKey);
  });

  it('produces different keys for different categories of same type', () => {
    const key1 = computeKey(['se', 'sv', 'material']);
    const key2 = computeKey(['se', 'sv', 'clothing']);

    expect(key1).not.toBe(key2);
  });

  it('produces different keys for different slugs', () => {
    const key1 = computeKey(['se', 'sv', 'shoes']);
    const key2 = computeKey(['se', 'sv', 'nike']);

    expect(key1).not.toBe(key2);
  });

  it('strips locale/market prefix consistently', () => {
    const withPrefix = computeKey(['se', 'sv', 'material']);
    const withoutPrefix = computeKey(['material']);

    expect(withPrefix).toBe('/material');
    expect(withoutPrefix).toBe('/material');
  });

  it('handles single-segment paths', () => {
    const key = computeKey(['se', 'sv', 'about']);
    expect(key).toBe('/about');
  });

  it('handles root path', () => {
    const key = computeKey([]);
    expect(key).toBe('/');
  });
});

// ---------------------------------------------------------------------------
// Entity-URL fallback: CMS miss -> recovery (useEntityUrlRecovery) -> 301 / 404.
// ---------------------------------------------------------------------------
//
// The catch-all is a page with a top-level `await useFetch`, so its setup is
// async and needs a Suspense parent to render. The catch-all hands its CMS read
// to the recovery composable, which runs for real against the resolver double
// below and drives the navigateTo / createError doubles.

// CMS page fetch result, overridden per test to simulate hit/miss.
const mockCmsData = ref<Record<string, unknown> | null>(null);
const mockCmsError = ref<unknown>(null);
// Resolver fetch result (answered through the internalFetch double below).
const mockResolveData = ref<Record<string, unknown> | null>(null);
const mockResolveError = ref<unknown>(null);

const mockUseFetch = vi.fn((...args: unknown[]) => {
  const url =
    typeof args[0] === 'function' ? (args[0] as () => string)() : args[0];
  if (typeof url === 'string' && url.includes('/api/resolve-url')) {
    return {
      data: mockResolveData,
      error: mockResolveError,
      status: ref('idle'),
      pending: ref(false),
      refresh: vi.fn(),
      execute: vi.fn(),
    };
  }
  // CMS page fetch (default). It has answered, as on SSR and after a client
  // navigation; the deferred read is covered in the composable's own tests.
  return {
    data: mockCmsData,
    error: mockCmsError,
    status: computed(() => (mockCmsError.value ? 'error' : 'success')),
    pending: ref(false),
    refresh: vi.fn(),
    execute: vi.fn(),
  };
});

vi.mock('#app/composables/fetch', () => ({
  useFetch: (...args: unknown[]) => mockUseFetch(...args),
}));
vi.stubGlobal('useFetch', (...args: unknown[]) => mockUseFetch(...args));

const navigateToMock = vi.fn<typeof navigateTo>(() => Promise.resolve());
const createErrorMock = vi.fn((opts: unknown) => {
  const err = new Error('createError') as Error & { data?: unknown };
  err.data = opts;
  return err;
});

// The real recovery composable runs; only its boundaries are doubles. The
// resolver answers through `internalFetch`, a set error rejecting as a failed
// fetch does, and navigateTo / createError are the spies the tests watch.
const internalFetchMock = vi.fn((_url: string, _opts?: unknown) =>
  mockResolveError.value
    ? Promise.reject(mockResolveError.value)
    : Promise.resolve(mockResolveData.value),
);
vi.mock('../../../app/utils/internal-fetch', () => ({
  internalFetch: (url: string, opts?: unknown) => internalFetchMock(url, opts),
}));
vi.mock('#app/nuxt', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#app/nuxt')>()),
  useNuxtApp: () => ({ runWithContext: <T>(fn: () => T): T => fn() }),
}));

// localePath re-adds the /{market}/{locale}/ prefix to a locale-free path,
// matching the live-verified canonical fixtures.
const mockRoute = {
  path: '/se/sv/material/grenror',
  params: { slug: ['se', 'sv', 'material', 'grenror'] },
  query: {},
  hash: '',
  fullPath: '/se/sv/material/grenror',
  name: 'slug',
};
vi.stubGlobal('useRoute', () => mockRoute);

// navigateTo / useRoute / useRouter are auto-imported by the SFC from
// #app/composables/router; createError from #app/composables/error. Mock the
// modules (not just globalThis) so the page calls these test doubles.
vi.mock('#app/composables/router', () => ({
  useRoute: () => mockRoute,
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    afterEach: vi.fn(),
    currentRoute: { value: mockRoute },
  }),
  navigateTo: (...args: Parameters<typeof navigateToMock>) =>
    navigateToMock(...args),
}));
vi.mock('#app/composables/error', () => ({
  createError: (opts: unknown) => {
    throw createErrorMock(opts);
  },
}));

vi.mock('../../../app/composables/useLocaleMarket', () => ({
  useLocaleMarket: () => ({
    currentMarket: { value: 'se' },
    currentLocale: { value: 'sv' },
    localePath: (path: string) =>
      `/se/sv${path.startsWith('/') ? path : '/' + path}`,
    localeQuery: { value: {} },
    validMarkets: { value: new Set(['se']) },
  }),
}));
vi.stubGlobal('useLocaleMarket', () => ({
  currentMarket: { value: 'se' },
  currentLocale: { value: 'sv' },
  localePath: (path: string) =>
    `/se/sv${path.startsWith('/') ? path : '/' + path}`,
  localeQuery: { value: {} },
  validMarkets: { value: new Set(['se']) },
}));

vi.stubGlobal(
  'useSeoLinks',
  vi.fn(() => ({ seoLinks: ref([]) })),
);
vi.stubGlobal('useSeoMeta', vi.fn());
vi.stubGlobal('useHead', vi.fn());
/**
 * `useCmsMenu` was stubbed to `ref(null)` for every key, so no test ever ran
 * the configured branch and `sidebarMenuId` was always null. Run the real
 * composable against a tenant fixture instead: it reads
 * `tenant.cms.menus[key]`, so the id that reaches PageSidebarNav is the
 * configured one and pointing the config elsewhere turns the case below red.
 *
 * This tier has no `useTenant` mock — `setup-components.ts` is a components-tier
 * setup file — so the global is stubbed here and the composable is imported
 * rather than reimplemented. A reimplementation would assert the mirror, which
 * is what the map calls a `reader` and not proof of the cell.
 */
// `useCmsMenu` reads `useTenant` through Nuxt's auto-import transform, which
// resolves to the composable module rather than to a global — so the module is
// what has to be mocked. Hoisted because `vi.mock` runs before the file body.
const { mockTenant } = vi.hoisted(() => ({
  mockTenant: { value: null as Record<string, unknown> | null },
}));
vi.mock('../../../app/composables/useTenant', () => ({
  useTenant: () => ({ tenant: mockTenant }),
}));
vi.stubGlobal('useTenant', () => ({ tenant: mockTenant }));
vi.stubGlobal('useCmsMenu', useCmsMenu);

const SIDEBAR_MENU_LOCATION = 'sidebar-fallback-location';

function configureSidebarMenu(menuLocationId: string | null) {
  mockTenant.value = {
    cms: {
      menus:
        menuLocationId === null ? {} : { sidebar_fallback: { menuLocationId } },
    },
  };
}
vi.mock('#app/composables/head', () => ({
  useHead: vi.fn(),
  useSeoMeta: vi.fn(),
}));

const stubs = {
  CmsWidgetArea: {
    // frameRichText typed as Boolean so a bare `frame-rich-text` attribute
    // coerces to true, mirroring the real component's typed prop.
    props: {
      containers: Array,
      flush: Boolean,
      frameRichText: Boolean,
      fullBleed: Boolean,
    },
    template:
      '<div data-testid="cms-widget-area" :data-frame-rich-text="frameRichText" :data-full-bleed="fullBleed" />',
  },
  PageSidebarNav: {
    props: ['menuLocationId'],
    template:
      '<div data-testid="sidebar-nav" :data-menu-location-id="menuLocationId" />',
  },
  ErrorBoundary: { template: '<div><slot /></div>' },
  Skeleton: { template: '<div data-testid="skeleton" />' },
  EmptyState: { template: '<div data-testid="route-error" />' },
};

// The first Suspense mount of the catch-all SFC compiles the page and its
// auto-imported children, which is slow under full-suite contention (the node
// tier runs non-isolated + concurrent). Give the mounting cases a generous
// budget so they do not flake on the default 5s timeout.
const MOUNT_TIMEOUT = 30000;

async function mountCatchAll() {
  const { default: SlugPage } =
    await import('../../../app/pages/[...slug].vue');
  const Wrapper = defineComponent({
    components: { SlugPage },
    setup() {
      // The 404 path throws createError from inside the page's async setup,
      // which rejects Suspense. Capture it here so the expected throw does not
      // surface as an unhandled rejection; the createErrorMock spy is what the
      // tests assert against.
      onErrorCaptured(() => false);
      return () => h(Suspense, null, { default: () => h(SlugPage) });
    },
  });
  const wrapper = mount(Wrapper, {
    ...defaultMountOptions,
    global: {
      ...defaultMountOptions.global,
      stubs: {
        ...(defaultMountOptions.global?.stubs ?? {}),
        ...stubs,
      },
    },
  });
  await flushPromises();
  return wrapper;
}

describe('[...slug] page: entity-url fallback', () => {
  beforeEach(() => {
    mockCmsData.value = null;
    mockCmsError.value = null;
    mockResolveData.value = null;
    mockResolveError.value = null;
    mockRoute.path = '/se/sv/material/grenror';
    mockRoute.params = { slug: ['se', 'sv', 'material', 'grenror'] };
    navigateToMock.mockClear();
    createErrorMock.mockClear();
    internalFetchMock.mockClear();
    mockUseFetch.mockClear();
  });

  // On a prefixed route the slug comes without its prefix. `om-oss` has the
  // shape of a `dk-eur` market and `vd` that of a locale.
  it(
    'reads a prefixed CMS slug shaped like a market and locale as content',
    async () => {
      mockCmsData.value = { containers: [] };
      mockRoute.path = '/se/sv/om-oss/vd';
      mockRoute.params = { slug: ['om-oss', 'vd'] };

      await mountCatchAll();

      const urls = mockUseFetch.mock.calls.map(([url]) =>
        typeof url === 'function' ? (url as () => string)() : url,
      );
      expect(urls).toContain('/api/cms/page/vd');
      expect(urls).not.toContain('/api/cms/page//');
    },
    MOUNT_TIMEOUT,
  );

  it(
    'recovers a CMS miss by asking the resolver for the route path',
    async () => {
      mockCmsData.value = null;
      mockResolveData.value = {
        type: 'category',
        canonicalAppPath: '/se/sv/c/material/grenror',
      };

      await mountCatchAll();

      expect(internalFetchMock).toHaveBeenCalledTimes(1);
      expect(internalFetchMock).toHaveBeenCalledWith('/api/resolve-url', {
        query: { path: '/se/sv/material/grenror' },
      });
    },
    MOUNT_TIMEOUT,
  );

  it(
    'redirects CMS miss to the canonicalAppPath returned by the resolver',
    async () => {
      mockResolveData.value = {
        type: 'product',
        canonicalAppPath: '/se/sv/p/material/grenror/grenror-150-150-88',
      };

      await mountCatchAll();

      expect(navigateToMock).toHaveBeenCalledWith(
        '/se/sv/p/material/grenror/grenror-150-150-88',
        { redirectCode: 301, replace: true },
      );
      expect(createErrorMock).not.toHaveBeenCalled();
    },
    MOUNT_TIMEOUT,
  );

  it(
    'navigates to the locale-prefixed redirect target on a renamed slug',
    async () => {
      mockResolveData.value = { redirect: '/se/sv/new-page-slug' };

      await mountCatchAll();

      expect(navigateToMock).toHaveBeenCalledWith('/se/sv/new-page-slug', {
        redirectCode: 301,
        replace: true,
      });
      expect(createErrorMock).not.toHaveBeenCalled();
    },
    MOUNT_TIMEOUT,
  );

  it(
    'throws 404 when both CMS and resolver miss',
    async () => {
      mockResolveData.value = null;
      mockResolveError.value = { statusCode: 404 };

      await mountCatchAll();

      expect(internalFetchMock).toHaveBeenCalledTimes(1);
      expect(navigateToMock).not.toHaveBeenCalled();
      expect(createErrorMock).toHaveBeenCalledTimes(1);
      expect(createErrorMock.mock.calls[0]?.[0]).toMatchObject({
        statusCode: 404,
        fatal: true,
      });
    },
    MOUNT_TIMEOUT,
  );

  it(
    'recovers a CMS read that answered 404',
    async () => {
      mockCmsError.value = { statusCode: 404 };
      mockResolveData.value = {
        type: 'category',
        canonicalAppPath: '/se/sv/c/material/grenror',
      };

      await mountCatchAll();

      expect(internalFetchMock).toHaveBeenCalledTimes(1);
    },
    MOUNT_TIMEOUT,
  );

  it(
    'shows the error page, not a redirect, when the CMS read failed',
    async () => {
      // A timed-out read answers 502; the resolver would still find a
      // same-named category and send the buyer there for good with a 301.
      mockCmsError.value = { statusCode: 502, statusMessage: 'Bad Gateway' };
      mockResolveData.value = {
        type: 'category',
        canonicalAppPath: '/se/sv/c/material/grenror',
      };

      await mountCatchAll();

      expect(internalFetchMock).not.toHaveBeenCalled();
      expect(navigateToMock).not.toHaveBeenCalled();
      expect(createErrorMock).toHaveBeenCalledTimes(1);
      expect(createErrorMock.mock.calls[0]?.[0]).toMatchObject({
        statusCode: 502,
        fatal: true,
      });
    },
    MOUNT_TIMEOUT,
  );

  it(
    'shows the error page for a CMS failure that carries no status',
    async () => {
      mockCmsError.value = new Error('fetch failed');

      await mountCatchAll();

      expect(internalFetchMock).not.toHaveBeenCalled();
      expect(createErrorMock.mock.calls[0]?.[0]).toMatchObject({
        statusCode: 500,
        fatal: true,
      });
    },
    MOUNT_TIMEOUT,
  );

  it(
    'does not call recovery and renders when the CMS page exists',
    async () => {
      mockCmsData.value = {
        id: 1,
        containers: [{ name: 'main' }],
      };

      const wrapper = await mountCatchAll();

      expect(internalFetchMock).not.toHaveBeenCalled();
      expect(navigateToMock).not.toHaveBeenCalled();
      expect(createErrorMock).not.toHaveBeenCalled();
      expect(wrapper.find('[data-testid="cms-widget-area"]').exists()).toBe(
        true,
      );
    },
    MOUNT_TIMEOUT,
  );

  it(
    'renders a published page without blocks as an empty page, not a miss',
    async () => {
      mockCmsData.value = {
        id: '26',
        name: 'tom page test',
        title: 'tom page test',
        meta: {},
        tags: [],
        containers: [],
      };

      const wrapper = await mountCatchAll();

      expect(internalFetchMock).not.toHaveBeenCalled();
      expect(navigateToMock).not.toHaveBeenCalled();
      expect(createErrorMock).not.toHaveBeenCalled();
      expect(wrapper.find('[data-testid="cms-empty-page"]').exists()).toBe(
        true,
      );
      expect(wrapper.text()).not.toContain('unable_to_resolve_route');
    },
    MOUNT_TIMEOUT,
  );

  it(
    'throws 404 (no loop) when the resolved target equals the current path',
    async () => {
      // The resolver echoes the current path back (defensive against a
      // self-referential history record).
      mockRoute.path = '/se/sv/new-page-slug';
      mockRoute.params = { slug: ['se', 'sv', 'new-page-slug'] };
      mockResolveData.value = { redirect: '/se/sv/new-page-slug' };

      await mountCatchAll();

      expect(navigateToMock).not.toHaveBeenCalled();
      expect(createErrorMock).toHaveBeenCalledTimes(1);
      expect(createErrorMock.mock.calls[0]?.[0]).toMatchObject({
        statusCode: 404,
      });
    },
    MOUNT_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------
// Content frame (SAL-339): the white bordered "sheet" only wraps the whole
// content area on sidebar/menu pages and apply/contact form pages. Every other
// content page renders full-bleed like the start page, opting blocks into
// block-level rich-text framing via `frame-rich-text`.
// ---------------------------------------------------------------------------
describe('[...slug] page: content frame', () => {
  beforeEach(() => {
    mockCmsData.value = null;
    mockCmsError.value = null;
    mockResolveData.value = null;
    mockResolveError.value = null;
    mockRoute.path = '/se/sv/info';
    mockRoute.params = { slug: ['se', 'sv', 'info'] };
    navigateToMock.mockClear();
    createErrorMock.mockClear();
    internalFetchMock.mockClear();
    mockUseFetch.mockClear();
    configureSidebarMenu(SIDEBAR_MENU_LOCATION);
  });

  it(
    'frames apply/contact form pages on a white bordered sheet',
    async () => {
      mockCmsData.value = {
        id: 1,
        containers: [{ name: 'main' }],
        tags: ['apply'],
      };

      const wrapper = await mountCatchAll();

      expect(wrapper.find('.bg-white').exists()).toBe(true);
    },
    MOUNT_TIMEOUT,
  );

  it(
    'passes the menuLocationId cms.menus.sidebar_fallback configures to the sidebar nav',
    async () => {
      configureSidebarMenu(SIDEBAR_MENU_LOCATION);
      mockCmsData.value = {
        id: 1,
        containers: [{ name: 'main' }],
        tags: ['menu'],
      };

      const wrapper = await mountCatchAll();

      const nav = wrapper.find('[data-testid="sidebar-nav"]');
      expect(nav.exists()).toBe(true);
      expect(nav.attributes('data-menu-location-id')).toBe(
        SIDEBAR_MENU_LOCATION,
      );
    },
    MOUNT_TIMEOUT,
  );

  it(
    'renders no sidebar nav when the tenant configures no sidebar_fallback menu',
    async () => {
      // A tagged page with no configured menu: `sidebarMenuId` is null and the
      // ErrorBoundary around the nav never renders. Without this half the case
      // above would pass on any config at all.
      configureSidebarMenu(null);
      mockCmsData.value = {
        id: 1,
        containers: [{ name: 'main' }],
        tags: ['menu'],
      };

      const wrapper = await mountCatchAll();

      expect(wrapper.find('[data-testid="sidebar-nav"]').exists()).toBe(false);
    },
    MOUNT_TIMEOUT,
  );

  it(
    'renders other content pages full-bleed and enables block-level rich-text framing',
    async () => {
      mockCmsData.value = {
        id: 1,
        containers: [{ name: 'main' }],
        tags: [],
      };

      const wrapper = await mountCatchAll();

      // No page-level sheet wrapper.
      expect(wrapper.find('.bg-white').exists()).toBe(false);
      // Content still renders, with rich-text framing delegated to the blocks.
      const area = wrapper.find('[data-testid="cms-widget-area"]');
      expect(area.exists()).toBe(true);
      expect(area.attributes('data-frame-rich-text')).toBe('true');
      expect(area.attributes('data-full-bleed')).toBe('true');
    },
    MOUNT_TIMEOUT,
  );

  it.each([
    ['a sidebar page', ['menu']],
    ['an apply/contact form page', ['apply']],
  ])(
    'keeps the area of %s inside its frame, not full bleed',
    async (_name, tags) => {
      mockCmsData.value = { id: 1, containers: [{ name: 'main' }], tags };

      const wrapper = await mountCatchAll();

      const area = wrapper.find('[data-testid="cms-widget-area"]');
      expect(area.exists()).toBe(true);
      expect(area.attributes('data-full-bleed')).toBe('false');
    },
    MOUNT_TIMEOUT,
  );
});
