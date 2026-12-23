import {
  firstForwardedEntry,
  isRunningInLitiumCloud,
} from '../utils/litium-cloud';

/**
 * In Litium Cloud every request reaches the app through Litium CDN (Fastly),
 * which terminates TLS; the `Host` that arrives here names the hop in between.
 * The CDN sets `X-Forwarded-Host` to the domain the shopper used and
 * `X-Forwarded-Proto` to the scheme, replacing any value the client sent, so
 * each holds one value the CDN set (docs.litium.dev, Litium CDN, "Forwarded
 * headers"). This rewrites the request once, before every other `request`
 * hook, so everything downstream sees the shopper's view: the tenant lookup in
 * `02.tenant-context`, `getRequestURL`/`useRequestURL` during SSR, and the
 * `host` header forwarded across internal SSR hops. Only an explicit `http`
 * is kept; anything else (an older CDN service that doesn't set the header)
 * counts as https.
 *
 * Outside Litium Cloud `X-Forwarded-Host` is whatever the client sent, so it is
 * dropped: the sitemap module trusts it, and would list another store's
 * addresses under this one's name.
 */
export default defineNitroPlugin((nitroApp) => {
  if (!isRunningInLitiumCloud()) {
    nitroApp.hooks.hook('request', (event) => {
      delete event.node.req.headers['x-forwarded-host'];
    });
    return;
  }

  nitroApp.hooks.hook('request', (event) => {
    const headers = event.node.req.headers;
    const host = firstForwardedEntry(headers['x-forwarded-host']);
    // An internal SSR hop may carry only the already rewritten `host`.
    if (host) headers.host = host;
    headers['x-forwarded-proto'] =
      firstForwardedEntry(headers['x-forwarded-proto']) === 'http'
        ? 'http'
        : 'https';
  });
});
