import type { MenuItemType } from '../types/cms';
import type { TenantConfig } from '../types/tenant-config';
import { ROUTE_PATHS } from '../constants/route-paths';
import {
  SUPPORTED_LOCALE_CODES,
  isMarketSegment,
} from '../utils/locale-market';

/**
 * Geins type indicator → our route prefix mapping.
 * Geins CMS uses single-char type indicators: l (list/category), p (product), b (brand), s (search), dc (discount campaign).
 * We map them to our type-prefixed route paths.
 */
const GEINS_TYPE_MAP: Record<string, string> = {
  // Geins emits both: `l` on menu and CMS links, `c` on a category's own
  // canonicalUrl. Without `c` the indicator is dropped rather than mapped,
  // so `/se/sv/c/<alias>` returns `/<alias>` — which no longer matches the
  // `/c/<alias>` the menu side now builds, and the link loses its active state.
  c: ROUTE_PATHS.category, // /c/ → /c/
  l: ROUTE_PATHS.category, // /l/ → /c/
  p: ROUTE_PATHS.product, // /p/ → /p/
  b: ROUTE_PATHS.brand, // /b/ → /b/
  s: ROUTE_PATHS.search, // /s/ → /s/
  dc: ROUTE_PATHS.discountCampaign, // /dc/ → /dc/
};

/**
 * A two-letter market is a prefix by shape, as it always was. A `dk-eur` is one
 * only when `markets` lists it: free text such as `/om-oss/vd` has that shape.
 */
function isGeinsMarket(segment: string, markets?: readonly string[]): boolean {
  const market = segment.toLowerCase();
  return /^[a-z]{2}$/.test(market) || isMarketSegment(market, markets);
}

/**
 * Strip Geins market/locale prefix from a path and convert type indicators
 * to our type-prefixed route paths.
 *
 * Geins CMS canonical URLs include prefixes like:
 *   /se/sv/l/epoxi       → /c/epoxi       (category — 'l' maps to '/c')
 *   /se/sv/p/cat/product  → /p/cat/product  (product)
 *   /se/sv/about-us       → /about-us       (CMS page — no type indicator)
 *
 * CMS-generated page URLs may omit the market segment:
 *   /en/about-us          → /about-us       (locale-only prefix)
 *   /sv/om-oss            → /om-oss
 *
 * Pattern 1: /{market}/{locale}[/{type}]/{slug...}
 * Pattern 2: /{locale}/{slug...} (CMS-generated, no market)
 *
 * Geins' 'l' (list) type indicator is ambiguous — both categories and
 * brands come back with canonicalUrls like `/se/sv/l/{alias}`, and
 * GEINS_TYPE_MAP maps 'l' to our category route by default. A menu item
 * carries its own unambiguous `type` field alongside that same URL
 * ('brand', 'category', ...); pass it as `itemType` to override the
 * URL-based guess for that one indicator. Every other indicator is already
 * unambiguous, so `itemType` does not override those. Without this, a brand link's alias
 * gets looked up as a category (which the /c/ page assumes unconditionally
 * — see app/pages/c/[...category].vue) and returns zero products.
 *
 * `markets` is the tenant's market list; without it a free-text link shaped
 * like `/om-oss/vd/...` is read as prefixed.
 */
export function stripGeinsPrefix(
  path: string,
  itemType?: string,
  markets?: readonly string[],
): string {
  // Pattern 1: /{market}/{locale}/ prefix, the market `xx` or `xx-yyy`, the
  // locale `xx` or `xx-yy`. Then optionally a type indicator (1-2 chars) and /
  const fullMatch = path.match(
    /^\/([a-z]{2}(?:-[a-z]{3})?)\/[a-z]{2}(?:-[a-z]{2})?(?:\/(dc|[a-z])(?=\/))?(\/.*)$/i,
  );
  if (fullMatch && isGeinsMarket(fullMatch[1]!, markets)) {
    const typeIndicator = fullMatch[2];
    const remainder = fullMatch[3]!;

    if (typeIndicator) {
      const indicator = typeIndicator.toLowerCase();
      // Only 'l' is ambiguous, so only 'l' defers to the item's own type. A
      // brand-typed item whose URL already says /p/ or /dc/ is not making an
      // ambiguous claim, and rewriting those to /b/ would point the link at
      // a brand alias that does not exist.
      const routePrefix =
        itemType === 'brand' && indicator === 'l'
          ? ROUTE_PATHS.brand
          : GEINS_TYPE_MAP[indicator];
      if (routePrefix) {
        return `${routePrefix}${remainder}`;
      }
      return remainder;
    }

    return remainder;
  }

  // Pattern 2: /{locale}/{slug...} — CMS-generated URLs with locale-only prefix.
  // Only strip known locale codes to avoid false positives (e.g. /dc/ is a type, not a locale).
  const segments = path.split('/').filter(Boolean);
  if (
    segments.length >= 2 &&
    (SUPPORTED_LOCALE_CODES as readonly string[]).includes(segments[0]!)
  ) {
    return '/' + segments.slice(1).join('/');
  }

  return path;
}

/**
 * URL schemes permitted in menu links.
 * Any other scheme (javascript:, data:, vbscript:, file:, etc.) is rejected.
 */
const SAFE_LINK_SCHEMES = ['http:', 'https:', 'mailto:', 'tel:'];

/**
 * Pattern matching dangerous schemes that must never be returned verbatim,
 * used as a catch-branch guard for URLs that fail URL parsing.
 */
const DANGEROUS_SCHEME_RE = /^\s*(javascript|data|vbscript|file):/i;

/**
 * Normalize a CMS canonical URL to a relative path for our app routing.
 * CMS stores absolute URLs like `https://tenant.example.com/se/sv/l/epoxi`.
 * We strip the host and Geins market/locale/type prefixes so NuxtLink works.
 *
 * Only http:, https:, mailto:, and tel: schemes are permitted.
 * Any other scheme returns '' so the link consumers fall back to '/'.
 *
 * `itemType` (e.g. a menu item's own `type: 'brand'`) overrides the
 * URL-based prefix guess, and `markets` keeps free text whole — see
 * stripGeinsPrefix's comment for both.
 */
export function normalizeMenuUrl(
  canonicalUrl: string | undefined | null,
  currentHost?: string,
  itemType?: string,
  markets?: readonly string[],
): string {
  if (!canonicalUrl) return '';

  let path = canonicalUrl;

  // If absolute URL, extract pathname
  if (!canonicalUrl.startsWith('/')) {
    try {
      const parsed = new URL(canonicalUrl);

      // Reject any scheme outside the allowlist (e.g. javascript:, data:, vbscript:, file:)
      if (!SAFE_LINK_SCHEMES.includes(parsed.protocol)) {
        return '';
      }

      // mailto: and tel: have empty host; return verbatim without path mangling
      if (parsed.protocol === 'mailto:' || parsed.protocol === 'tel:') {
        return canonicalUrl;
      }

      if (currentHost && parsed.host !== currentHost) {
        // External http(s) URL, returned as-is
        return canonicalUrl;
      }
      path = parsed.pathname + parsed.search + parsed.hash;
    } catch {
      // If the raw string matches a dangerous scheme, reject it
      if (DANGEROUS_SCHEME_RE.test(canonicalUrl)) {
        return '';
      }
      return canonicalUrl;
    }
  }

  return stripGeinsPrefix(path, itemType, markets);
}

/**
 * Get display label for a menu item. CMS uses `label` as primary, `title` as
 * fallback; a blank label falls through to the title.
 */
export function getMenuLabel(item: Partial<MenuItemType>): string {
  return item.label?.trim() || item.title?.trim() || '';
}

type MenuSettings = NonNullable<TenantConfig['layout']>['menu'];

/** The menu bar's alignment. The catalogue is always left aligned. */
export function navBarAlignment(menu: MenuSettings | undefined) {
  if (menu?.type === 'catalogue') return null;
  return menu?.navbarAlignment;
}

/**
 * Split a label into at most two lines, at the word break that makes the longer
 * line shortest (counted in characters); a tie goes to the longer first line,
 * as wrapping would. Rendered as unbreakable halves, they keep a squeezed nav
 * item at two lines instead of one word per line.
 */
export function splitLabelInTwo(label: string): [string] | [string, string] {
  const words = label.trim().split(/\s+/);
  if (words.length < 2) return [label.trim()];
  let split = 1;
  let longest = Infinity;
  for (let i = 1; i < words.length; i++) {
    const length = Math.max(
      words.slice(0, i).join(' ').length,
      words.slice(i).join(' ').length,
    );
    if (length <= longest) {
      split = i;
      longest = length;
    }
  }
  return [words.slice(0, split).join(' '), words.slice(split).join(' ')];
}

/**
 * Filter hidden and unnamed items and sort by order. Returns a new array.
 * An item has no name in a locale nobody translated it into; dropping it here
 * drops its children too, since every menu reaches them through this.
 */
export function getVisibleItems(
  items: MenuItemType[] | undefined | null,
): MenuItemType[] {
  if (!items?.length) return [];
  return items
    .filter((item) => item.hidden !== true && getMenuLabel(item) !== '')
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

/**
 * Add type prefix to a normalized menu URL if it doesn't already have one.
 * Menu items for categories come from the API without /c/ prefix.
 * Detects categories by item.children presence or item.type.
 */
export function addCategoryPrefix(
  url: string,
  item: Partial<MenuItemType>,
): string {
  if (!url || url === '/') return url;
  // Already has a type prefix — no change
  const firstSeg = url.split('/').filter(Boolean)[0];
  const knownPrefixes = Object.values(ROUTE_PATHS).map((p) =>
    p.replace('/', ''),
  );
  if (firstSeg && knownPrefixes.includes(firstSeg)) return url;
  // Menu item of type 'brand' from CMS — checked before the children-based
  // category guess below, since a brand item is never expected to carry
  // children the way a category can.
  if (item.type === 'brand') return `${ROUTE_PATHS.brand}${url}`;
  // Menu item with children = category
  if ((item as MenuItemType).children?.length)
    return `${ROUTE_PATHS.category}${url}`;
  // Menu item of type 'category' from CMS
  if (item.type === 'category') return `${ROUTE_PATHS.category}${url}`;
  return url;
}

/**
 * Check if a URL points to an external host.
 */
export function isExternalUrl(url: string, currentHost?: string): boolean {
  if (!url || url.startsWith('/')) return false;
  try {
    const parsed = new URL(url);
    if (currentHost) return parsed.host !== currentHost;
    return true;
  } catch {
    return false;
  }
}
