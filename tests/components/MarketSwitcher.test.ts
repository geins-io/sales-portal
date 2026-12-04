import { describe, it, expect, vi, beforeEach } from 'vitest';
import { computed, ref } from 'vue';
import { mountComponent } from '../utils/component';
import MarketSwitcher from '../../app/components/shared/MarketSwitcher.vue';

const mockMarkets = ref<string[]>(['se', 'de']);
vi.mock('../../app/composables/useTenant', () => ({
  useTenant: () => ({ availableMarkets: computed(() => mockMarkets.value) }),
}));

const mockCurrentMarket = ref('se');
const mockCurrentMarketId = ref<string | null>(null);
const mockSwitchMarket = vi.fn();
vi.mock('../../app/composables/useLocaleMarket', () => ({
  useLocaleMarket: () => ({
    currentMarket: mockCurrentMarket,
    currentMarketId: mockCurrentMarketId,
    switchMarket: mockSwitchMarket,
  }),
}));

const mockLocale = ref('en');
vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: mockLocale }),
}));

const mockBuyerMarkets = ref<string[] | null>(null);
vi.mock('../../app/stores/auth', () => ({
  useAuthStore: () => ({
    get buyerMarkets() {
      return mockBuyerMarkets.value;
    },
  }),
}));

interface Row {
  id: string;
  alias: string;
  country: string | null;
  currency: string | null;
}
function row(id: string): Row {
  const [country = '', currency = ''] = id.split('|');
  return { id, alias: country.toLowerCase(), country, currency };
}

// null = the route failed (useFetch leaves data null on an error).
const mockRows = ref<Row[] | null>(null);
const mockUseFetch = vi.fn(() => ({
  data: mockRows,
  error: ref(null),
}));
vi.mock('#app/composables/fetch', () => ({
  useFetch: (...args: unknown[]) => mockUseFetch(...(args as [])),
}));
vi.stubGlobal('useFetch', mockUseFetch);

const slot = { template: '<div><slot /></div>' };
const stubs = {
  DropdownMenu: slot,
  DropdownMenuTrigger: slot,
  DropdownMenuContent: slot,
  DropdownMenuLabel: slot,
  DropdownMenuSeparator: slot,
  DropdownMenuItem: {
    template:
      '<div data-testid="market-option" @click="$emit(\'click\')"><slot /></div>',
    emits: ['click'],
  },
  Button: { template: '<button><slot /></button>' },
};

function mountText() {
  return mountComponent(MarketSwitcher, {
    props: { variant: 'text' },
    global: { stubs },
  });
}

function optionTexts(wrapper: ReturnType<typeof mountText>): string[] {
  return wrapper.findAll('[data-testid="market-option"]').map((o) => o.text());
}

// A channel whose three Danish markets share `dk`, in channel order.
const SHARED_ALIAS_MARKETS = [
  'SE|SEK',
  'DK|SEK',
  'NO|SEK',
  'FI|SEK',
  'FI|EUR',
  'DE|EUR',
  'NO|EUR',
  'DK|EUR',
  'AU|EUR',
  'DK|DKK',
  'NO|NOK',
];

describe('MarketSwitcher render', () => {
  beforeEach(() => {
    mockMarkets.value = ['se', 'de'];
    mockRows.value = [row('SE|SEK'), row('DE|EUR')];
    mockCurrentMarket.value = 'se';
    mockCurrentMarketId.value = null;
    mockBuyerMarkets.value = null;
    mockLocale.value = 'en';
    mockSwitchMarket.mockReset();
  });

  it('reads the markets from /api/markets', () => {
    mountText();

    // Nuxt's key transform appends a generated key argument; check the first two.
    const [url, opts] = mockUseFetch.mock.calls[0] as unknown[];
    expect(url).toBe('/api/markets');
    expect(opts).toMatchObject({ dedupe: 'defer' });
  });

  it('shows the current market code with its currency on the trigger', () => {
    expect(mountText().find('button').text()).toBe('SE (SEK)');
  });

  it('shows each market as country name with its currency', () => {
    expect(optionTexts(mountText())).toEqual(['Germany (EUR)', 'Sweden (SEK)']);
  });

  it('shows one row per market, each with its own currency', () => {
    mockMarkets.value = [
      ...new Set(SHARED_ALIAS_MARKETS.map((id) => id.slice(0, 2))),
    ].map((c) => c.toLowerCase());
    mockRows.value = SHARED_ALIAS_MARKETS.map(row);
    const options = optionTexts(mountText());

    expect(options).toHaveLength(11);
    expect(new Set(options).size).toBe(11);
    expect(options.filter((o) => o.startsWith('Denmark'))).toEqual([
      'Denmark (DKK)',
      'Denmark (EUR)',
      'Denmark (SEK)',
    ]);
  });

  // Display order only: the server keeps channel order for its defaults.
  it('lists the markets by country name, then currency', () => {
    mockRows.value = SHARED_ALIAS_MARKETS.map(row);

    expect(optionTexts(mountText())).toEqual([
      'Australia (EUR)',
      'Denmark (DKK)',
      'Denmark (EUR)',
      'Denmark (SEK)',
      'Finland (EUR)',
      'Finland (SEK)',
      'Germany (EUR)',
      'Norway (EUR)',
      'Norway (NOK)',
      'Norway (SEK)',
      'Sweden (SEK)',
    ]);
  });

  it('sorts by the page language, so Swedish puts Å and Ö last', () => {
    mockLocale.value = 'sv';
    mockRows.value = ['AT|EUR', 'AX|EUR', 'SE|SEK', 'DK|DKK'].map(row);

    expect(optionTexts(mountText())).toEqual([
      'Danmark (DKK)',
      'Sverige (SEK)',
      'Åland (EUR)',
      'Österrike (EUR)',
    ]);
  });

  it('gives the inline buttons the same order', () => {
    mockRows.value = [row('SE|SEK'), row('DK|EUR'), row('DK|DKK')];
    const wrapper = mountComponent(MarketSwitcher, {
      props: { variant: 'inline' },
      global: { stubs },
    });

    expect(wrapper.findAll('button').map((b) => b.text())).toEqual([
      'DK (DKK)',
      'DK (EUR)',
      'SE (SEK)',
    ]);
  });

  // The Merchant API gives a country's other markets `country-currency`
  // aliases, which are no region code.
  it('names a country-currency market by its country', () => {
    mockLocale.value = 'sv';
    mockRows.value = [
      row('DK|DKK'),
      { id: 'DK|EUR', alias: 'dk-eur', country: 'DK', currency: 'EUR' },
    ];
    mockCurrentMarket.value = 'dk-eur';
    mockCurrentMarketId.value = 'DK|EUR';
    const wrapper = mountText();

    expect(optionTexts(wrapper)).toEqual(['Danmark (DKK)', 'Danmark (EUR)']);
    expect(wrapper.find('button').text()).toBe('DK (EUR)');
  });

  it('names a market that shares dk by its country', () => {
    mockLocale.value = 'sv';
    mockRows.value = [row('DK|DKK'), row('DK|EUR')];

    expect(optionTexts(mountText())).toEqual([
      'Danmark (DKK)',
      'Danmark (EUR)',
    ]);
  });

  it('shows the code of a market with no country', () => {
    mockRows.value = [
      row('SE|SEK'),
      { id: 'ROW|EUR', alias: 'row', country: null, currency: 'EUR' },
    ];

    expect(optionTexts(mountText())).toEqual(['ROW', 'Sweden (SEK)']);
  });

  it('marks the current market by id, not by alias', () => {
    mockRows.value = SHARED_ALIAS_MARKETS.map(row);
    mockCurrentMarket.value = 'dk';
    mockCurrentMarketId.value = 'DK|DKK';
    const wrapper = mountText();

    expect(wrapper.find('button').text()).toBe('DK (DKK)');
    const bold = wrapper
      .findAll('[data-testid="market-option"]')
      .filter((o) => o.classes().includes('font-semibold'))
      .map((o) => o.text());
    expect(bold).toEqual(['Denmark (DKK)']);
  });

  it('switches to the alias and id of the chosen row', async () => {
    mockRows.value = SHARED_ALIAS_MARKETS.map(row);
    const wrapper = mountText();

    const dkk = wrapper
      .findAll('[data-testid="market-option"]')
      .find((o) => o.text() === 'Denmark (DKK)')!;
    await dkk.trigger('click');

    expect(mockSwitchMarket).toHaveBeenCalledWith('dk', 'DK|DKK');
  });

  it('shows a signed-in buyer only their markets', () => {
    mockRows.value = SHARED_ALIAS_MARKETS.map(row);
    mockBuyerMarkets.value = ['DK|DKK', 'DK|EUR'];

    expect(optionTexts(mountText())).toEqual([
      'Denmark (DKK)',
      'Denmark (EUR)',
    ]);
  });

  it('shows no switcher to a buyer with one market', () => {
    mockRows.value = SHARED_ALIAS_MARKETS.map(row);
    mockBuyerMarkets.value = ['DK|DKK'];

    expect(mountText().find('button').exists()).toBe(false);
  });

  it('shows every market to a buyer whose list is unknown', () => {
    mockBuyerMarkets.value = null;

    expect(optionTexts(mountText())).toHaveLength(2);
  });

  it('shows the store aliases, without currency, when the route failed', () => {
    mockRows.value = null;
    const wrapper = mountText();

    expect(wrapper.find('button').text()).toBe('SE');
    expect(optionTexts(wrapper)).toEqual(['Germany (DE)', 'Sweden (SE)']);
  });

  it('switches by alias alone when the route failed', async () => {
    mockRows.value = null;
    const wrapper = mountText();

    await wrapper.findAll('[data-testid="market-option"]')[0]!.trigger('click');

    expect(mockSwitchMarket).toHaveBeenCalledWith('de', undefined);
  });

  it('shows the code for a market without a currency', () => {
    mockRows.value = [row('SE|SEK'), { ...row('DE|EUR'), currency: null }];

    expect(optionTexts(mountText())).toEqual(['Germany (DE)', 'Sweden (SEK)']);
  });

  it('shows the bare code when the region cannot be named', () => {
    mockRows.value = [row('SE|SEK'), { ...row('X1|EUR'), alias: 'x1' }];

    expect(optionTexts(mountText())).toEqual(['Sweden (SEK)', 'X1']);
  });

  it('renders nothing with a single market', () => {
    mockMarkets.value = ['se'];
    mockRows.value = [row('SE|SEK')];

    expect(mountText().find('button').exists()).toBe(false);
  });
});

// Same approach as LocaleSwitcher tests — test the component's core logic
// (showSwitcher computed and market display) rather than mounting the SFC.

describe('MarketSwitcher logic', () => {
  describe('showSwitcher', () => {
    function showSwitcher(markets: string[]): boolean {
      return markets.length > 1;
    }

    it('should be false when no markets available', () => {
      expect(showSwitcher([])).toBe(false);
    });

    it('should be false when only one market available', () => {
      expect(showSwitcher(['se'])).toBe(false);
    });

    it('should be true when multiple markets available', () => {
      expect(showSwitcher(['se', 'no'])).toBe(true);
    });

    it('should be true when three markets available', () => {
      expect(showSwitcher(['se', 'no', 'dk'])).toBe(true);
    });
  });

  describe('currentMarket', () => {
    // Mirrors: computed(() => marketCookie.value || market.value)
    function currentMarket(
      cookieValue: string | undefined,
      tenantDefault: string,
    ): string {
      return cookieValue || tenantDefault;
    }

    it('should use cookie value when set', () => {
      expect(currentMarket('no', 'se')).toBe('no');
    });

    it('should fall back to tenant default when no cookie', () => {
      expect(currentMarket(undefined, 'se')).toBe('se');
    });

    it('should fall back to tenant default when cookie is empty', () => {
      expect(currentMarket('', 'se')).toBe('se');
    });
  });

  describe('market display', () => {
    // Mirrors: {{ m.toUpperCase() }}
    it('should uppercase market codes for display', () => {
      expect('se'.toUpperCase()).toBe('SE');
      expect('no'.toUpperCase()).toBe('NO');
      expect('dk'.toUpperCase()).toBe('DK');
    });

    // Mirrors marketShortLabel: the text variant trigger.
    function triggerLabel(
      current: string,
      currencies: Record<string, string> | null,
    ): string {
      const upper = current.toUpperCase();
      const currency = currencies?.[current.toLowerCase()];
      return currency ? `${upper} (${currency})` : upper;
    }

    it('should show the current market code with its currency on the text variant trigger', () => {
      expect(triggerLabel('se', { se: 'SEK' })).toBe('SE (SEK)');
    });

    it('should show the bare current market code when its currency is missing', () => {
      expect(triggerLabel('se', { de: 'EUR' })).toBe('SE');
      expect(triggerLabel('se', null)).toBe('SE');
    });
  });

  describe('marketLabel (full country names in the option list)', () => {
    // Mirrors the component helper: show the localized country name with the
    // code in the dropdown options, e.g. "Sweden (SE)", while falling back to
    // the bare uppercase code when the region can't be resolved.
    function marketLabel(
      code: string,
      regionNames: Intl.DisplayNames | null,
    ): string {
      const upper = code.toUpperCase();
      try {
        const name = regionNames?.of(upper);
        if (name && name !== upper) return `${name} (${upper})`;
      } catch {
        // Malformed region code: fall through to the bare code below.
      }
      return upper;
    }

    const en = new Intl.DisplayNames(['en'], { type: 'region' });
    const sv = new Intl.DisplayNames(['sv'], { type: 'region' });

    it('renders the localized country name with the code in English', () => {
      expect(marketLabel('se', en)).toBe('Sweden (SE)');
      expect(marketLabel('no', en)).toBe('Norway (NO)');
    });

    it('localizes the country name to the active locale', () => {
      expect(marketLabel('se', sv)).toBe('Sverige (SE)');
    });

    it('uppercases the 2-letter code regardless of input case', () => {
      expect(marketLabel('dk', en)).toBe('Denmark (DK)');
    });

    it('falls back to the bare code when region names are unavailable', () => {
      expect(marketLabel('se', null)).toBe('SE');
    });

    it('falls back to the bare code for a malformed region code', () => {
      // A single-letter code is malformed; Intl.DisplayNames.of throws.
      expect(marketLabel('s', en)).toBe('S');
    });
  });

  describe('variant prop', () => {
    const validVariants = ['icon', 'text', 'inline'] as const;

    it('should have icon as a valid variant', () => {
      expect(validVariants).toContain('icon');
    });

    it('should have text as a valid variant', () => {
      expect(validVariants).toContain('text');
    });

    it('should have inline as a valid variant', () => {
      expect(validVariants).toContain('inline');
    });
  });
});
