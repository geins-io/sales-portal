import { test, expect } from './fixtures';
import { apiGet } from './api-call';

/** What search engines are told: the sitemap's addresses and `noindex`. */

const NOINDEX_PAGES = [
  'account',
  'portal',
  'cart',
  'checkout',
  'order-confirmation',
  'login',
  'sales-rep/choose-customer',
  'search',
  's/epoxy',
];

async function sourceAddresses(
  request: Parameters<typeof apiGet>[0],
): Promise<string[]> {
  const response = await apiGet(request, '/api/__sitemap__/urls');
  expect(response.status()).toBe(200);
  const entries = (await response.json()) as { loc: string }[];
  return entries.map((entry) => entry.loc);
}

/** One path form: the module drops the slash that ends a locale root. */
const withoutEndSlash = (path: string) => path.replace(/(.)\/$/, '$1');

const listedPaths = (sitemap: string) =>
  [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) =>
    withoutEndSlash(new URL(match[1]!).pathname),
  );

const robotsMetaOf = (html: string) =>
  /<meta name="robots" content="([^"]*)"/.exec(html)?.[1];

test.describe('Search engines', () => {
  test('the sitemap holds the addresses of its source and nothing else', async ({
    request,
  }) => {
    const source = await sourceAddresses(request);

    const response = await request.get('/sitemap.xml');
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toBe(
      'public, max-age=600, s-maxage=600',
    );

    expect(listedPaths(await response.text()).sort()).toEqual(
      source.map(withoutEndSlash).sort(),
    );
  });

  test('a sent X-Forwarded-Host does not change the sitemap', async ({
    request,
  }) => {
    const source = await sourceAddresses(request);

    const response = await request.get('/sitemap.xml', {
      headers: { 'X-Forwarded-Host': 'other.example' },
    });
    expect(response.status()).toBe(200);

    expect(listedPaths(await response.text()).sort()).toEqual(
      source.map(withoutEndSlash).sort(),
    );
  });

  test('personal, checkout and search pages are noindex, a category is not', async ({
    request,
  }) => {
    const source = await sourceAddresses(request);
    const category = source.find((path) => /^\/[^/]+\/[^/]+\/c\//.test(path));
    expect(category, 'the tenant publishes a category').toBeTruthy();
    const prefix = category!.split('/').slice(0, 3).join('/');

    const categoryPage = await request.get(category!, { maxRedirects: 0 });
    expect(categoryPage.status()).toBe(200);
    const categoryRobots = categoryPage.headers()['x-robots-tag'];
    expect(categoryRobots, 'the header is sent').toBeTruthy();
    expect(categoryRobots).not.toContain('noindex');
    expect(robotsMetaOf(await categoryPage.text())).not.toContain('noindex');

    for (const page of NOINDEX_PAGES) {
      const response = await request.get(`${prefix}/${page}`, {
        maxRedirects: 0,
      });
      const header = response.headers()['x-robots-tag'];
      expect(header, page).toContain('noindex');
      // Signed out, the personal pages redirect and have no meta tag.
      if (response.status() !== 200) continue;
      expect(robotsMetaOf(await response.text()), page).toContain(header);
    }
  });
});
