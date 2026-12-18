import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { COOKIE_NAMES } from '../../shared/constants/storage';
import {
  AUTH_COOKIES,
  MIN_TOKEN_LENGTH,
  main,
  scrub,
  verify,
} from '../e2e/scrub-artifacts.mjs';

/**
 * Secrets out of uploaded e2e artifacts: passwords and session tokens are
 * replaced at every layer (zip, gzip, data:…;base64), the rest stays byte for
 * byte, and verify fails on anything left or anything it could not open.
 *
 * Fixture zips are built and read with the system zip tools, so a bug in the
 * script's own zip code cannot hide behind a matching one here.
 */

// Quote, space and the characters encodeURIComponent and URLSearchParams
// disagree on, so every escaped form differs from the raw value.
const PASSWORD = `Fake"pw! it's (x)*~ 7`;
const LONG_PASSWORD = `Long"pw! it's (x)*~ 0123456789`;
const JWT =
  'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlLWJ1eWVyIiwiZXhwIjoxfQ.c2lnbmF0dXJlLW9mLWEtZmFrZS10b2tlbg';
const REFRESH = 'opaqueFakeRefreshToken0123456789abcdefXYZ';
const BEARER = 'FakeBearerValue0123456789abcdef';
const ENV = { E2E_PASSWORD_Z: PASSWORD };

const urlSearchParams = (v: string) =>
  new URLSearchParams({ p: v }).toString().slice(2);
const lowerHex = (v: string) =>
  v.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase());
const json = (v: string) => JSON.stringify(v).slice(1, -1);

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'scrub-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function write(path: string, content: string | Buffer) {
  const full = join(dir, path);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content);
  return full;
}

/**
 * The system zip tools: Info-ZIP zip/unzip where both are on the PATH (Linux,
 * CI), otherwise Windows' own bsdtar, which reads and writes zips and has no
 * code in common with the script either.
 */
const infoZip = ['zip', 'unzip'].every(
  (tool) => !spawnSync(tool, ['-v'], { stdio: 'ignore' }).error,
);
const bsdtar = join(
  process.env.SystemRoot ?? 'C:\\Windows',
  'System32',
  'tar.exe',
);
if (!infoZip && process.platform !== 'win32') {
  throw new Error('these tests need zip and unzip on the PATH');
}

/** Zips `files` with the system zip, as zip64 or encrypted on request. */
function zipOf(
  files: Record<string, string | Buffer>,
  { zip64 = false, password }: { zip64?: boolean; password?: string } = {},
) {
  const src = mkdtempSync(join(tmpdir(), 'scrub-src-'));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(src, name, '..'), { recursive: true });
    writeFileSync(join(src, name), content);
  }
  const out = join(src, '..', `${basename(src)}.zip`);
  if (infoZip) {
    const flags = [
      ...(zip64 ? ['-fz'] : []),
      ...(password ? ['-P', password] : []),
    ];
    execFileSync('zip', ['-q', '-r', '-X', ...flags, out, '.'], { cwd: src });
  } else {
    const options = [
      ...(zip64 ? ['--options', 'zip:zip64'] : []),
      ...(password
        ? ['--options', 'zip:encryption=zipcrypt', '--passphrase', password]
        : []),
    ];
    execFileSync(
      bsdtar,
      ['--format', 'zip', ...options, '-cf', out, ...readdirSync(src)],
      { cwd: src },
    );
  }
  const bytes = readFileSync(out);
  rmSync(src, { recursive: true, force: true });
  rmSync(out, { force: true });
  return bytes;
}

/** One entry of a zip, read with the system unzip. */
function entry(zip: Buffer, name: string): Buffer {
  const path = join(dir, `read-${Math.random().toString(36).slice(2)}.zip`);
  writeFileSync(path, zip);
  try {
    return infoZip
      ? execFileSync('unzip', ['-p', path, name], { maxBuffer: 1 << 26 })
      : execFileSync(bsdtar, ['-xOf', path, name], { maxBuffer: 1 << 26 });
  } finally {
    rmSync(path, { force: true });
  }
}

/** Whether the system unzip can read every entry and its checksum. */
function lists(zip: Buffer): boolean {
  const path = join(dir, `list-${Math.random().toString(36).slice(2)}.zip`);
  writeFileSync(path, zip);
  try {
    if (infoZip) execFileSync('unzip', ['-tq', path], { stdio: 'ignore' });
    else execFileSync(bsdtar, ['-xOf', path], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  } finally {
    rmSync(path, { force: true });
  }
}

const SECRETS = [
  PASSWORD,
  json(PASSWORD),
  json(json(PASSWORD)),
  encodeURIComponent(PASSWORD),
  lowerHex(encodeURIComponent(PASSWORD)),
  urlSearchParams(PASSWORD),
  lowerHex(urlSearchParams(PASSWORD)),
  JWT,
  REFRESH,
  BEARER,
];
function expectNoSecret(text: string | Buffer) {
  const s = text.toString();
  for (const secret of SECRETS) expect(s.includes(secret)).toBe(false);
}

function traceFixture() {
  const fill = JSON.stringify({
    type: 'before',
    method: 'fill',
    title: `Fill "${PASSWORD}"`,
    params: { selector: '[data-testid="login-password"]', value: PASSWORD },
  });
  const network = [
    JSON.stringify({
      type: 'resource-snapshot',
      snapshot: {
        request: {
          postData: { text: JSON.stringify({ password: PASSWORD }) },
          headers: [{ name: 'authorization', value: `Bearer ${BEARER}` }],
        },
        response: {
          headers: [
            {
              name: 'set-cookie',
              value: `auth_token=${JWT}; Path=/; HttpOnly`,
            },
            {
              name: 'set-cookie',
              value: `refresh_token=${REFRESH}; Path=/; HttpOnly`,
            },
            { name: 'set-cookie', value: 'sales_rep_session=; Max-Age=0' },
          ],
          cookies: [
            { name: 'auth_token', value: JWT },
            { name: 'refresh_token', value: REFRESH },
            { name: 'auth_token', value: '' },
          ],
        },
      },
    }),
    JSON.stringify({ cookie: 'auth_token=; refresh_token=' }),
  ].join('\n');
  // The password two layers down: a zip inside the trace holding a
  // data:…;base64 zip.
  const deepest = zipOf({ 'secret.txt': `password: ${PASSWORD}` });
  const nested = zipOf({
    'inner.txt': `x = "data:application/zip;base64,${deepest.toString('base64')}";`,
  });
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]),
    Buffer.from('no secret in here'),
  ]);
  return {
    files: {
      'test.trace': fill,
      '1-trace.network': network,
      'resources/body.json': JSON.stringify({ password: PASSWORD }),
      'resources/form.txt': `password=${urlSearchParams(PASSWORD)}&other=${lowerHex(urlSearchParams(PASSWORD))}`,
      'resources/uri.txt': `${encodeURIComponent(PASSWORD)} ${lowerHex(encodeURIComponent(PASSWORD))}`,
      'resources/double.json': JSON.stringify({
        text: JSON.stringify({ password: PASSWORD }),
      }),
      'resources/image.png': png,
      'nested.zip': nested,
    },
    png,
  };
}

describe('scrub-artifacts', () => {
  it('knows every auth cookie the server sets', () => {
    expect([...AUTH_COOKIES].sort()).toEqual(
      [
        COOKIE_NAMES.AUTH_TOKEN,
        COOKIE_NAMES.REFRESH_TOKEN,
        COOKIE_NAMES.SALES_REP_SESSION,
        COOKIE_NAMES.CMS_PREVIEW_TOKEN,
      ].sort(),
    );
  });

  it('removes the password from error-context.md and keeps the rest', () => {
    const before = `- textbox "Lösenord" [disabled]: ${PASSWORD}\n- button "Logga in"\n`;
    const path = write('test-results/a/error-context.md', before);
    const result = scrub([join(dir, 'test-results')], ENV);
    expect(result.problems).toEqual([]);
    expect(readFileSync(path, 'utf8')).toBe(
      before.replace(PASSWORD, 'REDACTED_E2E_PASSWORD_Z'),
    );
    expect(verify([join(dir, 'test-results')], ENV, result.tokens)).toEqual([]);
  });

  it('removes passwords and tokens at every layer of a trace, the rest intact', () => {
    const { files, png } = traceFixture();
    const path = write('test-results/a/trace.zip', zipOf(files));
    const result = scrub([join(dir, 'test-results')], ENV);
    expect(result.problems).toEqual([]);

    const zip = readFileSync(path);
    expect(lists(zip)).toBe(true);
    for (const name of Object.keys(files).filter((n) => n !== 'nested.zip')) {
      expectNoSecret(entry(zip, name));
    }
    // Binary entries are never edited.
    expect(entry(zip, 'resources/image.png').equals(png)).toBe(true);
    // Text around the values survives, and JSON still parses.
    const trace = JSON.parse(entry(zip, 'test.trace').toString());
    expect(trace.params.selector).toBe('[data-testid="login-password"]');
    expect(trace.params.value).toBe('REDACTED_E2E_PASSWORD_Z');
    expect(trace.title).toBe('Fill "REDACTED_E2E_PASSWORD_Z"');
    JSON.parse(entry(zip, 'resources/double.json').toString());

    // One token, one marker, wherever it appears.
    const network = entry(zip, '1-trace.network').toString();
    const [header] = /auth_token=(REDACTED_[a-z_]+_\d+)/.exec(network) ?? [];
    expect(header).toBeDefined();
    const marker = header!.slice('auth_token='.length);
    expect(network).toContain(`{"name":"auth_token","value":"${marker}"}`);
    // Cleared cookies stay empty.
    expect(network).toContain('sales_rep_session=; Max-Age=0');
    expect(network).toContain('{"name":"auth_token","value":""}');
    expect(network).toContain('auth_token=; refresh_token=');

    // Two layers down: zip → data:…;base64 zip → entry.
    const inner = entry(entry(zip, 'nested.zip'), 'inner.txt').toString();
    const b64 = /base64,([A-Za-z0-9+/=]+)/.exec(inner)![1]!;
    const deepest = Buffer.from(b64, 'base64');
    expect(lists(deepest)).toBe(true);
    expect(entry(deepest, 'secret.txt').toString()).toBe(
      'password: REDACTED_E2E_PASSWORD_Z',
    );

    expect(result.counts.E2E_PASSWORD_Z).toBeGreaterThan(0);
    expect(verify([join(dir, 'test-results')], ENV, result.tokens)).toEqual([]);
  });

  it('opens the report’s embedded zip and leaves the report app’s own data: code alone', () => {
    const report = zipOf({
      'report.json': JSON.stringify({
        tests: [{ results: [{ steps: [{ title: `Fill "${PASSWORD}"` }] }] }],
      }),
    });
    const appCode =
      'function u(x,t){return"data:"+x+";base64,"+t}' +
      'const i="data:image/svg+xml;base64,"+btoa(s);';
    const html =
      `<script>${appCode}</script>` +
      `<script>window.playwrightReportBase64 = "data:application/zip;base64,${report.toString('base64')}";</script>`;
    const path = write('playwright-report/index.html', html);

    const result = scrub([join(dir, 'playwright-report')], ENV);
    expect(result.problems).toEqual([]);
    const after = readFileSync(path, 'utf8');
    expect(after.startsWith(`<script>${appCode}</script>`)).toBe(true);
    const b64 = /zip;base64,([A-Za-z0-9+/=]+)/.exec(after)![1]!;
    const json = entry(Buffer.from(b64, 'base64'), 'report.json').toString();
    expect(JSON.parse(json).tests[0].results[0].steps[0].title).toBe(
      'Fill "REDACTED_E2E_PASSWORD_Z"',
    );
    expect(
      verify([join(dir, 'playwright-report')], ENV, result.tokens),
    ).toEqual([]);
  });

  it('opens gzip and gzips it back', () => {
    const path = write(
      'test-results/log.gz',
      gzipSync(`refresh_token=${REFRESH}; Path=/`),
    );
    expect(scrub([path], {}).problems).toEqual([]);
    const text = gunzipSync(readFileSync(path)).toString();
    expectNoSecret(text);
    expect(text).toMatch(/^refresh_token=REDACTED_cookie_\d+; Path=\/$/);
  });

  it('scrubs tokens when no password is configured', () => {
    const path = write('preview.log', `Bearer ${BEARER} and ${JWT}`);
    expect(scrub([path], {}).problems).toEqual([]);
    expectNoSecret(readFileSync(path));
  });

  it('treats a path that does not exist as nothing to scrub', () => {
    const lines: string[] = [];
    expect(
      main([join(dir, 'test-results'), join(dir, 'preview.log')], ENV, (l) =>
        lines.push(l),
      ),
    ).toBe(0);
  });

  describe('the length rule (at least 24 characters, any characters)', () => {
    it('accepts a long password with any characters, without a warning', () => {
      const path = write('preview.log', `x ${LONG_PASSWORD} y`);
      const result = scrub([path], { E2E_PASSWORD: LONG_PASSWORD });
      expect(result.problems).toEqual([]);
      expect(result.warnings).toEqual([]);
      expect(readFileSync(path, 'utf8')).toBe('x REDACTED_E2E_PASSWORD y');
    });

    it('warns on a shorter password, scrubs it and still passes', () => {
      const path = write('preview.log', PASSWORD);
      const lines: string[] = [];
      expect(main([path], ENV, (l) => lines.push(l))).toBe(0);
      expect(readFileSync(path, 'utf8')).toBe('REDACTED_E2E_PASSWORD_Z');
      const warnings = lines.filter((l) => l.startsWith('::warning::'));
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('E2E_PASSWORD_Z');
    });

    it('ignores E2E_SCRUB_STRICT: a short password stays a warning', () => {
      const result = scrub([], { ...ENV, E2E_SCRUB_STRICT: '1' });
      expect(result.problems).toEqual([]);
      expect(result.warnings.join('\n')).toContain('E2E_PASSWORD_Z');
    });

    it('fails on a password too short to scrub safely', () => {
      const result = scrub([], { E2E_PASSWORD_Y: 'Abc123' });
      expect(result.problems.join('\n')).toContain('E2E_PASSWORD_Y');
    });
  });

  describe('verify fails on what it cannot vouch for', () => {
    function failsOn(content: string | Buffer, name = 'thing') {
      const path = write(`out/${name}`, content);
      expect(verify([join(dir, 'out')], ENV, new Map())).not.toEqual([]);
      expect(main([join(dir, 'out')], ENV, () => {})).toBe(1);
      return path;
    }

    it('a password inside a binary', () => {
      failsOn(
        Buffer.concat([Buffer.from([0, 1, 2, 0]), Buffer.from(PASSWORD)]),
      );
    });

    it('gzip magic it cannot open', () => {
      failsOn(Buffer.from([0x1f, 0x8b, 0x08, 0x00, 1, 2, 3, 4, 5, 6, 7]));
    });

    it('zlib magic it cannot open', () => {
      failsOn(Buffer.from([0x78, 0x9c, 0xff, 0xff, 0xff, 0x00, 0x01]));
    });

    it('a zip it cannot list', () => {
      const zip = zipOf({ 'a.txt': 'hello world' });
      failsOn(zip.subarray(0, zip.length - 10), 'broken.zip');
    });

    it('a zip64 archive', () => {
      failsOn(zipOf({ 'a.txt': 'hello world' }, { zip64: true }), 'big.zip');
    });

    it('an encrypted zip', () => {
      failsOn(
        zipOf({ 'a.txt': 'hello world' }, { password: 'pw' }),
        'locked.zip',
      );
    });

    it('a data:…;base64 run that does not decode to itself', () => {
      failsOn(`src="data:application/zip;base64,QUJDREVGR0hJSktMTU5PUFFSa"`);
    });

    it('a token value the scrub collected, wherever it reappears', () => {
      const path = write('out/later.txt', `seen ${REFRESH} again`);
      const tokens = new Map([[REFRESH, 'REDACTED_cookie_1']]);
      expect(verify([path], {}, tokens)).not.toEqual([]);
    });

    it('a fresh auth cookie, bearer or JWT, but not an empty cookie', () => {
      const clean = write('out/clean.txt', 'auth_token=; sales_rep_session=');
      expect(verify([clean], {}, new Map())).toEqual([]);
      for (const text of [
        `refresh_token=${REFRESH}`,
        `{"name":"auth_token","value":"${'x'.repeat(MIN_TOKEN_LENGTH)}"}`,
        `Authorization: Bearer ${BEARER}`,
        JWT,
      ]) {
        const path = write('out/fresh.txt', text);
        expect(verify([path], {}, new Map())).not.toEqual([]);
      }
    });
  });

  it('never prints a secret', () => {
    const { files } = traceFixture();
    write('test-results/a/trace.zip', zipOf(files));
    write('out/bin', Buffer.concat([Buffer.from([0]), Buffer.from(PASSWORD)]));
    const lines: string[] = [];
    main([join(dir, 'test-results'), join(dir, 'out')], ENV, (l) =>
      lines.push(l),
    );
    expect(lines.length).toBeGreaterThan(0);
    expectNoSecret(lines.join('\n'));
    expect(existsSync(join(dir, 'test-results/a/trace.zip'))).toBe(true);
  });
});
