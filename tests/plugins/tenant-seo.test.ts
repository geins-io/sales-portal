import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ref, computed } from 'vue';
import type { ComputedRef } from 'vue';

// The locale ref is shared across all mocks so tests can flip it after plugin
// setup to simulate the post-middleware locale assignment on SSR.
const i18nLocale = ref('sv');
const currentRoute = ref({ path: '/se/sv/' });

// Locale objects mirror nuxt.config i18n: short URL codes mapped to BCP-47
// `language` tags. The plugin reads `language` off these to render <html lang>.
const i18nLocales = ref<
  Array<{ code: string; language: string; name: string }>
>([
  { code: 'en', language: 'en', name: 'English' },
  { code: 'sv', language: 'sv-SE', name: 'Svenska' },
]);

// The plugin now registers two useHead entries: one for title/meta and one
// dedicated high-priority entry for htmlAttrs.lang. Capture every call and
// expose merged accessors so existing assertions (meta) and the new lang
// assertions both resolve against the right entry.
const capturedHeadArgs: Array<Record<string, unknown>> = [];
// Mirrors the real useHead(input, options?) arity: the plugin passes a
// tagPriority bag as the second argument, and a one-parameter mock would make
// vi.fn infer a length-1 call tuple that mock.calls[n][1] cannot index.
const mockUseHead = vi.fn(
  (arg: Record<string, unknown>, options?: Record<string, unknown>) => {
    void options;
    capturedHeadArgs.push(arg);
  },
);

// The last entry that carries htmlAttrs wins for <html lang> in unhead's merge.
function headEntryWithHtmlAttrs(): Record<string, unknown> {
  return [...capturedHeadArgs].reverse().find((a) => 'htmlAttrs' in a) ?? {};
}

// The entry that carries the reactive meta array (title/meta head call).
function headEntryWithMeta(): Record<string, unknown> {
  return [...capturedHeadArgs].reverse().find((a) => 'meta' in a) ?? {};
}

// Back-compat accessor: a merged view so legacy `capturedHeadArg.meta` /
// `capturedHeadArg.htmlAttrs` lookups keep working across the two calls.
const capturedHeadArg = new Proxy(
  {},
  {
    get(_t, prop: string) {
      if (prop === 'htmlAttrs') return headEntryWithHtmlAttrs().htmlAttrs;
      if (prop === 'meta') return headEntryWithMeta().meta;
      const last = capturedHeadArgs[capturedHeadArgs.length - 1] ?? {};
      return (last as Record<string, unknown>)[prop];
    },
    has(_t, prop: string) {
      return capturedHeadArgs.some((a) => prop in a);
    },
  },
) as Record<string, unknown>;

// Capture the input passed to useSchemaOrg.
let capturedSchemaOrgArg: unknown[] = [];
const mockUseSchemaOrg = vi.fn((input: unknown) => {
  capturedSchemaOrgArg = Array.isArray(input) ? input : [input];
});

// defineOrganization and defineWebSite are pass-through in tests so the raw
// schema objects end up in capturedSchemaOrgArg for assertion.
const mockDefineOrganization = vi.fn((schema: unknown) => schema);
const mockDefineWebSite = vi.fn((schema: unknown) => schema);

// Tenant mock - a default locale of 'sv-SE'.
const tenantRef = ref({
  locale: 'sv-SE',
  // Empty by default so the base cases exercise the i18n `language` fallback;
  // the tenant-variant describe below fills it in.
  availableLocales: [] as string[],
  seo: null as null | Record<string, unknown>,
  contact: null as null | Record<string, unknown>,
  branding: { name: 'Test Store', logoUrl: '/logo.svg' },
  theme: { colors: { primary: '#000' } },
  hostname: 'test.example.com',
});

// `ogImageUrl` is a getter on useTenant rather than a field on the config, so
// it cannot be driven through tenantRef the way `seo` and `contact` are.
const ogImageUrlRef = ref<string | null>(null);

const mockUseTenant = vi.fn(() => ({
  tenant: tenantRef,
  brandName: computed(() => 'Test Store'),
  hostname: computed(() => 'test.example.com'),
  ogImageUrl: computed(() => ogImageUrlRef.value),
  suspense: () => Promise.resolve(),
}));

// defineNuxtPlugin - capture the setup function so tests can invoke it with a
// synthetic nuxtApp, avoiding the need for a real Nuxt instance.
type SetupFn = (nuxtApp: Record<string, unknown>) => Promise<void>;
let capturedSetup: SetupFn | null = null;
const mockDefineNuxtPlugin = vi.fn(
  (definition: { name: string; setup: SetupFn }) => {
    capturedSetup = definition.setup;
    return definition;
  },
);

// Mock the modules that Nuxt auto-imports compile to. The Nuxt Vite config
// rewrites `defineNuxtPlugin` -> `#app/nuxt`, `useHead` -> `#app/composables/head`,
// etc. vi.mock intercepts those module resolutions before the plugin loads.
vi.mock('#app/nuxt', () => ({
  defineNuxtPlugin: mockDefineNuxtPlugin,
  tryUseNuxtApp: vi.fn(),
  useNuxtApp: vi.fn(),
}));

vi.mock('#app/composables/head', () => ({
  useHead: mockUseHead,
  useHeadSafe: vi.fn(),
  useServerHead: vi.fn(),
  useServerHeadSafe: vi.fn(),
  useSeoMeta: vi.fn(),
  useServerSeoMeta: vi.fn(),
  injectHead: vi.fn(),
}));

// Resolve the nuxt-schema-org composable path dynamically at collection time so
// the mock is not tied to the pnpm content-addressed store hash, which changes
// between machines and CI environments. require.resolve is intercepted by Vite's
// resolver (configured by getVitestConfigFromNuxt), so it honours the tsconfig
// path alias `nuxt-schema-org -> .pnpm/.../nuxt-schema-org` without embedding
// the hash in source. The `/schema` subpath export is the stable entry point;
// we strip the dist suffix and append the composable path below. require.resolve
// returns a native path, so Windows backslashes are turned into the forward
// slashes the suffix match and the mocked module id both expect.
const { schemaOrgComposablePath } = vi.hoisted(() => {
  const schemaEntry = require
    .resolve('nuxt-schema-org/schema')
    .replaceAll('\\', '/');
  const pkgRoot = schemaEntry.replace(/\/dist\/schema\.[^/]+$/, '');
  return {
    schemaOrgComposablePath: `${pkgRoot}/dist/runtime/app/composables/useSchemaOrg`,
  };
});

vi.mock(schemaOrgComposablePath, () => ({
  useSchemaOrg: mockUseSchemaOrg,
}));

// Belt-and-suspenders: if any real schema-org composable runs despite the mock
// above (e.g. a different resolution path in some environments), useRuntimeConfig
// must not crash the test. Mocking nuxt/app is stable because that package
// specifier does not contain a pnpm hash.
vi.mock('nuxt/app', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useRuntimeConfig: vi.fn(() => ({ public: {}, app: {} })),
  };
});

vi.mock('@unhead/schema-org/vue', () => ({
  defineOrganization: mockDefineOrganization,
  defineWebSite: mockDefineWebSite,
  // stub the rest as no-ops so the import doesn't crash
  defineAddress: vi.fn(),
  defineAggregateOffer: vi.fn(),
  defineAggregateRating: vi.fn(),
  defineArticle: vi.fn(),
  defineBook: vi.fn(),
  defineBreadcrumb: vi.fn(),
  defineComment: vi.fn(),
  defineCourse: vi.fn(),
  defineEvent: vi.fn(),
  defineHowTo: vi.fn(),
  defineImage: vi.fn(),
  defineItemList: vi.fn(),
  defineLocalBusiness: vi.fn(),
  defineProduct: vi.fn(),
  defineRecipe: vi.fn(),
  defineReview: vi.fn(),
  defineWebPage: vi.fn(),
  useSchemaOrg: mockUseSchemaOrg,
}));

// Mock useTenant via its module path used by the plugin.
vi.mock('../../app/composables/useTenant', () => ({
  useTenant: mockUseTenant,
}));

// Import the plugin AFTER all vi.mock calls. Vitest hoists vi.mock to the top,
// so the stubs are in place when the module executes and registers its plugin.
await import('../../app/plugins/tenant-seo');

// Helper - run plugin setup with the given locale and return the nuxtApp used.
async function runSetup(overrideLocale?: string) {
  i18nLocale.value = overrideLocale ?? 'sv';
  capturedHeadArgs.length = 0;
  capturedSchemaOrgArg = [];
  mockUseHead.mockClear();
  mockUseSchemaOrg.mockClear();

  const nuxtApp = {
    $i18n: {
      locale: i18nLocale,
      locales: i18nLocales,
    },
    $router: { currentRoute },
  };

  if (capturedSetup) {
    await capturedSetup(nuxtApp as unknown as Record<string, unknown>);
  }
}

describe('tenant-seo plugin / reactive locale', () => {
  beforeEach(() => {
    i18nLocales.value = [
      { code: 'en', language: 'en', name: 'English' },
      { code: 'sv', language: 'sv-SE', name: 'Svenska' },
    ];
    tenantRef.value = {
      locale: 'sv-SE',
      availableLocales: [],
      seo: null,
      contact: null,
      branding: { name: 'Test Store', logoUrl: '/logo.svg' },
      theme: { colors: { primary: '#000' } },
      hostname: 'test.example.com',
    };
  });

  it('registers a plugin named tenant-seo via defineNuxtPlugin', () => {
    expect(capturedSetup).toBeTypeOf('function');
  });

  describe('htmlAttrs.lang is a getter (not a frozen string)', () => {
    it('htmlAttrs.lang is a function (reactive getter)', async () => {
      await runSetup('sv');
      const htmlAttrs = capturedHeadArg.htmlAttrs as Record<string, unknown>;
      expect(typeof htmlAttrs.lang).toBe('function');
    });

    it('the htmlAttrs head entry is registered with a numeric tagPriority that beats nuxt-seo-utils', async () => {
      await runSetup('en');
      // The second mockUseHead arg is the per-entry options bag. The htmlAttrs
      // entry must carry a numeric priority above nuxt-seo-utils' 'low' weight
      // (102) so it wins unhead's htmlAttrs merge on a hard SSR load.
      const htmlAttrsCall = mockUseHead.mock.calls.find(
        (call) =>
          call[0] && 'htmlAttrs' in (call[0] as Record<string, unknown>),
      );
      expect(htmlAttrsCall).toBeDefined();
      const options = htmlAttrsCall?.[1] as
        { tagPriority?: number } | undefined;
      expect(typeof options?.tagPriority).toBe('number');
      expect(options?.tagPriority as number).toBeGreaterThan(102);
    });

    it('evaluating lang AFTER flipping i18n.locale to en yields the EN BCP-47 tag (render-time reactive)', async () => {
      // Plugin setup runs with locale 'sv' - simulates SSR before middleware.
      await runSetup('sv');

      const htmlAttrs = capturedHeadArg.htmlAttrs as Record<string, unknown>;
      const langGetter = htmlAttrs.lang as () => string;

      // At plugin-setup time the locale is still 'sv' -> BCP-47 'sv-SE'.
      expect(langGetter()).toBe('sv-SE');

      // Middleware fires and sets the URL locale to 'en'.
      i18nLocale.value = 'en';

      // A reactive getter re-reads the locale and maps to the 'en' locale
      // object's `language` ('en'); a stale capture would still return 'sv-SE'.
      expect(langGetter()).toBe('en');
    });

    it('lang getter yields the BCP-47 `language` of the locale set before setup', async () => {
      await runSetup('en');
      const htmlAttrs = capturedHeadArg.htmlAttrs as Record<string, unknown>;
      const langGetter = htmlAttrs.lang as () => string;
      // 'en' locale object declares language 'en'.
      expect(langGetter()).toBe('en');
    });

    it('lang getter maps the sv URL locale to its BCP-47 `language` sv-SE', async () => {
      await runSetup('sv');
      const htmlAttrs = capturedHeadArg.htmlAttrs as Record<string, unknown>;
      const langGetter = htmlAttrs.lang as () => string;
      // 'sv' locale object declares language 'sv-SE'.
      expect(langGetter()).toBe('sv-SE');
    });
  });

  describe('html lang uses the tenant BCP-47 tag, matching hreflang', () => {
    // The tenant's English variant is not stable across tenants, so nuxt.config
    // declares 'en' region-less. The tag has to come from the tenant config.
    const TENANT_LOCALES = ['sv-SE', 'en-GB', 'nb-NO', 'fi-FI', 'da-DK'];

    function langFor(): string {
      const htmlAttrs = capturedHeadArg.htmlAttrs as Record<string, unknown>;
      return (htmlAttrs.lang as () => string)();
    }

    it('resolves en to the tenant variant en-GB rather than the region-less i18n language', async () => {
      tenantRef.value = {
        ...tenantRef.value,
        availableLocales: TENANT_LOCALES,
      };
      await runSetup('en');
      expect(langFor()).toBe('en-GB');
    });

    it('a tenant on en-US yields en-US for the same URL locale', async () => {
      tenantRef.value = {
        ...tenantRef.value,
        availableLocales: ['sv-SE', 'en-US'],
      };
      await runSetup('en');
      expect(langFor()).toBe('en-US');
    });

    it('leaves the four already-regioned locales unchanged', async () => {
      tenantRef.value = {
        ...tenantRef.value,
        availableLocales: TENANT_LOCALES,
      };

      for (const [code, expected] of [
        ['sv', 'sv-SE'],
        ['nb', 'nb-NO'],
        ['fi', 'fi-FI'],
        ['da', 'da-DK'],
      ] as const) {
        i18nLocales.value = [
          ...i18nLocales.value.filter((l) => l.code !== code),
          { code, language: expected, name: code },
        ];
        await runSetup(code);
        expect(langFor()).toBe(expected);
      }
    });

    it('falls back to the i18n `language` when the tenant carries no matching locale', async () => {
      tenantRef.value = {
        ...tenantRef.value,
        availableLocales: ['sv-SE'],
      };
      await runSetup('en');
      // No tenant locale has the 'en' prefix, so the i18n locale object's
      // region-less `language` is used.
      expect(langFor()).toBe('en');
    });

    it('falls back to the short code when neither the tenant nor i18n knows the locale', async () => {
      tenantRef.value = {
        ...tenantRef.value,
        availableLocales: ['sv-SE'],
      };
      await runSetup('xx');
      expect(langFor()).toBe('xx');
    });

    it('the tenant tag is matched on prefix, not on a full-tag equality', async () => {
      tenantRef.value = {
        ...tenantRef.value,
        availableLocales: TENANT_LOCALES,
        locale: '',
      };
      // i18n.locale empty -> tenant.locale empty -> last-resort 'sv', which the
      // tenant carries as 'sv-SE'.
      await runSetup('');
      expect(langFor()).toBe('sv-SE');
    });
  });

  describe('og:locale is reactive via computed meta', () => {
    it('meta passed to useHead is a computed ref (not a plain array)', async () => {
      await runSetup('sv');
      const meta = capturedHeadArg.meta;
      // A computed ref has a .value property and is not a plain Array.
      expect(meta).toBeDefined();
      // Verify it is ref-like (has a value property that is an array).
      expect(Array.isArray((meta as ComputedRef<unknown[]>).value)).toBe(true);
    });

    it('og:locale recomputes when i18n.locale is flipped to en after setup', async () => {
      await runSetup('sv');
      const meta = capturedHeadArg.meta as ComputedRef<
        Array<Record<string, string>>
      >;

      // At setup time locale is 'sv'; og:locale carries the underscore form
      // of the same BCP-47 tag <html lang> gets, resolved from the tenant.
      const ogLocaleAtSetup = meta.value.find(
        (m) => m.property === 'og:locale',
      );
      expect(ogLocaleAtSetup?.content).toBe('sv_SE');

      // Flip locale to 'en' (simulates the route middleware running).
      i18nLocale.value = 'en';

      // The computed re-evaluates - og:locale should now reflect 'en', which
      // stays region-less because neither the tenant nor nuxt.config pins a
      // region to it.
      const ogLocaleAfterFlip = meta.value.find(
        (m) => m.property === 'og:locale',
      );
      expect(ogLocaleAfterFlip?.content).toBe('en');
    });

    it('og:locale uses underscore format for locales with region codes', async () => {
      await runSetup('en-SE');
      const meta = capturedHeadArg.meta as ComputedRef<
        Array<Record<string, string>>
      >;
      const ogLocale = meta.value.find((m) => m.property === 'og:locale');
      expect(ogLocale?.content).toBe('en_SE');
    });

    it('og:locale matches <html lang> for a short code the tenant regions', async () => {
      tenantRef.value = {
        ...tenantRef.value,
        availableLocales: ['sv-SE', 'nb-NO'],
      };
      await runSetup('nb');

      const htmlAttrs = capturedHeadArg.htmlAttrs as Record<string, unknown>;
      expect((htmlAttrs.lang as () => string)()).toBe('nb-NO');

      const meta = capturedHeadArg.meta as ComputedRef<
        Array<Record<string, string>>
      >;
      const ogLocale = meta.value.find((m) => m.property === 'og:locale');
      expect(ogLocale?.content).toBe('nb_NO');
    });
  });

  describe('fallback chain when locale is missing', () => {
    it('falls back to tenant.locale when i18n.locale is empty', async () => {
      // Set i18n.locale to empty string to trigger the fallback chain.
      await runSetup('');

      const htmlAttrs = capturedHeadArg.htmlAttrs as Record<string, unknown>;
      const langGetter = htmlAttrs.lang as () => string;
      // tenant.locale is 'sv-SE'. No locale object has code 'sv-SE' (codes are
      // the short 'en'/'sv'), so the BCP-47 mapping passes the value through.
      expect(langGetter()).toBe('sv-SE');
    });

    it('falls back to sv when both i18n.locale and tenant.locale are absent and maps to BCP-47 sv-SE', async () => {
      tenantRef.value = {
        ...tenantRef.value,
        locale: '',
      } as typeof tenantRef.value;

      await runSetup('');

      const htmlAttrs = capturedHeadArg.htmlAttrs as Record<string, unknown>;
      const langGetter = htmlAttrs.lang as () => string;
      // seoLocale falls back to the last resort 'sv', which maps to the sv
      // locale object's BCP-47 `language` of 'sv-SE'.
      expect(langGetter()).toBe('sv-SE');
    });
  });

  describe('no tenant', () => {
    it('does not call useHead when there is no tenant', async () => {
      mockUseTenant.mockReturnValueOnce({
        ...mockUseTenant(),
        tenant: ref(null),
      } as unknown as ReturnType<typeof mockUseTenant>);
      mockUseHead.mockClear();
      const nuxtApp = { $i18n: { locale: i18nLocale } };
      if (capturedSetup) {
        await capturedSetup(nuxtApp as unknown as Record<string, unknown>);
      }
      expect(mockUseHead).not.toHaveBeenCalled();
    });
  });

  describe('webSiteSchema.inLanguage is reactive', () => {
    it('inLanguage in the webSite schema is a getter (not a frozen string)', async () => {
      await runSetup('sv');
      // capturedSchemaOrgArg is the array passed to useSchemaOrg.
      // Element [1] is the result of defineWebSite (our mock returns the input).
      const webSiteSchemaInput = capturedSchemaOrgArg[1] as Record<
        string,
        unknown
      >;
      // inLanguage should be a function (getter) so it resolves reactively.
      expect(typeof webSiteSchemaInput.inLanguage).toBe('function');
    });

    it('inLanguage getter reflects the current locale after a flip', async () => {
      await runSetup('sv');
      const webSiteSchemaInput = capturedSchemaOrgArg[1] as Record<
        string,
        unknown
      >;
      const inLangGetter = webSiteSchemaInput.inLanguage as () => string;

      expect(inLangGetter()).toBe('sv');

      i18nLocale.value = 'en';
      expect(inLangGetter()).toBe('en');
    });
  });
});

/**
 * One literal `it` per config cell. The titles are written out rather than
 * generated because the coverage map anchors a reference on the `it` call and
 * compares the title verbatim (`tests/unit/config-coverage/map.test.ts`), so a
 * title produced by `it.each` or a template literal can never be referenced.
 *
 * `empty` is a state of its own throughout `seo`: every leaf is
 * `z.string().nullable().optional()` (`server/schemas/store-settings.ts`), so an
 * empty string passes validation and reaches the plugin. Which operator absorbs
 * it differs per field — `||` for the two title fields, a truthiness guard for
 * the rest, and `?.trim()` for `verification` — and that is what these pairs
 * pin down.
 */
describe('tenant-seo plugin / seo and contact fields', () => {
  beforeEach(() => {
    i18nLocales.value = [
      { code: 'en', language: 'en', name: 'English' },
      { code: 'sv', language: 'sv-SE', name: 'Svenska' },
    ];
    ogImageUrlRef.value = null;
    tenantRef.value = {
      locale: 'sv-SE',
      availableLocales: [],
      seo: null,
      contact: null,
      branding: { name: 'Test Store', logoUrl: '/logo.svg' },
      theme: { colors: { primary: '#000' } },
      hostname: 'test.example.com',
    };
  });

  /** The head entry that carries title/titleTemplate/meta. */
  function metaEntry(): Record<string, unknown> {
    return headEntryWithMeta();
  }

  function metaList(): Array<Record<string, string>> {
    const meta = metaEntry().meta as ComputedRef<Array<Record<string, string>>>;
    return meta.value;
  }

  function metaNamed(name: string): Record<string, string> | undefined {
    return metaList().find((m) => m.name === name);
  }

  /** The template is a function of the page's own title. */
  function wrap(pageTitle: string): string {
    const template = metaEntry().titleTemplate as (t?: string | null) => string;
    return template(pageTitle);
  }

  async function withSeo(seo: Record<string, unknown> | null) {
    tenantRef.value = { ...tenantRef.value, seo };
    await runSetup('sv');
  }

  async function withContact(contact: Record<string, unknown> | null) {
    tenantRef.value = { ...tenantRef.value, contact };
    await runSetup('sv');
  }

  describe('seo.defaultTitle', () => {
    it('falls back to the brand name as the title when defaultTitle is absent', async () => {
      await withSeo({});
      expect(metaEntry().title).toBe('Test Store');
    });

    it('treats an empty defaultTitle as absent and titles the page with the brand name', async () => {
      await withSeo({ defaultTitle: '' });
      expect(metaEntry().title).toBe('Test Store');
    });

    it('titles the page with the configured defaultTitle', async () => {
      await withSeo({ defaultTitle: 'Sentinel Default Title' });
      expect(metaEntry().title).toBe('Sentinel Default Title');
    });
  });

  describe('seo.titleTemplate', () => {
    it('wraps a page title with the brand pattern when titleTemplate is absent', async () => {
      await withSeo({});
      expect(wrap('Sentinel Page')).toBe('Sentinel Page - Test Store');
    });

    it('treats an empty titleTemplate as absent and wraps with the brand pattern', async () => {
      await withSeo({ titleTemplate: '' });
      expect(wrap('Sentinel Page')).toBe('Sentinel Page - Test Store');
    });

    it('wraps a page title through the configured titleTemplate', async () => {
      await withSeo({ titleTemplate: '%s :: Sentinel Suffix' });
      expect(wrap('Sentinel Page')).toBe('Sentinel Page :: Sentinel Suffix');
    });
  });

  describe('seo.defaultDescription', () => {
    it('omits the description meta when defaultDescription is absent', async () => {
      await withSeo({});
      expect(metaNamed('description')).toBeUndefined();
    });

    it('omits the description meta when defaultDescription is empty', async () => {
      await withSeo({ defaultDescription: '' });
      expect(metaNamed('description')).toBeUndefined();
    });

    it('renders the configured defaultDescription as the description meta and the WebSite description', async () => {
      await withSeo({ defaultDescription: 'Sentinel description' });
      expect(metaNamed('description')?.content).toBe('Sentinel description');
      // The same value is the only source of the WebSite schema description.
      const webSite = capturedSchemaOrgArg[1] as Record<string, unknown>;
      expect(webSite.description).toBe('Sentinel description');
    });
  });

  describe('seo.defaultKeywords', () => {
    it('renders configured defaultKeywords as a comma-separated keywords meta', async () => {
      await withSeo({ defaultKeywords: ['sentinel-one', 'sentinel-two'] });
      expect(metaNamed('keywords')?.content).toBe('sentinel-one, sentinel-two');
    });

    it('omits the keywords meta when defaultKeywords is an empty list', async () => {
      // The schema normalises '' and ',' to [] before the plugin sees it, so
      // the empty list is the state that actually arrives, not an empty string.
      await withSeo({ defaultKeywords: [] });
      expect(metaNamed('keywords')).toBeUndefined();
    });
  });

  describe('seo.robots', () => {
    it('omits the robots meta when robots is absent', async () => {
      await withSeo({});
      expect(metaNamed('robots')).toBeUndefined();
    });

    it('omits the robots meta when robots is empty', async () => {
      await withSeo({ robots: '' });
      expect(metaNamed('robots')).toBeUndefined();
    });

    it('renders the configured robots value as the robots meta', async () => {
      await withSeo({ robots: 'noindex, nofollow' });
      expect(metaNamed('robots')?.content).toBe('noindex, nofollow');
    });

    describe('on a noindex page', () => {
      afterEach(() => {
        currentRoute.value = { path: '/se/sv/' };
      });

      it.each([
        ['/se/sv/login', 'index, follow', 'noindex, nofollow'],
        ['/dk-eur/en/portal/orders', 'index, follow', 'noindex, nofollow'],
        ['/se/sv/s/epoxy', 'index, follow', 'noindex, follow'],
        ['/se/sv/search', 'index, follow', 'noindex, follow'],
        ['/se/sv/s/epoxy', 'index, nofollow', 'noindex, nofollow'],
        [
          '/se/sv/login',
          'Index , NoFollow,noarchive',
          'noindex, nofollow, noarchive',
        ],
        ['/se/sv/login', '', 'noindex, nofollow'],
        ['/se/sv/login', undefined, 'noindex, nofollow'],
      ])('on %s the store value %s becomes %s', async (path, robots, meta) => {
        currentRoute.value = { path };
        await withSeo({ robots });
        expect(metaNamed('robots')?.content).toBe(meta);
      });

      it('follows the route: the store value is back on other pages', async () => {
        currentRoute.value = { path: '/se/sv/login' };
        await withSeo({ robots: 'index, nofollow' });
        currentRoute.value = { path: '/se/sv/c/login' };
        expect(metaNamed('robots')?.content).toBe('index, nofollow');
      });
    });
  });

  describe('seo.verification', () => {
    it('omits the google-site-verification meta when verification is absent', async () => {
      await withSeo({});
      expect(metaNamed('google-site-verification')).toBeUndefined();
    });

    it('omits the google-site-verification meta when verification is empty or whitespace', async () => {
      await withSeo({ verification: '' });
      expect(metaNamed('google-site-verification')).toBeUndefined();
      // Trimmed before the guard, so whitespace takes the same branch.
      await withSeo({ verification: '   ' });
      expect(metaNamed('google-site-verification')).toBeUndefined();
    });

    it('renders the configured verification token as the google-site-verification meta', async () => {
      await withSeo({ verification: 'sentinel-gsc-token' });
      expect(metaNamed('google-site-verification')?.content).toBe(
        'sentinel-gsc-token',
      );
    });
  });

  describe('branding.ogImageUrl', () => {
    function metaProp(prop: string): Record<string, string> | undefined {
      return metaList().find((m) => m.property === prop);
    }

    it('omits the og:image and twitter:image meta when ogImageUrl is absent', async () => {
      ogImageUrlRef.value = null;
      await withSeo({});
      expect(metaProp('og:image')).toBeUndefined();
      expect(metaNamed('twitter:image')).toBeUndefined();
      // The plugin ran: the unconditional Open Graph meta are there.
      expect(metaProp('og:type')?.content).toBe('website');
    });

    it('renders the configured ogImageUrl as both og:image and twitter:image', async () => {
      ogImageUrlRef.value = 'https://cdn.example.com/og.png';
      await withSeo({});
      expect(metaProp('og:image')?.content).toBe(
        'https://cdn.example.com/og.png',
      );
      expect(metaNamed('twitter:image')?.content).toBe(
        'https://cdn.example.com/og.png',
      );
    });
  });

  describe('contact.social', () => {
    function sameAs(): string[] {
      const org = capturedSchemaOrgArg[0] as Record<string, unknown>;
      return (org.sameAs as string[] | undefined) ?? [];
    }

    it('includes the configured facebook URL in the Organization sameAs list', async () => {
      await withContact({ social: { facebook: 'https://example.com/fb' } });
      expect(sameAs()).toEqual(['https://example.com/fb']);
    });

    it('includes the configured instagram URL in the Organization sameAs list', async () => {
      await withContact({ social: { instagram: 'https://example.com/ig' } });
      expect(sameAs()).toEqual(['https://example.com/ig']);
    });

    it('includes the configured twitter URL in the Organization sameAs list', async () => {
      await withContact({ social: { twitter: 'https://example.com/tw' } });
      expect(sameAs()).toEqual(['https://example.com/tw']);
    });

    it('includes the configured linkedin URL in the Organization sameAs list', async () => {
      await withContact({ social: { linkedin: 'https://example.com/li' } });
      expect(sameAs()).toEqual(['https://example.com/li']);
    });

    it('includes the configured youtube URL in the Organization sameAs list', async () => {
      await withContact({ social: { youtube: 'https://example.com/yt' } });
      expect(sameAs()).toEqual(['https://example.com/yt']);
    });

    it('omits sameAs from the Organization schema when no social URL is configured', async () => {
      await withContact({ social: null });
      const org = capturedSchemaOrgArg[0] as Record<string, unknown>;
      expect('sameAs' in org).toBe(false);
    });
  });
});
