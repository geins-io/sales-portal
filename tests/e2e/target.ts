import * as target from './target-defaults.mjs';

/**
 * The typed surface of the e2e target. Everything is resolved in
 * `./target-defaults.mjs` — plain ESM so `infra/scripts/local-dev.sh` can run
 * it with node — and re-exported here with explicit types, which is what the
 * specs and `playwright.config.ts` import.
 */

/** CI always runs the production build; locally E2E_PROD=1 opts into it. */
export const PRODUCTION_BUILD: boolean = target.PRODUCTION_BUILD;

/** The target is already running; Playwright starts no server. */
export const EXTERNAL_SERVER: boolean = target.EXTERNAL_SERVER;

/** E2E_REMOTE=1: the target is a deployed environment on purpose. */
export const REMOTE_TARGET: boolean = target.REMOTE_TARGET;

/** Origin under test. The dev server is http, the production build https. */
export const BASE_URL: string = target.BASE_URL;

/** The tenant `/api/config` must resolve for that origin. */
export const EXPECTED_TENANT_ID: string = target.EXPECTED_TENANT_ID;

/**
 * The tenant a run may place a real order on, or `''`. Compared for exact
 * equality against the tenant the origin resolves to; see the order spec.
 */
export const ALLOW_ORDERS_FOR: string = target.ALLOW_ORDERS_FOR;

/** Test-account credentials. Auth-dependent specs are out of scope without them. */
export const e2eCredentials: { username: string; password: string } =
  target.e2eCredentials;

export const hasE2ECredentials: () => boolean = target.hasE2ECredentials;

/** `H`: a rep only. `I`: a rep who is also a buyer. */
export type TestRep = 'H' | 'I';

/** Test sales-rep credentials, `''` when unset. */
export const repCredentials: Record<
  TestRep,
  { username: string; password: string }
> = target.repCredentials;

export const hasRepCredentials: (rep: TestRep) => boolean =
  target.hasRepCredentials;

/** A test buyer with one market; see target-defaults.mjs. */
export type SingleMarketBuyer = 'C' | 'J';

/** Their credentials, `''` when unset. */
export const singleMarketBuyerCredentials: Record<
  SingleMarketBuyer,
  { username: string; password: string }
> = target.singleMarketBuyerCredentials;

/** The hostname a run targets. */
export const targetHostname: () => string = target.targetHostname;

/** Whether an address from `dns.lookup` is this machine. */
export const isLoopbackAddress: (address: string) => boolean =
  target.isLoopbackAddress;
