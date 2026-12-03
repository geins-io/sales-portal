import type { TenantConfig } from '#shared/types/tenant-config';
import type { ResolvedLocaleMarket } from '#shared/utils/locale-market';
import type { TenantResolutionOutcome } from './utils/tenant';
import type { SessionState } from './utils/session';
import type { ChannelMarket } from './utils/market-id';

declare module 'h3' {
  interface H3EventContext {
    tenant: {
      /** The tenant client hostname. */
      hostname: string;
      /** The resolved tenant ID (may differ from hostname for multi-hostname tenants). */
      tenantId?: string;
      /** Full resolved tenant config (set by 02.tenant-context plugin). */
      config?: TenantConfig;
      /**
       * How the lookup ended when no config resolved. `/api/` handlers use
       * it to answer 503 for `transport-failure` instead of "no tenant".
       */
      resolution?: TenantResolutionOutcome;
    };
    /**
     * Development only: the `[tenant] resolve …` line `resolveTenant()`
     * logged for this request, repeated in the 404 page when the hostname
     * did not resolve. Never set in a production build.
     */
    tenantResolution?: string;
    /** Raw market/locale parsed from URL prefix by middleware 00. */
    localeMarket: { market: string; locale: string } | undefined;
    /**
     * Validated locale/market with BCP-47 expansion, set by middleware 00.
     * `marketId` is the channel market the alias resolved to (`DK|DKK`),
     * narrowed to the buyer's markets by the buyer guard.
     */
    resolvedLocaleMarket:
      (ResolvedLocaleMarket & { marketId?: string }) | undefined;
    /** The channel's markets, set by `00.channel-markets` when needed. */
    channelMarkets?: ChannelMarket[];
    /** The session `resolveSession` decided for this request; see `SessionState`. */
    session?: SessionState;
  }
}

export {};
