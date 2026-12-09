---
outline: deep
---

# Testing Guide

Testing strategy, architecture, and practices for the Sales Portal.

## Overview

3970 unit/component tests across 292 files + 13 E2E spec files and five preflight layers / 249 tests across three browser projects (portal, auth, cart, navigation, search, routing, etc.), plus one order-placement spec in a fourth project that only ever runs by hand.

Counts as of 2026-09-08; the order-placement project was added 2026-09-13 and is not part of them, because no ordinary run collects it — see [Placing a real order](#placing-a-real-order-e2e-order-placementyml). E2E has setup prerequisites — see [E2E Tests](#e2e-tests).

| Level     | Tool                    | What it tests                            |
| --------- | ----------------------- | ---------------------------------------- |
| Unit      | Vitest                  | Functions, utilities, stores, middleware |
| Component | Vitest + Vue Test Utils | Vue components in isolation              |
| E2E       | Playwright              | Complete user flows in a browser         |

## Test Stack

- **Vitest** with projects (`test.projects` in `vitest.config.ts`)
- **@nuxt/test-utils** — Nuxt test environment + config extraction
- **@vue/test-utils** — Vue component mounting
- **happy-dom** — Fast DOM implementation for component tests
- **Playwright** — E2E testing with Chromium

## Project Architecture

The test suite uses **3 Vitest projects** to minimize environment overhead. The full Nuxt test environment takes ~8s to boot per file, so we only use it where strictly necessary.

```
vitest.config.ts (test.projects)
├── node (37 files)        — Server, stores, composables, utils, shared
├── components (10 files)  — Vue component rendering with mocked useTenant
└── nuxt (7 files)         — Tests needing full Nuxt runtime
```

### Tier 1: Node (`environment: 'node'`)

The fastest tier. Uses `getVitestConfigFromNuxt()` to get Nuxt's Vite config (aliases, auto-import plugins, package resolution) **without** booting the Nuxt runtime. This means `#shared/...` aliases, `computed`, `ref`, and other auto-imports all work.

- **Setup:** `tests/setup.ts` — console suppression only
- **Files:** `tests/server/`, `tests/stores/`, `tests/middleware/`, `tests/composables/` (except those needing Nuxt), `tests/unit/`, `tests/utils/`

### Tier 2: Components (`environment: 'happy-dom'`)

Component tests that need a DOM but not the full Nuxt runtime. The `useTenant` composable (which calls `useFetch` + `useNuxtApp`) is mocked in the setup file so components render with test tenant data.

- **Setup:** `tests/setup-components.ts` — console suppression + Pinia init + `useTenant` mock
- **Files:** Most `tests/components/` files

### Tier 3: Nuxt (`environment: 'nuxt'`)

Tests that truly require the Nuxt runtime — those using `registerEndpoint`, `mockNuxtImport`, `useNuxtApp()`, `useRoute()`, or `useRouter()` from Nuxt internals.

- **Setup:** `tests/setup-nuxt.ts` — console suppression + `registerEndpoint('/api/config', ...)`
- **Files:** `useCmsPreview`, `useTenant`, `useErrorTracking`, `LayoutHeaderMain`, `MobileNavPanel`, `api-contracts`, `external-api`

### Deciding which tier for a new test

1. Does the test need a DOM (component mount/render)? **No** → `node` tier
2. Does the component call `useRoute()`, `useRouter()`, or other Nuxt runtime APIs directly? **Yes** → `nuxt` tier
3. Does the component only need `useTenant`? → `components` tier (already mocked)
4. Does the test use `registerEndpoint` or `mockNuxtImport`? → `nuxt` tier
5. Default → `node` tier

After creating a test, add its path to the appropriate list in `vitest.config.ts`. Files not in `nuxtTestFiles` or `componentTestFiles` are automatically picked up by the node tier.

### Performance tuning

| Setting                     | Where            | Why                                                           |
| --------------------------- | ---------------- | ------------------------------------------------------------- |
| `getVitestConfigFromNuxt()` | node, components | Boots Nuxt once for its Vite config; no Nuxt runtime per tier |
| `happy-dom` over `jsdom`    | components       | ~3s faster for 10 component files                             |

### Performance benchmarks

The full suite runs in ~70-80s:

- The suite size is in [Overview](#overview), dated — not restated here, so
  the two cannot drift apart
- Transform: ~55s, setup: ~90s, collect: ~240s, tests: ~120s
- Environment overhead: ~115s (shared across tiers)
- Nuxt boot: single instance shared via `getVitestConfigFromNuxt()`

### Mock discipline

Only mock at the **SDK boundary** (`@geins/*` packages) and external services (HTTP, email). Never mock internal modules, utilities, or services from this codebase.

Allowed mocks:

- `vi.mock('@geins/...')` — SDK packages
- `vi.stubGlobal('useRuntimeConfig', ...)` — Nitro globals in node tier
- `vi.stubGlobal('getPreviewCookie', ...)` — server CMS utilities
- `vi.mock('~/composables/useTenant')` — in component tier setup (bridges Nuxt runtime gap)

### Global stubs

The shared mount helper at `tests/utils/component.ts` provides global stubs that all component tests inherit:

- **`Icon`** — plain render with `data-name` attribute (matches `<Icon name="lucide:..." />`)
- **`NuxtIcon`** — same shape as Icon. `@nuxt/icon` registers its component as `NuxtIcon`, not `Icon`. Without this stub, `Icon`-keyed stubs are silent no-ops and icon assertions pass vacuously.
- **`NuxtLink`** — renders as `<a>` with `href` for route assertion

### Shared test fixtures

`tests/fixtures/quote.ts` exports reusable factories:

- `makeQuote(overrides?)` — domain `Quote` object with all required fields
- `makeQuoteListItem(overrides?)` — list-row shape
- `makeRawQuotationCart(overrides?)` — raw GraphQL response shape for server service tests

Use `Partial<>` overrides to customize per-test. Import from `tests/fixtures/quote` instead of defining local factories in each test file.

Forbidden:

- Mocking internal services (`server/services/*`)
- Mocking shared utilities (`shared/types/*`, `shared/utils/*`)
- Mocking Pinia stores when testing components that use them

Only external boundaries may be mocked: the Geins SDK, network calls, and
framework auto-imports. See [AGENTS.md](https://github.com/geins-io/sales-portal/blob/main/AGENTS.md) for the project-wide rules.

### Test routing (glob-based)

Tests are routed to tiers by file path globs in `vitest.config.ts`:

| Glob pattern                     | Tier       | Environment         |
| -------------------------------- | ---------- | ------------------- |
| `tests/components/**` (default)  | components | happy-dom           |
| Explicit list in `nuxtTestFiles` | nuxt       | nuxt (full runtime) |
| Everything else                  | node       | node                |

To add a new test:

1. Create the file in the appropriate `tests/` subdirectory
2. If it needs the Nuxt runtime (`useRoute`, `registerEndpoint`), add its path to `nuxtTestFiles` in `vitest.config.ts`
3. If it's a component test, it's automatically picked up by the components tier
4. Otherwise, it falls through to the node tier

## Running Tests

### Unit and Component Tests

```bash
pnpm test              # Run all tests once
pnpm test:watch        # Watch mode
pnpm test:coverage     # With coverage report
pnpm test:ui           # Vitest visual UI
```

### E2E Tests

E2E has three prerequisites. Miss any of them and tests fail in ways that look like
application bugs.

#### 1. Tenant hostname

Tests run against a tenant hostname, not `localhost`, so the multi-tenant server plugin can
resolve a tenant. The target comes from the environment, read in one place (`tests/e2e/target.ts`):

| Variable                        | Default         | Meaning                                                                                     |
| ------------------------------- | --------------- | ------------------------------------------------------------------------------------------- |
| `PLAYWRIGHT_BASE_URL`           | the team tenant | Origin under test (https when `E2E_PROD=1` or in CI)                                        |
| `E2E_EXPECTED_TENANT_ID`        | the team tenant | Tenant `/api/config` must resolve to                                                        |
| `E2E_USERNAME` / `E2E_PASSWORD` | unset           | Test account (see 2.)                                                                       |
| `E2E_PROD`                      | unset           | `1`: build and test the production build over https                                         |
| `E2E_EXTERNAL_SERVER`           | unset           | `1`: the target is already running, start nothing                                           |
| `E2E_REMOTE`                    | unset           | `1`: the target is a deployed environment on purpose                                        |
| `E2E_ALLOW_ORDERS_FOR`          | unset           | Tenant name the `orders` project may place a real order on. Command line only, never `.env` |

Locally they live in `.env`; in CI in repository variables and secrets. Switching target is an
environment change; the committed default names the team-owned test tenant, and it is one target
in every mode: `<name>.litium.test:3000` — http on the dev server, https for the production
build.

Nothing has to be configured on the machine for it. The dnsmasq wildcard sends all of
`*.litium.test` to `127.0.0.1`, and the server looks the tenant up under `.litium.store`
(`server/utils/lookup-hostname.ts`) in every mode, the production build included — so no
`/etc/hosts` line, and no target name that could reach a deployed environment by accident. CI has
no dnsmasq, so the job writes one hosts line for the target it was given, derived from
`PLAYWRIGHT_BASE_URL`.

**Preflight L0 resolves the target name and fails the run when it does not point at this
machine**, naming the fix — for a `.litium.test` name that means `pnpm local:setup` has not run.
`E2E_REMOTE=1` is how you point the suite at a deployed environment on purpose; the check then
declares itself out of scope.

#### 2. A test account

The tenant gates `orderPlacement` and `priceVisibility` behind `access: 'authenticated'`, so an
anonymous visitor gets **no prices and no add-to-cart button**. The cart and portal specs
therefore need a signed-in customer. Add to `.env` (gitignored):

```
E2E_USERNAME=<test customer email>
E2E_PASSWORD=<password>
```

Requirements for the account:

- A **B2B customer** on the tenant the run targets — not an admin or API key.
- Use a **dedicated test user**, never a personal login. The suite signs in repeatedly and
  mutates cart state.
- One portal test additionally needs a **saved list containing products**; without it that test
  skips.

Without these variables the auth-dependent specs are **declared out of scope** rather than failed
(`outOfScope(!hasE2ECredentials(), 'no-credentials', …)` in each spec), so the suite stays green —
you simply get less coverage, and the run summary says so.

#### Declared scope: out of scope, blocked, unknown

A test that does not run says why, or the run fails. `test.skip()` / `test.fixme()` are lint errors
in `tests/e2e/`; the one sanctioned way is `outOfScope(condition, reason, detail)` from
`tests/e2e/helpers.ts`, where `reason` is a closed list (`ScopeReason`): `no-credentials`,
`mobile-project`, `dev-server`, `fixture-missing`, `tenant-config`, `remote-target`,
`feature-hidden`, `mutation-gate`. A test that runs with part of its assertions off (no CSP
header on the dev server) declares that with `noteOutOfScope()`.

The list lives in **two** files. `tests/e2e/reporters/scope-reporter.ts` keeps its own copy, because
Playwright loads a reporter before the specs and it cannot import the spec-side type. A new reason
added to only one of them reads as undeclared and fails the run.

`tests/e2e/reporters/scope-reporter.ts` prints one block at the end of every run:

- **out of scope** — declared, grouped by reason. `tenant-config` and `fixture-missing` entries are
  listed one by one: the first says "passes on this tenant" and nothing more, the second goes away
  with the seeded team-owned tenant.
- **blocked** — a project this test depends on (a preflight layer) failed, so Playwright never
  ran it. The list reporter calls these "did not run"; here they are counted against the layer that
  failed.
- **unknown** — skipped with no declaration. The run fails, even if every test that ran passed.

`fixture-missing` is capped on top of that. `EXPECTED_FIXTURE_MISSING` in the reporter is how many
such declarations a run may contain — zero — and a run above it fails even when every test that ran
passed: each one names data the test tenant is supposed to hold, so one appearing means a green
build that proves less than the build before it. The count spans both lists, so moving a
declaration from `outOfScope()` to `noteOutOfScope()` does not slip under it. `mobile-project` is
not capped; those are permanent, and a cap on the total would have to move every time a responsive
test was added.

A permanently skipped test is deleted, not parked; the decision it was waiting on goes in a ticket.

> Logging in inside each test is not viable: `loginRateLimiter` allows 5 logins per minute per IP
> (`server/utils/rate-limiter.ts`) and every test shares `127.0.0.1`. The preflight session layer
> (`tests/e2e/preflight/l4-session.spec.ts`) authenticates **once** and persists the session to
> `playwright/.auth/user.json` (gitignored); specs opt in with
> `test.use({ storageState: signedInState })`.
>
> That session lives 15 minutes, and its refresh token is single use. A context that loads a page in
> the token's last 90 seconds rotates the pair for itself only; every context after it carries a
> consumed refresh token and renders as a guest, with no prices and no add-to-cart button. So
> `signedInState` (`tests/e2e/helpers.ts`) renews the file through `/api/auth/refresh` before a
> test starts once less than 7 minutes are left, under a lock shared by the workers, and fails the
> test naming the cause when the renewal does not work. A long run, or a single browser project
> past about 13 minutes, keeps a signed-in session that way.

#### Preflight: which layer broke

Five chained Playwright projects run before every browser project and name the layer that broke,
lowest first. A failure at one layer reports every layer above it, and every spec, as **blocked**
by that layer — a stopped server, a dead merchant API and a wrong tenant no longer all look like
"no products".

| Layer             | Checks                                                                                                            | Fails when                                                                                                         |
| ----------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `L0 reachability` | the origin answers at all (polls for 20 s)                                                                        | connection refused, DNS, nothing listening                                                                         |
| `L1 liveness`     | `/api/health` answers below 500 with a well-formed body; the production-build preview keeps idle connections open | any 5xx. A `Keep-Alive: timeout=` header: the preview was started without `tests/e2e/preview-keepalive.mjs`        |
| `L2 identity`     | `/api/config` answers 200 with `tenantId` = `E2E_EXPECTED_TENANT_ID`                                              | 503: merchant API unreachable from the server; 204/404: hostname not registered; 200 with another id: wrong tenant |
| `L3 delivery`     | the client bundle loads and Vue mounts on `#__nuxt`                                                               | a build whose JavaScript never runs (the CSP upgrade over plain http)                                              |
| `L4 session`      | the configured account signs in; saves the session                                                                | bad credentials, login broken. Out of scope (`no-credentials`) when none are configured                            |

Each project lists every layer below it as a dependency, which is what lets the scope reporter
attribute the blocked count to the lowest failed layer without any special casing. In CI each layer
is its own workflow step (see [CI/CD Integration](#cicd-integration)), so the step view shows the
layer without opening a log.

#### 3. `E2E=1` on the dev server

```bash
pnpm test:e2e          # simplest — Playwright starts the server itself with E2E=1
```

If you start the dev server yourself, it **must** carry the flag:

```bash
E2E=1 pnpm dev         # terminal 1
pnpm test:e2e          # terminal 2
```

`E2E=1` disables Nuxt DevTools and `@nuxt/hints` (see `nuxt.config.ts`). Both inject fixed
overlays that intercept pointer events at phone viewports, so `Mobile Chrome` tests fail without
it. Playwright sets it via `webServer.env`, but `reuseExistingServer` is true outside CI — it
attaches to whatever already holds port 3000 rather than restarting it. **A plain `pnpm dev` is
the most common cause of a local run disagreeing with a clean one.**

#### 4. TLS for the production build (`E2E_PROD=1` and CI)

The production build only works over https. Its CSP sets `upgrade-insecure-requests`, so over plain
http the browser rewrites every `/_nuxt/*` request to https, nothing answers, and no JavaScript loads
— the page renders server-side and never hydrates. Its auth cookies are `Secure`, so even a
successful login leaves no session. Both are correct in production and invisible on the dev server,
which has neither.

So the production-build path (`E2E_PROD=1 pnpm test:e2e` locally, always in CI) serves `pnpm preview`
over https with a self-signed certificate. Its SAN covers `*.litium.test` and `*.litium.store`, so
it also fits a target pointed at a real hostname:

```bash
infra/scripts/local-cert.sh    # writes .certs/local.{crt,key}; pnpm local:setup runs it too
E2E_PROD=1 pnpm test:e2e       # build + preview over https://<name>.litium.test:3000
```

`playwright.config.ts` reads the pair and hands it to `pnpm preview` as `NITRO_SSL_CERT` /
`NITRO_SSL_KEY` (Nitro's node-server preset serves TLS when both hold PEM contents), switches the base
URL to `https://` and sets `ignoreHTTPSErrors` so the bundled browsers accept the cert without it being
trusted. Nothing is installed in a trust store and nothing reaches the shipped build. To browse the
local production build yourself without a warning, `mkcert -install` is optional and separate.

#### Commands

```bash
pnpm test:e2e          # Headless, EVERY project — the three browsers and `orders`
pnpm test:e2e:ui       # Playwright UI
pnpm test:e2e:debug    # Debug mode
pnpm test:e2e:report   # View last report
```

> **`E2E_ALLOW_ORDERS_FOR` never goes in `.env`.** A bare `pnpm test:e2e` selects no project, so it
> runs every one of them, `orders` included. The project separation stops `ci.yml` and
> `e2e-full.yml`, which name their projects — it does not stop a full local run. With the flag in
> `.env` that run would place a real order, every time. Pass it inline, for the one invocation that
> should place one:
>
> ```bash
> pnpm test:e2e                                                   # the suite; orders declares itself out of scope
> E2E_ALLOW_ORDERS_FOR=<tenant> pnpm test:e2e --project=orders     # and this places one real order
> ```

`tests/e2e/` compiles under its own `tsconfig.json`, deliberately without the Nuxt aliases so a spec
cannot import `app/` or `server/` code. `pnpm typecheck` runs it as a second step after
`nuxt typecheck`, so a type error in a spec, a helper or the reporter fails the same gate as the
rest of the repo.

#### Writing helpers

A helper that navigates (`page.goto`) must wait for hydration (`waitForHydration`) before it
returns. `load` fires while Nuxt's hydration navigation is still running; a `goto` issued in that
window cancels its lazy chunk import, Nuxt's chunk-reload plugin reloads the page, and that reload
interrupts the next navigation (`page.goto: Navigation to … is interrupted by another navigation`).

Never decide a branch with `isVisible()` right after a page load: before the stylesheet has applied,
a `lg:hidden` element reads as visible. Decide on the viewport (`page.viewportSize()`) or on
configuration instead.

#### If a run goes badly wrong

A long-lived `pnpm dev` can exhaust the Vite worker's heap and then answer **500** while still
listening, which produces a large, convincing wall of failures that looks like a code regression.
The preflight layers are the canaries — they depend on almost nothing, so if _they_ fail, the
report names the layer; check the server before debugging code:

```bash
curl "http://$(node tests/e2e/target-defaults.mjs):3000/api/health"
```

A 500 there means restart the dev server. For long sessions, start it with
`NODE_OPTIONS=--max-old-space-size=8192`.

Also: don't run two suites concurrently against one server — they share cart state and corrupt
each other's assertions.

A `pnpm build` (or `E2E_PROD=1 pnpm test:e2e`, which builds) can die with a Rollup "Could not
resolve ./\_nuxt/virtual_nuxt…" error when `.nuxt` / `node_modules/.cache/nuxt` hold state from
something else — a `pnpm typecheck` running at the same time, or an earlier `pnpm dev` or `pnpm test`
session. Not a code problem: `pnpm clean` and rerun.

### Run a specific tier

```bash
pnpm vitest --project node          # Only node tests
pnpm vitest --project components    # Only component tests
pnpm vitest --project nuxt          # Only nuxt tests
```

## Test Directory Structure

```
tests/
├── components/         # Vue component tests (tiers: components or nuxt)
│   ├── Button.test.ts
│   ├── Copyright.test.ts
│   ├── Logo.test.ts
│   └── layout/
│       ├── LayoutFooter.test.ts
│       ├── LayoutHeaderMain.test.ts      # nuxt tier (useRouter)
│       └── MobileNavPanel.test.ts        # nuxt tier (useRoute)
├── composables/        # Composable tests (tiers: node or nuxt)
│   ├── useCmsPreview.test.ts             # nuxt tier (mockNuxtImport)
│   ├── useErrorTracking.test.ts          # nuxt tier (useRuntimeConfig)
│   └── useTenant.test.ts                 # nuxt tier (useFetch)
├── e2e/               # Playwright E2E tests (13 specs x 3 browser projects, after preflight)
│   ├── target.ts           # The environment the suite reads: origin, tenant, account
│   ├── helpers.ts          # Shared: discoverProduct, waitForHydration, addToCart
│   ├── preflight/          # L0–L4, one spec per layer, one project per spec
│   ├── orders/             # Mutating. Own project, ignored by the browser projects (1)
│   ├── app.spec.ts         # App health, responsive, accessibility, perf (10)
│   ├── auth.spec.ts        # Login, register, validation, view switching (8)
│   ├── cart.spec.ts        # Add-to-cart, cart page, remove, promo (5)
│   ├── homepage.spec.ts    # Nav, footer, console errors (3)
│   ├── navigation.spec.ts  # Header, breadcrumbs, footer, mobile nav (7)
│   ├── product-browsing.spec.ts  # PLP grid, sort, filter, PDP (8)
│   └── search.spec.ts      # Autocomplete, results page, clear (5)
├── middleware/         # Middleware tests (node tier)
│   └── feature.test.ts
├── server/            # Server tests (mostly node tier)
│   ├── api-contracts.test.ts             # nuxt tier (useNuxtApp)
│   ├── errors.test.ts
│   ├── external-api.test.ts              # nuxt tier (useRuntimeConfig)
│   ├── services/
│   │   ├── _client.test.ts
│   │   ├── sdk-services.test.ts
│   │   └── graphql-loader.test.ts
│   └── ...
├── stores/            # Pinia store tests (node tier)
│   └── auth.test.ts
├── unit/              # General utility tests (node tier)
│   ├── constants.test.ts
│   └── utils.test.ts
├── utils/             # Test utilities
│   ├── component.ts   # mountComponent, shallowMountComponent helpers
│   └── index.ts       # mockConsole, wait, flushPromises
├── setup.ts           # Base setup: console suppression (all tiers)
├── setup-components.ts # Component tier: + Pinia init + useTenant mock
└── setup-nuxt.ts      # Nuxt tier: + registerEndpoint('/api/config')
```

## Setup Files

### `tests/setup.ts` — Base (all tiers)

Console suppression only. Keeps test output clean.

```typescript
vi.spyOn(console, 'log').mockImplementation(() => {});
vi.spyOn(console, 'warn').mockImplementation(() => {});
vi.spyOn(console, 'error').mockImplementation(() => {});
vi.spyOn(console, 'debug').mockImplementation(() => {});
```

### `tests/setup-components.ts` — Component tier

Extends base setup with:

- `setActivePinia(createPinia())` — so Pinia stores work without Nuxt
- `vi.mock('../app/composables/useTenant')` — returns test tenant data matching the Nuxt tier's `registerEndpoint` mock

### `tests/setup-nuxt.ts` — Nuxt tier

Extends base setup with:

- `registerEndpoint('/api/config', () => mockTenantConfig)` — provides tenant config to `useFetch('/api/config')` in the Nuxt test environment

## Writing Tests

### Unit Tests (node tier)

```typescript
import { describe, it, expect } from 'vitest';
import { myFunction } from '../../server/utils/myModule';

describe('myFunction', () => {
  it('should return expected value', () => {
    expect(myFunction('input')).toBe('expected');
  });
});
```

### Component Tests (components tier)

Use the `mountComponent` / `shallowMountComponent` helpers from `tests/utils/component.ts`. They provide default stubs for `NuxtLink`, `Icon`, `ClientOnly` and mocks for `$t`, `$router`, `$route`.

```typescript
import { describe, it, expect } from 'vitest';
import { mountComponent } from '../utils/component';
import MyComponent from '../../app/components/MyComponent.vue';

describe('MyComponent', () => {
  it('should render correctly', () => {
    const wrapper = mountComponent(MyComponent, {
      props: { title: 'Hello' },
    });
    expect(wrapper.text()).toContain('Hello');
  });

  it('should emit event on click', async () => {
    const wrapper = mountComponent(MyComponent);
    await wrapper.find('button').trigger('click');
    expect(wrapper.emitted('click')).toBeTruthy();
  });
});
```

### Server Tests with Logger

Server tests importing code that uses the structured logger must mock it:

```typescript
vi.mock('../../server/utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  createTenantLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }),
  createRequestLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }),
}));
```

### Asserting on Console Calls

```typescript
import { mockConsole } from '../utils';

const { mocks, restore } = mockConsole();

// ... trigger code that logs
expect(mocks.error).toHaveBeenCalledWith(expect.stringContaining('failed'));

restore();
```

### Service Layer Tests

Services are tested in `tests/server/services/` by mocking SDK calls and
exercising the service logic in isolation. Journeys against a live Geins API are
covered by the e2e suite, in a browser, against the team tenant.

Mock data is always inlined in test files — never read from external paths (they don't exist in CI).

### Auto-Import Mocking

Nuxt auto-imports work in the node tier thanks to `getVitestConfigFromNuxt()`. For server tests using Nitro globals:

```typescript
vi.stubGlobal('getPreviewCookie', vi.fn().mockReturnValue(false));
vi.stubGlobal(
  'useRuntimeConfig',
  vi.fn(() => ({
    public: { appName: 'Test' },
    geins: { tenantApiUrl: 'https://test.api' },
  })),
);
```

**`vi.stubGlobal` does not reach an imported composable.** It answers what the
component under test calls itself, because the SFC's auto-import compiles to a
global lookup. A composable you `import` is transformed instead: its own
auto-imports resolve to the composable module, so a global stub is invisible to
it. Mock the module.

```typescript
// `useCmsMenu` calls `useTenant`. Importing the real composable to run it
// against a fixture means mocking the module it resolves to, not the global.
const { mockTenant } = vi.hoisted(() => ({ mockTenant: { value: null } }));
vi.mock('../../../app/composables/useTenant', () => ({
  useTenant: () => ({ tenant: mockTenant }),
}));
```

This is worth the trouble when the point of the test is that the real
composable runs: reimplementing it in the spec asserts the mirror, which proves
nothing about the code the app executes.

## E2E Tests

E2E tests run against the real dev server with real Geins API data — no mocks. Setup
prerequisites are in [Running Tests → E2E Tests](#e2e-tests-1).

### Writing tests that survive

Most historical E2E failures in this repo were not application bugs. They were these, so check
them before concluding the app is broken:

- **Ambiguous locators.** Playwright fails a locator matching more than one element, and the
  usual cause is the responsive split below: a page renders a mobile shape _and_ a desktop
  shape, both in the DOM, so a `data-testid` placed on each matches twice.
  **The rule: one test id on a single wrapper around both branches, and scope anything inside
  it to the visible branch** (`:visible`, or a container) rather than reaching for `.first()`.
  `PortalOrdersTable.vue` is the shape to copy, with one correction — put the wrapper on the
  non-empty branch, not around the empty state too, or its presence stops meaning "there is a
  list". Row ids inside a `v-for` stay duplicated by design: both branches really do render N
  rows, so a count must scope to what is visible. Mutually exclusive branches may share an id
  without tripping strict mode, but that is not the same as it being safe: a shared id makes
  any assertion about **absence** ambiguous, because it says no element with that id rendered
  rather than which branch stayed away. Where the branches mean different things — a gated and
  an ungated price, say — give them different ids. Ids that appear twice for unrelated reasons:
  `search-input` (header + page), `cart-drawer`, `[role="tabpanel"]` (Reka UI mounts one per
  tab). It does not always fail as a strict-mode error: `isVisible().catch(() => false)` turns
  any locator error into a plain `false`, so an unexpected `false` there means suspect an
  ambiguous locator before missing data.
- **`role="dialog"` is not unique.** `CookieBanner.vue` carries it, so it collides with any sheet
  or filter panel. The consent state is pre-seeded in `playwright.config.ts` so the banner never
  renders — if you add another persistent dialog, expect the same class of collision.
- **Responsive layouts render twice.** `ProductTabs.vue` renders Tabs (`hidden md:block`) _and_ an
  Accordion (`md:hidden`); the header SearchBar is `hidden … lg:flex`. Elements exist in the DOM
  while invisible, so a click waits forever. Branch on which layout is actually visible, or skip
  on the projects where the affordance does not exist (`test.skip(isMobile, …)`).
- **Import `test` from `./fixtures`, not `@playwright/test`.** Its automatic fixtures run for
  every test; on webkit one drops `image/jxl` from library image requests, which Linux WebKit
  decodes for seconds. Lint enforces it outside the preflight and orders projects.
- **Hydration.** Anything driven by a Vue handler needs `waitForHydration(page)` first, or the
  click lands on inert SSR markup and nothing happens.
- **WebKit commits URLs late.** `page.url()` (and `waitForLoadState`) can still report the previous
  path after a navigation has returned 200. Use `page.waitForURL(...)` and assert the same
  condition you waited for — never sample the URL.

### Key patterns

**Dynamic data discovery** — tests don't hardcode slugs or IDs:

```typescript
import { discoverProduct, discoverCategory } from './helpers';

const product = await discoverProduct(page); // Fetches /api/product-lists/products
const category = await discoverCategory(page); // Fetches /api/cms/menu
```

**Hydration wait** — SSR renders HTML immediately but Vue event handlers only attach after hydration. Always call `waitForHydration(page)` before interacting with reactive elements:

```typescript
import { waitForHydration } from './helpers';

await page.goto('/some-page');
await page.waitForLoadState('load');
await waitForHydration(page); // Waits for __vue_app__, then for isHydrating to clear
```

**pressSequentially for v-model** — `fill()` sets values programmatically and may not trigger Vue's watch chain. Use `pressSequentially()` for search inputs and other watched fields:

```typescript
await searchInput.click();
await searchInput.pressSequentially(searchTerm, { delay: 50 });
```

**Retry clicks for hydration-sensitive elements** — hydration mismatch patching can leave event handlers temporarily unattached:

```typescript
for (let attempt = 0; attempt < 3; attempt++) {
  await button.click();
  const opened = await dialog
    .waitFor({ state: 'visible', timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  if (opened) break;
}
```

## Coverage

V8 coverage provider. Reports: HTML (`coverage/index.html`), JSON, terminal text.

| Metric     | Target |
| ---------- | ------ |
| Lines      | 80%    |
| Functions  | 80%    |
| Branches   | 75%    |
| Statements | 80%    |

Excludes: `app/components/ui/**` (shadcn-vue), `*.d.ts`, `node_modules`, `.nuxt`

### Config coverage map

Line coverage says which code ran; it says nothing about which tenant _configuration_ was
exercised. `tests/unit/config-coverage/map.ts` records that separately: one entry per value
a tenant can set, naming the test or tests that cover it, or the reason none does. An entry
names one reference or several — a value's getter and each consumer that branches on it are
separate assertions, and a single slot would force one to overwrite the other. A field added
to `PublicTenantConfig` — or a value of a union field, or one of the three states of an
optional string field — fails `pnpm typecheck` until it has an entry, and `pnpm test`
prints the entries without a test on every run.

A test that asserts what the app does for a particular config value is registered in the map
as part of the same change, with a reference whose `kind` says what it proves: `carrier` (the
value arrives or is returned unchanged), `reader` (a shared mechanism such as `hasFeature`
produces a different result per value) or `consumer` (the code the map names as the value's
consumer does something different). Two questions decide it — would the assertion pass with a
different value, and is the subject the consumer or something between the config and it — and
they are written on the field in `tests/unit/config-coverage/types.ts`. `has-test` means a
`consumer` reference exists; `no-test` means a consumer is named as `file:line` and nothing
asserts it there, whatever carrier or reader references the entry lists. A consumer test that
stubs the reader (`drives: 'reader'`) counts only together with a `reader` reference on the same
cell, and one whose stub binds no key (`drives: 'stub'`) never counts; `map.test.ts` checks that
composition, and the map header explains why it holds. A test
that only carries the value in a fixture is not an assertion about it and stays out. Nothing
detects an unregistered test: no spec declares which config value it covers, so this is an
obligation on the change, not a gate. A full sweep of the suite against the map runs once per
milestone that adds config tests.

## CI/CD Integration

Three workflows run tests; none runs on a schedule, and only the third writes something
nothing deletes — every run leaves carts behind, see
[What a run leaves behind](#what-a-run-leaves-behind).

| Workflow · Job                                                       | Trigger                                       | What                                                                             |
| -------------------------------------------------------------------- | --------------------------------------------- | -------------------------------------------------------------------------------- |
| `ci.yml` · Lint & Type Check                                         | PRs into `main`/`production`, pushes to `dev` | `pnpm lint`, `pnpm format:check`, `pnpm typecheck` (app, `tests/`, `tests/e2e/`) |
| `ci.yml` · Unit & Component                                          | same                                          | `pnpm test:coverage` (full vitest suite)                                         |
| `ci.yml` · E2E · build                                               | PRs only                                      | `pnpm build`, handed to the eight jobs below                                     |
| `ci.yml` · E2E · chromium / Mobile Chrome 1/2, 2/2; webkit 1/4 … 4/4 | PRs only, in parallel after the build         | **Preflight, then that leg's share of the specs on its one project**             |
| `e2e-full.yml` · E2E Suite (manual)                                  | `workflow_dispatch`, any branch               | **Preflight, then every spec on all three projects**                             |
| `e2e-order-placement.yml` · E2E Order Placement (mutating)           | `workflow_dispatch` only, with a tenant name  | **Preflight, then the `orders` project — places one real order**                 |

The Lint & Type Check job also runs `pnpm test:schema` (`vitest.config.schema.ts`): every
GraphQL document the server sends, through the real loader, validated against the live Merchant
API schema. It needs the network, so `pnpm test` leaves it out, and it fails when the schema
cannot be fetched rather than passing unchecked.

`retries` is zero everywhere (`playwright.config.ts`), so a red run in either workflow is a real
failure rather than one that survived three attempts. Both run the production build, so before a
PR run `pnpm test:e2e` locally in dev mode — the one mode nothing else covers; the PR jobs cover
the production build.

All three workflows that start `pnpm preview` (`ci.yml`, `e2e-full.yml`,
`e2e-order-placement.yml`) preload `tests/e2e/preview-keepalive.mjs` through `NODE_OPTIONS`, as
`playwright.config.ts` does for a local `E2E_PROD=1` run. Without it the server closes idle sockets
that Playwright's API client still holds, and a request sent at that moment is reset. Preflight L1
fails when it is missing.

### The PR jobs (`ci.yml`)

**E2E · build** builds the production build once and hands it on as the `e2e-build` artifact: one
tarball of `.output`, because `.output/server/node_modules` holds directory symlinks that a folder
upload would not keep. Then eight jobs start in parallel —
**E2E · chromium 1/2** and **2/2**, **E2E · Mobile Chrome 1/2** and **2/2**, and **E2E · webkit
1/4** to **4/4**, because webkit runs 2 workers where the others run 4. Each unpacks the build, starts its own `pnpm preview` (over https), runs one step per
preflight layer against that server with `E2E_EXTERNAL_SERVER=1` and `--no-deps` —
`Preflight L0 · reachability` … `L4 · session` — and then its leg of its one project:

```
--no-deps --project="Mobile Chrome" <this leg's spec files>   # node tests/e2e/ci-legs.mjs "Mobile Chrome" 1/2
```

On the 4-vCPU runner, 4 workers instead of 2 made chromium 24 % and Mobile Chrome 14 % faster and
webkit 3 % slower, so `playwright.config.ts` runs CI at 4 workers and caps webkit at 2.

**The legs are dealt by time, not by `--shard`.** `--shard` cuts the ordered spec list into equal
test counts, and the slow specs (`cart*`, `checkout`, `configurator*`) sit together alphabetically,
so one shard got far more seconds than the other. `tests/e2e/ci-legs.mjs` deals every spec file,
heaviest first, to the leg with the fewest seconds so far, using the seconds per project and spec in
`tests/e2e/ci-legs.json`; the step passes that leg's files to Playwright as anchored patterns, and
fails when the list is empty, because Playwright with no file arguments runs every spec. A new spec
weighs the table's median until the table is refreshed; a table entry with no spec fails the script.
`tests/unit/e2e-ci-legs.test.ts` holds the script's spec set to the one Playwright collects.

Refresh `ci-legs.json` when a leg drifts well past the others: download a green run's
`playwright-report-*` artifacts and, per project, sum each spec file's test durations. A spec file
still sets the floor of the leg it lands in, which is why the portal specs are four files. Every
leg adds a sign-in, more workers against Geins, and one more of the organization's concurrent jobs.

Each job uploads its own `preview-log-<slug>`, `playwright-report-<slug>` and, when a test
failed or the job was cancelled, `test-results-<slug>`, where `<slug>` is `chromium-1`, `chromium-2`, `mobile-chrome-1`,
`mobile-chrome-2`, or `webkit-1` to `webkit-4`.

**Nothing is uploaded before it is scrubbed.** The repository is public, so anyone signed in to
GitHub can download an artifact, and Playwright writes every typed password into the report's
step titles (`Fill "<value>"`) and into the traces, which also record the session cookies.
`tests/e2e/scrub-artifacts.mjs` replaces every `E2E_PASSWORD*` value and every session token with a
`REDACTED_…` marker at every layer (zip, gzip, `data:…;base64`), then checks again and fails on
anything left or anything it could not open. A job whose scrub fails uploads nothing, the same in
`e2e-full.yml` and `e2e-order-placement.yml`. Test-account passwords follow one rule: at least 24
characters, only `A-Z a-z 0-9`, so no escaping can change how they appear. The repository variable
`E2E_SCRUB_STRICT=1` makes a password that breaks the rule fail the job.

Within a job, a red step stops it at the layer or project that broke and the later steps are
skipped, so the step view names it. Across jobs nothing stops: the matrix runs with
`fail-fast: false`, so a red leg leaves the other seven running to the end, and the
run reports every leg's answer. A red build skips all eight browser jobs; they show as
skipped, not red, and the build job is the red one. The target and account come from repository
variables (`E2E_BASE_URL`, `E2E_EXPECTED_TENANT_ID`) and secrets (`E2E_USERNAME`,
`E2E_PASSWORD`), with the committed defaults when unset.

**Each browser job signs in once, so a run signs in eight times.** Preflight L4 in each job signs
in against that job's own server and writes the session file only that job reads. The login rate
limit (`loginRateLimiter`, 5 per minute per IP) lives in each preview server's own memory, so the
eight sign-ins do not count against one another. The platform's own limit on signing the shared
test account in does apply across legs (`e2e-full.yml`).

A green run is still not evidence that the Geins backend is healthy: the identity layer fails
against an unreachable merchant API (503) or an unregistered hostname, but the specs run
against whatever that API returns.

### The manual run (`e2e-full.yml`)

`workflow_dispatch` only, on any branch: `gh workflow run e2e-full.yml --ref <branch>`.

Same target as the PR jobs — a production build on the runner — with chromium, webkit and the
Mobile Chrome device profile. Each preflight layer and each browser project is its own step, and
wall-clock per project goes to the job summary. This workflow needs no mutation gate, but not
because the suite writes nothing — see [What a run leaves behind](#what-a-run-leaves-behind). It
needs none because the three browser projects cannot collect the one spec that places an order.

Unlike the PR jobs, this run drives all three projects from one job and one sign-in — preflight L4
writes the session, every auth-dependent spec reads that file — and continues past a red project,
because three wall-clock numbers are its deliverable.

### What a run leaves behind

**Every suite run creates about 45 real carts and abandons them.** `cart.spec.ts` builds a cart
in twelve of its tests and `checkout.spec.ts` in three, each test gets a fresh browser context with
no `cart_id` cookie, and nothing empties them afterwards — so that is 15 carts per browser project,
45 across the three. They are real carts on the tenant, they simply have no order and no owner
looking at them.

That is worth knowing before reading the next section: the order spec is not the first thing in this
suite to write to the backend. It is the first to leave something **lasting and visible** — an order
on the account's order list, which five specs read and nothing deletes.

### Placing a real order (`e2e-order-placement.yml`)

The only workflow here that writes to the backend. `workflow_dispatch` only, with one required
input — the **tenant name** — and never on a pull request in any form:

```
gh workflow run e2e-order-placement.yml --ref <branch> -f tenant=<tenant name>
```

It runs the `orders` Playwright project, one step, without `--no-deps` so the five preflight layers
run as project dependencies. Two to three minutes.

**Every run leaves a real order on the test account, and nothing deletes it.** That is the price of
the run, and it is worth knowing in advance rather than discovering. The account holds 26 orders as
of 2026-09-13. Five specs read that list and every one of them picks an order by property rather
than by id, so a new order displaces nothing — the list simply grows. `fetchOrders` reads a fixed
window of it: the oldest twelve, sorted on `createdAt`, because that is where the orders those
specs select on sit and new orders arrive at the other end.

Two structural locks make an accidental order impossible, which is why this can live in an
open-source repository:

1. **The spec has its own project in its own folder** (`tests/e2e/orders/`), which the `chromium`,
   `Mobile Chrome` and `webkit` projects ignore exactly as they ignore `preflight/`. The PR jobs and
   the manual workflow all select projects by name, so none of them can collect it. An invocation
   that names no project — a bare `pnpm test:e2e` — runs every project and does collect it, which
   is what the second lock is for.
2. **`E2E_ALLOW_ORDERS_FOR` carries a tenant name, not a boolean.** This is the lock that matters
   locally, because the first one does not cover a bare `pnpm test:e2e` — see the warning under
   [Commands](#commands). The spec places an order only
   when that value is _exactly equal_ to the tenant `/api/config` resolves for the origin under
   test. So `=1` and `=true` match nothing, and a copied `.env` pointed at another tenant names the
   wrong one. Unset: the spec declares itself out of scope (`mutation-gate`) and the run is green
   having placed nothing. Set but naming a tenant the origin does not resolve to: the test is red,
   still having placed nothing — the flag was set deliberately and names the wrong thing, and
   silence would be a worse answer than showing both tenant names.

The workflow adds a third layer for its own sake: a guard step fails the job on an empty input,
because `required: true` is a check on the dispatch form and a run that reached the spec with no
flag would finish green having done nothing.

One order per run, on chromium, with `retries: 0` restated on the project —
`/api/checkout/create-order` rate-limits order creation to 5 per 60 seconds per IP, and a retry here
would be a second real order. The spec waits up to 120 s for `/api/orders/<publicId>` to answer 200
and records the measured wait; that budget rests on five samples measured 2026-09-13 (5.2 s to
46.7 s, the widest being this spec's own first real run), and exceeding it fails the test with the
number rather than widening the wait.

### The Playwright image

Every e2e job runs in Playwright's own image (`mcr.microsoft.com/playwright:v<version>-noble`),
which carries the browsers and their system libraries, so no job runs `apt-get` or downloads a
browser. Installing them on the runner fetched ~120 MB from Ubuntu's mirror on every job, and on a
slow mirror that alone took 5–10 minutes or failed the job. The app still runs on the Node from
`.nvmrc`, which setup-node puts ahead of the image's own.

The image's browsers only fit the `@playwright/test` of the same version, so the tag is spelled out
in each of the three workflows and `pnpm check:playwright-image` (in the lint job) fails when any of
them differs from the installed version. Bumping Playwright means changing the three tags in the
same commit.

## Gotchas

### Nuxt component name resolution

Nuxt prefixes component names from `ui/` directory with `Ui` (e.g., `Sheet` becomes `UiSheet`). When stubbing in component tests, provide both names:

```typescript
const stubs = {
  Sheet: { template: '<div><slot /></div>' },
  UiSheet: { template: '<div><slot /></div>' }, // Nuxt-prefixed
};
```

### CSP + COOP in E2E

Filter COOP header warnings in E2E console error assertions: the dev server is http, so Chromium
reports the header as ignored. CSP violations are not filtered — they are the class
`theme-colors.spec.ts` guards, and the production build produces none.

### `destr` type coercion

Nuxt's `useCookie` decodes `'true'` to boolean `true` via destr. Use `useCookie<boolean | string | null>` and check both types.

### Preview cookie in server tests

Server tests calling CMS/service functions need:

```typescript
vi.stubGlobal('getPreviewCookie', vi.fn().mockReturnValue(false));
```

## Debugging

```bash
# Run specific test file
pnpm vitest tests/unit/utils.test.ts

# Run tests matching pattern
pnpm vitest -t "should render"

# Verbose output
pnpm vitest --reporter=verbose

# Debug Playwright
pnpm exec playwright test tests/e2e/app.spec.ts --debug
```

## Resources

- [Vitest Documentation](https://vitest.dev/)
- [Vue Test Utils Guide](https://test-utils.vuejs.org/)
- [Playwright Documentation](https://playwright.dev/)
- [Nuxt Testing Documentation](https://nuxt.com/docs/getting-started/testing)
