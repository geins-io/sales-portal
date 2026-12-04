import { describe, it, expect } from 'vitest';
import {
  normalizeMenuUrl,
  stripGeinsPrefix,
  addCategoryPrefix,
  getMenuLabel,
  getVisibleItems,
  isExternalUrl,
  splitLabelInTwo,
  navBarAlignment,
} from '../../shared/utils/menu';
import type { MenuItemType } from '../../shared/types/cms';

describe('stripGeinsPrefix', () => {
  it('maps Geins /l/ type indicator to /c/ (category)', () => {
    expect(stripGeinsPrefix('/se/sv/l/epoxi')).toBe('/c/epoxi');
  });

  // Regression: Geins' /l/ ("list") indicator is ambiguous — a brand's
  // canonicalUrl uses it too (e.g. /se/sv/l/sensar-marine), not just
  // categories. Confirmed against real store header menu data: the
  // "Sensar Marine" item had canonicalUrl /se/sv/l/sensar-marine AND
  // type: 'brand' on the same object. Without the itemType override, that
  // link resolved to /c/sensar-marine, which app/pages/c/[...category].vue
  // looks up as a category unconditionally — "sensar-marine" isn't a
  // category, so the page rendered with zero products.
  it('maps Geins /l/ type indicator to /b/ (brand) when itemType is brand', () => {
    expect(stripGeinsPrefix('/se/sv/l/sensar-marine', 'brand')).toBe(
      '/b/sensar-marine',
    );
  });

  it('still maps /l/ to /c/ when itemType is category (unchanged)', () => {
    expect(stripGeinsPrefix('/se/sv/l/epoxi', 'category')).toBe('/c/epoxi');
  });

  it('strips market/locale prefix from CMS page URL (no type indicator)', () => {
    expect(stripGeinsPrefix('/se/sv/about-us')).toBe('/about-us');
  });

  it('maps Geins /p/ type indicator to /p/ (product)', () => {
    expect(stripGeinsPrefix('/se/sv/p/epoxi/my-product')).toBe(
      '/p/epoxi/my-product',
    );
  });

  it('handles locale with region code', () => {
    expect(stripGeinsPrefix('/se/sv-se/l/epoxi')).toBe('/c/epoxi');
  });

  it('returns path as-is when no prefix matches', () => {
    expect(stripGeinsPrefix('/about-us')).toBe('/about-us');
    expect(stripGeinsPrefix('/epoxi')).toBe('/epoxi');
  });

  it('does NOT strip first letter of multi-char path segments', () => {
    // Regression: /se/en/materials was returning /aterials because 'm'
    // matched the single-char type indicator pattern (meant for /l/, /p/, /b/)
    expect(stripGeinsPrefix('/se/en/materials')).toBe('/materials');
    expect(stripGeinsPrefix('/se/en/equipment/compressors-1')).toBe(
      '/equipment/compressors-1',
    );
    expect(stripGeinsPrefix('/se/sv/kompressorer')).toBe('/kompressorer');
    expect(stripGeinsPrefix('/se/en/contact')).toBe('/contact');
  });

  it('preserves nested paths after stripping prefix', () => {
    expect(stripGeinsPrefix('/se/en/materials/branch-pipes')).toBe(
      '/materials/branch-pipes',
    );
    expect(stripGeinsPrefix('/se/en/safety-misc/protective-equipment')).toBe(
      '/safety-misc/protective-equipment',
    );
  });

  it('maps single-char type indicators to route prefixes', () => {
    expect(stripGeinsPrefix('/se/sv/l/epoxi')).toBe('/c/epoxi');
    expect(stripGeinsPrefix('/se/sv/p/cat/product')).toBe('/p/cat/product');
    expect(stripGeinsPrefix('/se/sv/b/our-company')).toBe('/b/our-company');
  });

  it('maps /dc/ type indicator to /dc/ (discount campaign)', () => {
    expect(stripGeinsPrefix('/se/sv/dc/summer-sale')).toBe('/dc/summer-sale');
  });

  // CMS-generated locale-only URLs (no market segment)
  it('strips locale-only prefix for known locales', () => {
    expect(stripGeinsPrefix('/en/about-us')).toBe('/about-us');
    expect(stripGeinsPrefix('/sv/om-oss')).toBe('/om-oss');
    expect(stripGeinsPrefix('/en/contact')).toBe('/contact');
    expect(stripGeinsPrefix('/sv/vilkor')).toBe('/vilkor');
  });

  it('handles locale-only prefix with nested paths', () => {
    expect(stripGeinsPrefix('/en/materials/branch-pipes')).toBe(
      '/materials/branch-pipes',
    );
    expect(stripGeinsPrefix('/sv/info/kontakt')).toBe('/info/kontakt');
  });

  it('does NOT strip unknown 2-letter prefixes (e.g. /dc/)', () => {
    expect(stripGeinsPrefix('/dc/summer-sale')).toBe('/dc/summer-sale');
    expect(stripGeinsPrefix('/ab/some-page')).toBe('/ab/some-page');
  });

  it('does NOT strip single-segment paths', () => {
    expect(stripGeinsPrefix('/en')).toBe('/en');
    expect(stripGeinsPrefix('/sv')).toBe('/sv');
  });
});

describe('normalizeMenuUrl', () => {
  it('returns route-prefixed path for category URL', () => {
    expect(normalizeMenuUrl('/se/sv/l/epoxi')).toBe('/c/epoxi');
  });

  it('threads itemType through to override the ambiguous /l/ indicator for a brand', () => {
    expect(normalizeMenuUrl('/se/sv/l/sensar-marine', undefined, 'brand')).toBe(
      '/b/sensar-marine',
    );
  });

  it('returns simple relative path as-is', () => {
    expect(normalizeMenuUrl('/about-us')).toBe('/about-us');
  });

  it('strips hostname and maps Geins prefix from absolute URL', () => {
    expect(
      normalizeMenuUrl(
        'https://monitor.example.com/se/sv/l/epoxi',
        'monitor.example.com',
      ),
    ).toBe('/c/epoxi');
  });

  it('keeps full URL when hostname does not match', () => {
    expect(normalizeMenuUrl('https://other.com/page', 'mystore.com')).toBe(
      'https://other.com/page',
    );
  });

  it('returns empty string for undefined/empty input', () => {
    expect(normalizeMenuUrl(undefined)).toBe('');
    expect(normalizeMenuUrl('')).toBe('');
  });

  it('handles URL with port', () => {
    expect(
      normalizeMenuUrl('https://localhost:3000/about', 'localhost:3000'),
    ).toBe('/about');
  });
});

describe('getMenuLabel', () => {
  it('prefers label over title', () => {
    expect(getMenuLabel({ label: 'Label', title: 'Title' })).toBe('Label');
  });

  it('falls back to title', () => {
    expect(getMenuLabel({ title: 'Title' })).toBe('Title');
  });

  it('returns empty string when neither exists', () => {
    expect(getMenuLabel({})).toBe('');
  });

  it('falls back to title past a blank label', () => {
    expect(getMenuLabel({ label: ' ', title: 'Title' })).toBe('Title');
  });

  it('returns empty string when label and title are blank', () => {
    expect(getMenuLabel({ label: ' ', title: '\t' })).toBe('');
  });
});

describe('getVisibleItems', () => {
  it('filters out hidden items', () => {
    const items: MenuItemType[] = [
      { id: '1', label: 'Visible', hidden: false },
      { id: '2', label: 'Hidden', hidden: true },
      { id: '3', label: 'Also visible' },
    ];
    const result = getVisibleItems(items);
    expect(result).toHaveLength(2);
    expect(result.map((i) => i.id)).toEqual(['1', '3']);
  });

  it('sorts by order', () => {
    const items: MenuItemType[] = [
      { id: '1', label: 'Third', order: 3 },
      { id: '2', label: 'First', order: 1 },
      { id: '3', label: 'Second', order: 2 },
    ];
    const result = getVisibleItems(items);
    expect(result.map((i) => i.id)).toEqual(['2', '3', '1']);
  });

  it('returns empty array for undefined input', () => {
    expect(getVisibleItems(undefined)).toEqual([]);
  });

  it('drops an item with neither label nor title', () => {
    const items: MenuItemType[] = [
      { id: '1', label: '', title: '' },
      { id: '2' },
      { id: '3', label: 'Named' },
    ];
    expect(getVisibleItems(items).map((i) => i.id)).toEqual(['3']);
  });

  it('drops an item whose name is only whitespace', () => {
    const items: MenuItemType[] = [
      { id: '1', label: ' ', title: '' },
      { id: '2', label: '', title: '\t ' },
      { id: '3', label: 'Named' },
    ];
    expect(getVisibleItems(items).map((i) => i.id)).toEqual(['3']);
  });

  it('keeps an item with an empty label but a title', () => {
    const items: MenuItemType[] = [{ id: '1', label: '', title: 'Titled' }];
    expect(getVisibleItems(items).map((i) => i.id)).toEqual(['1']);
  });
});

describe('normalizeMenuUrl scheme safety', () => {
  const currentHost = 'test.example.com';

  it('returns empty string for javascript: scheme', () => {
    expect(
      normalizeMenuUrl('javascript:alert(document.cookie)', currentHost),
    ).toBe('');
  });

  it('returns empty string for mixed-case JavaScript: scheme', () => {
    expect(normalizeMenuUrl('JavaScript:alert(1)', currentHost)).toBe('');
  });

  it('returns empty string for data: scheme', () => {
    expect(
      normalizeMenuUrl('data:text/html,<script>alert(1)</script>', currentHost),
    ).toBe('');
  });

  it('returns empty string for vbscript: scheme', () => {
    expect(normalizeMenuUrl('vbscript:msgbox(1)', currentHost)).toBe('');
  });

  it('returns empty string for file: scheme', () => {
    expect(normalizeMenuUrl('file:///etc/passwd', currentHost)).toBe('');
  });

  it('returns external https URL verbatim when host differs', () => {
    expect(
      normalizeMenuUrl('https://external.example.com/page', currentHost),
    ).toBe('https://external.example.com/page');
  });

  it('returns mailto: URL verbatim', () => {
    expect(normalizeMenuUrl('mailto:hello@shop.com', currentHost)).toBe(
      'mailto:hello@shop.com',
    );
  });

  it('returns tel: URL verbatim', () => {
    expect(normalizeMenuUrl('tel:+46812345', currentHost)).toBe(
      'tel:+46812345',
    );
  });

  it('strips same-host https URL to internal path (existing behavior unchanged)', () => {
    expect(
      normalizeMenuUrl('https://test.example.com/se/sv/l/epoxi', currentHost),
    ).toBe('/c/epoxi');
  });

  it('strips Geins prefix from internal path (existing behavior unchanged)', () => {
    expect(normalizeMenuUrl('/se/sv/about-us', currentHost)).toBe('/about-us');
  });
});

describe('isExternalUrl', () => {
  it('returns false for relative paths', () => {
    expect(isExternalUrl('/about')).toBe(false);
  });

  it('returns false for matching hostname', () => {
    expect(isExternalUrl('https://mystore.com/page', 'mystore.com')).toBe(
      false,
    );
  });

  it('returns true for different hostname', () => {
    expect(isExternalUrl('https://other.com/page', 'mystore.com')).toBe(true);
  });

  it('returns true for absolute URL without currentHost', () => {
    expect(isExternalUrl('https://example.com/page')).toBe(true);
  });
});

describe('addCategoryPrefix', () => {
  it('adds /b/ for a prefix-less brand item (symmetric with the category/children cases below)', () => {
    const item: Partial<MenuItemType> = { type: 'brand' };
    expect(addCategoryPrefix('/sensar-marine', item)).toBe('/b/sensar-marine');
  });

  it('adds /c/ for an item with children (existing category-detection behavior, unchanged)', () => {
    const item: Partial<MenuItemType> = {
      children: [{ id: '1' } as MenuItemType],
    };
    expect(addCategoryPrefix('/epoxi', item)).toBe('/c/epoxi');
  });

  it('adds /c/ for an item explicitly typed category (existing behavior, unchanged)', () => {
    const item: Partial<MenuItemType> = { type: 'category' };
    expect(addCategoryPrefix('/epoxi', item)).toBe('/c/epoxi');
  });

  it('leaves a URL that already has a known prefix untouched', () => {
    const item: Partial<MenuItemType> = { type: 'brand' };
    expect(addCategoryPrefix('/b/sensar-marine', item)).toBe(
      '/b/sensar-marine',
    );
  });
});

describe('stripGeinsPrefix brand override scope', () => {
  it("routes a brand item's ambiguous list URL to the brand page", () => {
    expect(stripGeinsPrefix('/se/sv/l/volvo-penta', 'brand')).toBe(
      '/b/volvo-penta',
    );
  });

  it('leaves an unambiguous indicator alone even for a brand item', () => {
    // The URL already says which page it wants; only 'l' is the guess.
    expect(stripGeinsPrefix('/se/sv/p/cat/impeller', 'brand')).toBe(
      '/p/cat/impeller',
    );
    expect(stripGeinsPrefix('/se/sv/dc/spring-sale', 'brand')).toBe(
      '/dc/spring-sale',
    );
  });
});

describe('stripGeinsPrefix category indicator', () => {
  it("maps a category's own `c` indicator rather than dropping it", () => {
    // Geins emits `l` on menu links and `c` on a category canonicalUrl. With
    // no `c` entry the indicator was dropped, so this returned `/batterier`
    // while the menu side built `/c/batterier` — and the two never matched.
    expect(stripGeinsPrefix('/se/sv/c/batterier')).toBe('/c/batterier');
  });

  it('still maps the ambiguous `l` to the category route', () => {
    expect(stripGeinsPrefix('/se/sv/l/epoxi')).toBe('/c/epoxi');
  });

  it('leaves a brand-typed `c` url on the category route', () => {
    // Only `l` is ambiguous; a url that already says `c` is not guessing.
    expect(stripGeinsPrefix('/se/sv/c/batterier', 'brand')).toBe(
      '/c/batterier',
    );
  });
});

describe('splitLabelInTwo', () => {
  it('keeps a single word whole', () => {
    expect(splitLabelInTwo('Valsverk')).toEqual(['Valsverk']);
    expect(splitLabelInTwo('')).toEqual(['']);
    expect(splitLabelInTwo(' Valsverk ')).toEqual(['Valsverk']);
  });

  it('puts two words on a line each', () => {
    expect(splitLabelInTwo('Sonora Industri')).toEqual(['Sonora', 'Industri']);
  });

  it('splits where the longer line is shortest', () => {
    expect(splitLabelInTwo('Rör och kopplingar')).toEqual([
      'Rör och',
      'kopplingar',
    ]);
    expect(splitLabelInTwo('Relining Connection 12')).toEqual([
      'Relining',
      'Connection 12',
    ]);
    expect(splitLabelInTwo('aa bb cc dd')).toEqual(['aa bb', 'cc dd']);
  });

  it('counts the spaces inside a line', () => {
    // Without them "aaaa b" would weigh 5 and tie with "aaaa" / "b c d".
    expect(splitLabelInTwo('aaaa b c d')).toEqual(['aaaa', 'b c d']);
  });

  it('gives a tie to the longer first line, as wrapping would', () => {
    expect(splitLabelInTwo('aaa b ccc')).toEqual(['aaa b', 'ccc']);
  });

  it('ignores stray whitespace', () => {
    expect(splitLabelInTwo('  Rör   och kopplingar ')).toEqual([
      'Rör och',
      'kopplingar',
    ]);
  });
});

describe('navBarAlignment', () => {
  it('is the saved alignment for the mega menu', () => {
    expect(navBarAlignment({ navbarAlignment: 'center' })).toBe('center');
    expect(navBarAlignment({ type: 'megaMenu', navbarAlignment: 'left' })).toBe(
      'left',
    );
  });

  it('is none for the catalogue, which is always left aligned', () => {
    expect(
      navBarAlignment({ type: 'catalogue', navbarAlignment: 'center' }),
    ).toBeNull();
  });

  it('is unset without a saved alignment or menu settings', () => {
    expect(navBarAlignment({})).toBeUndefined();
    expect(navBarAlignment(null)).toBeUndefined();
    expect(navBarAlignment(undefined)).toBeUndefined();
  });
});

describe('stripGeinsPrefix with a country-currency market', () => {
  it.each(['/dk-eur/sv/l/kabel', '/dk/sv/l/kabel'])(
    'strips the prefix of %s',
    (url) => {
      expect(stripGeinsPrefix(url)).toBe('/c/kabel');
    },
  );

  it('strips a prefix only at the start of the path', () => {
    expect(stripGeinsPrefix('/foo/se/sv/l/kabel')).toBe('/foo/se/sv/l/kabel');
  });
  describe('with the tenant market list', () => {
    const markets = ['se', 'dk', 'dk-eur'];

    it('keeps a free-text link shaped like a prefix whole', () => {
      expect(stripGeinsPrefix('/om-oss/vd/karriar', undefined, markets)).toBe(
        '/om-oss/vd/karriar',
      );
    });

    it('strips a listed country-currency market', () => {
      expect(stripGeinsPrefix('/dk-eur/sv/l/kabel', undefined, markets)).toBe(
        '/c/kabel',
      );
    });

    it('strips an unlisted two-letter market, as before', () => {
      expect(stripGeinsPrefix('/no/sv/l/kabel', undefined, markets)).toBe(
        '/c/kabel',
      );
    });

    it('routes an untyped category canonical as a category', () => {
      const item = { type: 'category' } as Partial<MenuItemType>;
      const url = normalizeMenuUrl(
        '/se/sv/material/grenror',
        'shop.example.com',
        item.type,
        markets,
      );
      expect(addCategoryPrefix(url, item)).toBe('/c/material/grenror');
    });

    it('reaches it through normalizeMenuUrl', () => {
      expect(
        normalizeMenuUrl(
          'https://shop.example.com/om-oss/vd/karriar',
          'shop.example.com',
          undefined,
          markets,
        ),
      ).toBe('/om-oss/vd/karriar');
    });
  });
});
