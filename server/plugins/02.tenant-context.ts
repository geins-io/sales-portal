import type { H3Event } from 'h3';
import { COOKIE_NAMES } from '#shared/constants/storage';
import {
  resolveTenantOutcome,
  resolvePreviewTenant,
  type TenantResolution,
} from '../utils/tenant';
import {
  lookupHostname,
  lookupHostnameOverride,
} from '../utils/lookup-hostname';
import { canonicalHostname } from '../utils/hostname';
import { isLoopbackHost } from '../utils/loopback-host';
import { isDevMode } from '../utils/dev-mode';
import { tenantRefusal } from '../utils/tenant-refusal';
import {
  buildErrorResponse,
  type ErrorResponse,
  type ErrorResponseInput,
} from '../error';

declare module 'h3' {
  interface H3EventContext {
    /**
     * Set by the `request` hook below when the request must not reach the
     * storefront (no host header, hostname not registered). Answered in
     * `render:before`; see the note there for why it is not thrown.
     */
    tenantRefusal?: ErrorResponseInput;
  }
}

/** Drops the port and settles the case, so one host has one storage key. */
function normalizeHostname(hostname: string): string {
  return canonicalHostname(hostname.split(':')[0] ?? hostname);
}

/** Preview reads the merchant API directly and reports no outcome of its own. */
async function lookupTenant(
  hostname: string,
  event: H3Event,
  preview: boolean,
): Promise<TenantResolution> {
  if (!preview) return resolveTenantOutcome(hostname, event);
  const config = await resolvePreviewTenant(hostname, event);
  return { config, outcome: config ? 'resolved' : 'unknown-tenant' };
}

export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('request', async (event) => {
    // Locale/market handling lives in `server/middleware/00.locale-market.ts`,
    // which runs AFTER plugins; this hook only has to leave the tenant config
    // on the context. headersSent guards against a future plugin responding
    // early.
    if (event.node.res.headersSent) return;

    // Skip tenant context for health checks and internal endpoints (webhooks)
    const path = event.path || '';
    if (path.startsWith('/api/health') || path.startsWith('/api/internal/')) {
      event.context.tenant = { hostname: '' };
      return;
    }

    // Get the request host for dynamic request routing
    // without considering the `X-Forwarded-Host` header which could be spoofed.
    // In Litium Cloud, `00.litium-cloud-proxy` has already moved the edge's
    // `X-Forwarded-Host` into `Host`.
    const rawHostname = getRequestHost(event, { xForwardedHost: false });
    const hostname = normalizeHostname(rawHostname ?? '');

    // Validate hostname is present to prevent empty tenant IDs
    // polluting cache keys and storage
    if (!hostname) {
      event.context.tenant = { hostname: '' };
      event.context.tenantRefusal = {
        statusCode: 400,
        statusMessage: 'Bad Request',
        message: 'Missing host header',
      };
      return;
    }

    // A loopback host names this machine, not a tenant, so no lookup is made
    // for it: nothing is fetched or cached, and the setup page answers
    // instead. `isDevMode()` is a build-time constant, so a production build
    // contains no branch; `getRequestHost` returns the raw header because
    // `normalizeHostname` cannot express the IPv6 literal (see
    // `isLoopbackHost`). Placed after the health/internal skip above: the
    // container health check probes `http://localhost:3000/api/health`.
    // `TENANT_LOOKUP_HOSTNAME` names the store for every host, this one too.
    if (
      isDevMode() &&
      isLoopbackHost(rawHostname ?? '') &&
      !lookupHostnameOverride()
    ) {
      event.context.tenant = { hostname };
      event.context.tenantRefusal = {
        statusCode: 404,
        statusMessage: 'Not Found',
        message:
          'localhost does not name a store. Open http://<name>.litium.test:3000 instead.',
        isDevSetup: true,
      };
      return;
    }

    // A `.litium.test` host is looked up as `.litium.store`, and
    // `TENANT_LOOKUP_HOSTNAME` replaces the host outright — see
    // `lookupHostname`. The context below keeps the hostname the browser asked
    // for; only the lookup moves.
    const lookupHost = lookupHostname(hostname);

    // Preview is activated ONLY by `?preview=1`, never inferred from a cookie:
    // a clean visit must render the live theme. CMS preview is a separate flag.
    const isStoreSettingsPreview = getQuery(event).preview === '1';

    event.context.tenant = { hostname };

    // No config for a missing or inactive tenant, and for a merchant API
    // that could not be reached; the outcome tells the two apart.
    //
    // `/_i18n/` is the i18n module's own message route, fetched during SSR
    // with a bare `$fetch` that carries no Host header (module code, not
    // ours). Static per-locale JSON that needs no tenant: skipped like
    // `/_nuxt/`, otherwise the lookup would run for `localhost`.
    if (
      !path.startsWith('/api/') &&
      !path.startsWith('/_nuxt/') &&
      !path.startsWith('/__nuxt') &&
      !path.startsWith('/_i18n/')
    ) {
      const { config: tenant, outcome } = await lookupTenant(
        lookupHost,
        event,
        isStoreSettingsPreview,
      );
      if (!tenant) {
        event.context.tenant.resolution = outcome;
        event.context.tenantRefusal = tenantRefusal(outcome);
        return;
      }

      const tenantId = tenant.accountName || hostname;
      event.context.tenant.tenantId = tenantId;
      event.context.tenant.config = tenant;

      const cachedTenantId = getTenantCookie(event);

      // On a tenant switch, drop stale cookies so the new tenant's defaults
      // apply. A `?preview=1` request must never mutate persistent state.
      if (
        !isStoreSettingsPreview &&
        cachedTenantId &&
        cachedTenantId !== tenantId
      ) {
        deleteCookie(event, COOKIE_NAMES.LOCALE, { path: '/' });
        deleteCookie(event, COOKIE_NAMES.MARKET, { path: '/' });
        deleteCookie(event, COOKIE_NAMES.MARKET_ID, { path: '/' });
        deleteCookie(event, COOKIE_NAMES.CART_ID, { path: '/' });
        deleteCookie(event, COOKIE_NAMES.CART_OWNER, { path: '/' });
      }

      if (
        !isStoreSettingsPreview &&
        (!cachedTenantId || cachedTenantId !== tenantId)
      ) {
        setTenantCookie(event, tenantId);
      }
    } else if (path.startsWith('/api/')) {
      // Hostname only — the cookie is a hint, never trusted.
      const { config: tenant, outcome } = await lookupTenant(
        lookupHost,
        event,
        isStoreSettingsPreview,
      );
      if (tenant) {
        event.context.tenant.tenantId = tenant.accountName || hostname;
        event.context.tenant.config = tenant;
      } else {
        event.context.tenant.resolution = outcome;
      }
    }
  });

  // A refusal is answered here, not thrown from the `request` hook above:
  // Nitro only captures an error thrown in that hook, it does not turn it
  // into a response. The request would carry on into the Nuxt renderer for a
  // tenant that does not exist, and whatever failed first in that render —
  // historically i18n's missing per-request context — would reach the error
  // handler as a 500. Setting `response` in `render:before` is the renderer's
  // own escape hatch: no Vue render runs, and the status code and headers go
  // through the normal response pipeline (route-rule headers included).
  //
  // Only requests that reach the renderer get here. `/api/` paths are not
  // refused above; their handlers deal with a missing tenant themselves,
  // reading `event.context.tenant.resolution` for why it is missing.
  nitroApp.hooks.hook(
    'render:before',
    (ctx: { event: H3Event; response?: Partial<ErrorResponse> }) => {
      const refusal = ctx.event.context.tenantRefusal;
      if (!refusal) return;
      ctx.response = buildErrorResponse(ctx.event, refusal);
    },
  );
});
