import { test as base } from '@playwright/test';
import { apiRoute } from './api-call';

export * from '@playwright/test';

const VIDEO_PLAYER_HOSTS = [
  'youtube.com',
  'youtube-nocookie.com',
  'ytimg.com',
  'player.vimeo.com',
  'vimeocdn.com',
];

/** The CMS video widget's embed and the player assets it pulls in. */
export function isVideoPlayerUrl(url: string): boolean {
  const { hostname } = new URL(url, 'http://localhost');
  return VIDEO_PLAYER_HOSTS.some(
    (host) => hostname === host || hostname.endsWith(`.${host}`),
  );
}

/**
 * The suite's `test`: Playwright's, plus automatic fixtures. Specs import
 * `test` from here so the fixtures run for every test in every project.
 */
export const test = base.extend<{
  videoPlayerAbort: undefined;
  libraryImageAccept: undefined;
  placesRealOrder: boolean;
  orderPlacementGuard: undefined;
  httpCache: boolean;
  expectsIdentityChange: boolean;
  identityChangeTripwire: undefined;
}>({
  /**
   * While any route is active, Playwright turns the browser's HTTP cache off.
   * A test that needs it (a page restored on Back) sets
   * `test.use({ httpCache: true })`: the fixtures below route nothing, and an
   * order placement fails the test instead of being aborted.
   */
  httpCache: [false, { option: true }],
  /**
   * A test where another tab changes who is signed in says so with
   * `test.use({ expectsIdentityChange: true })`. In every other test, a write
   * refused as sent from another identity's page fails the test: the guard
   * never refuses a buyer's own writes.
   */
  expectsIdentityChange: [false, { option: true }],
  identityChangeTripwire: [
    async ({ context, expectsIdentityChange }, use) => {
      const refusals: Promise<string | null>[] = [];
      context.on('response', (response) => {
        if (response.status() !== 409) return;
        if (!new URL(response.url()).pathname.startsWith('/api/')) return;
        refusals.push(
          response
            .json()
            .then((body) =>
              body?.data?.code === 'IDENTITY_CHANGED'
                ? `${response.request().method()} ${response.url()}`
                : null,
            )
            .catch(() => null),
        );
      });
      await use(undefined);
      if (expectsIdentityChange) return;
      const refused = (await Promise.all(refusals)).filter(Boolean);
      if (refused.length > 0) {
        throw new Error(
          `refused as another identity's page: ${refused.join(', ')}`,
        );
      }
    },
    { auto: true },
  ],
  /**
   * A test that places a real order says so with
   * `test.use({ placesRealOrder: true })`. Every other test has its order
   * placement aborted, so an intercept that misses cannot place one.
   */
  placesRealOrder: [false, { option: true }],
  orderPlacementGuard: [
    async ({ context, placesRealOrder, httpCache }, use) => {
      if (httpCache) {
        const placed: string[] = [];
        context.on('request', (request) => {
          if (
            request.method() === 'POST' &&
            new URL(request.url()).pathname === '/api/checkout/create-order'
          ) {
            placed.push(request.url());
          }
        });
        await use(undefined);
        if (!placesRealOrder && placed.length > 0) {
          throw new Error(`an order was placed: ${placed.join(', ')}`);
        }
        return;
      }
      if (!placesRealOrder) {
        // A page's own route answers before this one, so a test that answers
        // create-order itself still gets its answer.
        await context.route(apiRoute('/api/checkout/create-order'), (route) =>
          route.request().method() === 'POST'
            ? route.abort('blockedbyclient')
            : route.fallback(),
        );
      }
      await use(undefined);
    },
    { auto: true },
  ],
  // A video frame holds `load` until the provider answers, so an outage there
  // times out `goto` on a page that has already rendered.
  videoPlayerAbort: [
    async ({ context, httpCache }, use) => {
      if (httpCache) return use(undefined);
      await context.route(
        (url) => isVideoPlayerUrl(url.href),
        (route) => route.abort('blockedbyclient'),
      );
      await use(undefined);
    },
    { auto: true },
  ],
  libraryImageAccept: [
    async ({ context, browserName, httpCache }, use) => {
      if (browserName === 'webkit' && !httpCache) {
        // Linux WebKit stalls for seconds decoding JPEG XL, which no Safari
        // does; ask the CDN for what Safari without it gets.
        await context.route(
          (url) =>
            url.hostname === 'cdn.litium.media' &&
            url.searchParams.get('format') === 'auto',
          (route) => {
            const headers = route.request().headers();
            const accept = (headers['accept'] ?? '')
              .split(',')
              .filter((type) => type.trim() !== 'image/jxl')
              .join(',');
            return route.continue({ headers: { ...headers, accept } });
          },
        );
      }
      await use(undefined);
    },
    { auto: true },
  ],
});
