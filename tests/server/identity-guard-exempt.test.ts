import { describe, it, expect, vi } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

vi.stubGlobal('getCookie', () => undefined);
const { IDENTITY_GUARD_EXEMPT } =
  await import('../../server/utils/page-identity');

const ROOT = resolve(import.meta.dirname, '../..');
const API = join(ROOT, 'server/api');
/** A write handler, or one that answers any method (a catch-all). */
const WRITE = /(\.(post|put|patch|delete))?\.ts$/;
const READ_ONLY = /\.(get|head)\.ts$/;
/** What hands out, or reads, the user token of a request. */
const READS_SESSION =
  /\b(getSessionToken|sessionTokenOrRefuse|requireAuth|optionalAuth|buildRequestContext|sessionForFeature|requireOwnSignIn|requireSalesRep)\b/;
/** Exempt by decision, whatever they read: they change the session on purpose. */
const EXEMPT_BY_DECISION = [
  '/api/auth/',
  '/api/sales-rep/session',
  '/api/sales-rep/own-company',
  '/api/internal/',
];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

function routeOf(file: string): string {
  return `/api/${relative(API, file)
    .replaceAll('\\', '/')
    .replace(WRITE, '')
    .replace(/\/index$/, '')}`;
}

/** The route's own text and that of the services it imports. */
function textOf(file: string): string {
  const own = readFileSync(file, 'utf8');
  const services = [...own.matchAll(/from '(\.[^']*\/services\/[^']+)'/g)].map(
    ([, path]) => readFileSync(`${resolve(dirname(file), path!)}.ts`, 'utf8'),
  );
  return [own, ...services].join('\n');
}

const writes = files(API)
  .filter((file) => !READ_ONLY.test(file))
  .map((file) => ({ file, route: routeOf(file) }));
const exempt = (route: string) =>
  IDENTITY_GUARD_EXEMPT.some((prefix) => route.startsWith(prefix));

describe('the identity guard covers every write that reads the session', () => {
  it('finds the write routes', () => {
    expect(writes.length).toBeGreaterThan(40);
  });

  it.each([...IDENTITY_GUARD_EXEMPT])(
    'the exempt prefix %s still names a write route',
    (prefix) => {
      expect(writes.some(({ route }) => route.startsWith(prefix))).toBe(true);
    },
  );

  it('exempts no write that reads the session, beyond those exempt by decision', () => {
    const wrong = writes
      .filter(({ route }) => exempt(route))
      .filter(
        ({ route }) => !EXEMPT_BY_DECISION.some((p) => route.startsWith(p)),
      )
      .filter(({ file }) => READS_SESSION.test(textOf(file)))
      .map(({ route }) => route);
    expect(wrong).toEqual([]);
  });

  it.each([
    ['/api/products/[alias]/reviews', false],
    ['/api/products/monitor-availability', false],
    ['/api/user/change-password', false],
    ['/api/configurations/[id]/renew', false],
    ['/api/newsletter/subscribe', true],
    ['/api/sales-rep/own-company', true],
  ])('settles %s as exempt: %s', (route, isExempt) => {
    expect(writes.some((write) => write.route === route)).toBe(true);
    expect(exempt(route)).toBe(isExempt);
  });
});
