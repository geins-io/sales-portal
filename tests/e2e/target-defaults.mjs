import dotenv from 'dotenv';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * The one place the e2e suite reads its environment, and the one place the
 * committed target is spelled out.
 *
 * Plain ESM rather than TypeScript because `infra/scripts/local-dev.sh` and
 * the e2e workflows run this file directly with node to learn which hostname
 * a run targets.
 * `tests/e2e/target.ts` re-exports everything below with types; the specs and
 * `playwright.config.ts` import that.
 *
 * Values come from the gitignored `.env` locally and from repository variables
 * and secrets in CI.
 */

// `quiet`: dotenv's banner goes to stdout and corrupts --reporter=json.
dotenv.config({
  path: resolve(import.meta.dirname, '../../.env'),
  quiet: true,
});

/** The tenant `/api/config` must resolve to. */
const DEFAULT_TENANT_ID = 'sonoralab';

/**
 * The host under test, in every mode. The dnsmasq wildcard sends all of
 * `*.litium.test` to 127.0.0.1 and the server looks the tenant up under
 * `.litium.store` (`server/utils/lookup-hostname.ts`), so a run needs nothing
 * configured on the machine — no `/etc/hosts` line, and no name that could
 * resolve to a deployed environment by accident.
 *
 * Spelled out rather than derived from the tenant id: the next tenant need not
 * follow the pattern, and the name stays greppable.
 */
const DEFAULT_HOST = 'sonoralab.litium.test';

const DEFAULT_PORT = 3000;

/** CI always runs the production build; locally E2E_PROD=1 opts into it. */
export const PRODUCTION_BUILD = !!(process.env.CI || process.env.E2E_PROD);

/** The target is already running; Playwright starts no server. */
export const EXTERNAL_SERVER = !!process.env.E2E_EXTERNAL_SERVER;

/**
 * The target is a deployed environment on purpose, so L0's locality check
 * stands down. Without it, a target that resolves off this machine fails the
 * run rather than testing something nobody meant to test.
 */
export const REMOTE_TARGET = !!process.env.E2E_REMOTE;

/** Origin under test. The dev server is http, the production build https. */
export const BASE_URL =
  process.env.PLAYWRIGHT_BASE_URL ||
  `${PRODUCTION_BUILD ? 'https' : 'http'}://${DEFAULT_HOST}:${DEFAULT_PORT}`;

/** The tenant `/api/config` must resolve for that origin. */
export const EXPECTED_TENANT_ID =
  process.env.E2E_EXPECTED_TENANT_ID || DEFAULT_TENANT_ID;

/**
 * The tenant a run is allowed to place a real order on, as a name rather than
 * a flag. The order spec places one only when this is exactly equal to the
 * tenant `/api/config` resolves for the origin under test, so `1` and `true`
 * match nothing and a copied `.env` pointed at another tenant names the wrong
 * one. Trimmed, because a name pasted into a workflow input with a trailing
 * space would otherwise miss the exact match.
 */
export const ALLOW_ORDERS_FOR = (process.env.E2E_ALLOW_ORDERS_FOR ?? '').trim();

/** Test-account credentials. Auth-dependent specs are out of scope without them. */
export const e2eCredentials = {
  username: process.env.E2E_USERNAME ?? '',
  password: process.env.E2E_PASSWORD ?? '',
};

/** @returns {boolean} */
export function hasE2ECredentials() {
  return !!(e2eCredentials.username && e2eCredentials.password);
}

/**
 * Test sales reps: `H` signs in as a rep only, `I` is a rep who is also a
 * buyer. A rep spec is out of scope without the pair it uses.
 */
export const repCredentials = {
  H: {
    username: process.env.E2E_USERNAME_H ?? '',
    password: process.env.E2E_PASSWORD_H ?? '',
  },
  I: {
    username: process.env.E2E_USERNAME_I ?? '',
    password: process.env.E2E_PASSWORD_I ?? '',
  },
};

/**
 * @param {'H' | 'I'} rep
 * @returns {boolean}
 */
export function hasRepCredentials(rep) {
  const { username, password } = repCredentials[rep];
  return !!(username && password);
}

/**
 * Test buyers with one market each, for the market specs: `C` on a tenant
 * whose markets share an alias, `J` on one whose aliases are unique.
 */
export const singleMarketBuyerCredentials = {
  C: {
    username: process.env.E2E_USERNAME_C ?? '',
    password: process.env.E2E_PASSWORD_C ?? '',
  },
  J: {
    username: process.env.E2E_USERNAME_J ?? '',
    password: process.env.E2E_PASSWORD_J ?? '',
  },
};

/**
 * The hostname a run targets. Read by `infra/scripts/local-dev.sh` for its DNS
 * check and its "access the app at" lines.
 *
 * @returns {string}
 */
export function targetHostname() {
  return new URL(BASE_URL).hostname;
}

/**
 * Whether an address from `dns.lookup` is this machine: 127.0.0.0/8, `::1`, or
 * either written as an IPv4-mapped IPv6 address. Anything else means the
 * target is somewhere on the network.
 *
 * @param {string} address
 * @returns {boolean}
 */
export function isLoopbackAddress(address) {
  const addr = address.trim().toLowerCase().split('%')[0] ?? '';
  // `::ffff:127.0.0.1` is the same machine written the long way.
  const mapped = addr.startsWith('::ffff:')
    ? addr.slice('::ffff:'.length)
    : addr;

  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(mapped)) return true;
  return mapped === '::1' || /^(?:0{1,4}:){7}0{0,3}1$/.test(mapped);
}

// Run directly (infra/scripts/local-dev.sh): print the target hostname and
// nothing else.
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  console.log(targetHostname());
}
