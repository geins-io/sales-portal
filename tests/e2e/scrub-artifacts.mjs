import { lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  crc32,
  deflateRawSync,
  deflateSync,
  gunzipSync,
  gzipSync,
  inflateRawSync,
  inflateSync,
} from 'node:zlib';

/**
 * Removes the test accounts' passwords and session tokens from e2e artifacts
 * before CI uploads them, then checks that nothing is left.
 *
 *   node tests/e2e/scrub-artifacts.mjs <path>...
 *
 * The repository is public, so anyone signed in to GitHub can download an
 * artifact. Playwright writes a typed password into the HTML report's step
 * titles (`Fill "<value>"`) for every test, passed or not, and into the trace
 * (action params, DOM snapshots, request bodies) and `error-context.md` of a
 * failed one; the trace's network log also holds the auth cookies. Playwright
 * has no option that redacts a value, so this runs between the tests and the
 * upload. It edits the files in place and exits 1 when anything is left or
 * could not be inspected; the workflows upload only after it exits 0. A path
 * that does not exist is nothing to scrub.
 *
 * Alphabet rule for test-account passwords: at least 24 characters, only
 * [A-Za-z0-9]. Every text escape (JSON, YAML, HTML, URL encoding) leaves such
 * a value unchanged, so its raw form is the only one there is to find. With
 * E2E_SCRUB_STRICT=1 a configured password that breaks the rule fails the
 * run; without it, the composed escaped forms are scrubbed as well.
 *
 * Layers are opened at every depth: zip (by its magic, not its name), gzip,
 * zlib, and `data:…;base64,` runs. Only text is edited; a binary that holds a
 * secret fails the check instead. The zip code is our own because the
 * Playwright image has no zip or unzip.
 *
 * Prints variable names, token kinds, paths and counts, never a value.
 */

/** Auth cookies the server sets (shared/constants/storage.ts COOKIE_NAMES). */
export const AUTH_COOKIES = [
  'auth_token',
  'refresh_token',
  'sales_rep_session',
  'cms_preview_token',
];

/**
 * Shorter cookie and bearer values are not tokens: a cleared cookie is empty,
 * and real tokens are far longer.
 */
export const MIN_TOKEN_LENGTH = 16;

export const MIN_PASSWORD_LENGTH = 24;

/** A password shorter than this would match ordinary text. */
const MIN_SCRUBBABLE_PASSWORD = 8;

/** A data: payload shorter than this is code or an empty literal, not a layer. */
const MIN_BASE64_RUN = 16;

const MARKER = /^REDACTED_[A-Za-z0-9_]+$/;

const NAMES = AUTH_COOKIES.join('|');
const COOKIE_PAIR = new RegExp(
  `(?<![\\w-])(?:${NAMES})=([^;\\s"'\\\\,&]*)`,
  'g',
);
// Also matches inside a JSON string that is itself JSON-escaped.
const COOKIE_OBJECT = new RegExp(
  `\\\\*"name\\\\*"\\s*:\\s*\\\\*"(?:${NAMES})\\\\*"\\s*,\\s*\\\\*"value\\\\*"\\s*:\\s*\\\\*"([^"\\\\]*)`,
  'g',
);
const BEARER = /\bbearer\s+([A-Za-z0-9._~+/=-]+)/gi;
const JWT = /eyJ[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]*/g;
const DATA_BASE64 =
  /data:[^;,"'\s]*(?:;[^;,"'\s]+)*?;base64,([A-Za-z0-9+/]*={0,2})/g;

// --- Secrets -----------------------------------------------------------------

function passwordsFrom(env) {
  const strict = env.E2E_SCRUB_STRICT === '1';
  const passwords = [];
  const problems = [];
  const warnings = [];
  for (const [name, value] of Object.entries(env)) {
    if (!name.startsWith('E2E_PASSWORD') || !value) continue;
    const follows =
      value.length >= MIN_PASSWORD_LENGTH && /^[A-Za-z0-9]+$/.test(value);
    if (!follows) {
      const breach = `${name} breaks the alphabet rule (at least ${MIN_PASSWORD_LENGTH} characters, only A-Z a-z 0-9)`;
      (strict ? problems : warnings).push(breach);
    }
    if (value.length < MIN_SCRUBBABLE_PASSWORD) {
      problems.push(`${name} is too short to scrub safely`);
      continue;
    }
    passwords.push({ name, value });
  }
  return { passwords, problems, warnings };
}

const lowerHex = (s) => s.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase());
const jsonEscaped = (s) => JSON.stringify(s).slice(1, -1);

/** Every text form a value can take in an artifact. */
function formsOf(value) {
  const uri = encodeURIComponent(value);
  const uriStrict = uri.replace(
    /[!'()*~]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  const form = new URLSearchParams({ v: value }).toString().slice(2);
  const forms = [
    value,
    jsonEscaped(value),
    jsonEscaped(jsonEscaped(value)),
    value.replaceAll("'", "''"),
    value
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;'),
    value.replaceAll('&', '&amp;').replaceAll("'", '&#x27;'),
  ];
  for (const encoded of [uri, uriStrict, form]) {
    forms.push(encoded, lowerHex(encoded));
  }
  try {
    forms.push(decodeURIComponent(value));
  } catch {
    // Not URL-encoded; nothing to decode.
  }
  return [...new Set(forms)].filter((f) => f.length > 0);
}

/** [needle, marker, name] for every form of every secret, longest first. */
function needlesFor(passwords, tokens) {
  const needles = [];
  for (const { name, value } of passwords) {
    for (const f of formsOf(value)) needles.push([f, `REDACTED_${name}`, name]);
  }
  for (const [value, marker] of tokens) {
    const kind = marker.replace(/^REDACTED_|_\d+$/g, '');
    for (const f of formsOf(value)) {
      if (f.length >= MIN_TOKEN_LENGTH) needles.push([f, marker, kind]);
    }
  }
  return needles.sort((a, b) => b[0].length - a[0].length);
}

function tokenMatches(text) {
  const found = [];
  for (const re of [COOKIE_PAIR, COOKIE_OBJECT]) {
    for (const m of text.matchAll(re)) found.push(['cookie', m[1]]);
  }
  for (const m of text.matchAll(BEARER)) found.push(['bearer', m[1]]);
  for (const m of text.matchAll(JWT)) found.push(['jwt', m[0]]);
  return found.filter(
    ([, v]) => v.length >= MIN_TOKEN_LENGTH && !MARKER.test(v),
  );
}

// --- Layers --------------------------------------------------------------------

function isZip(buf) {
  if (buf.length < 4) return false;
  const sig = buf.readUInt32LE(0);
  return sig === 0x04034b50 || sig === 0x06054b50;
}

function isZlib(buf) {
  return (
    buf.length >= 2 &&
    buf[0] === 0x78 &&
    [0x01, 0x5e, 0x9c, 0xda].includes(buf[1])
  );
}

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
function asText(buf) {
  if (buf.includes(0)) return undefined;
  try {
    return decoder.decode(buf);
  } catch {
    return undefined;
  }
}

/**
 * Walks one buffer through every layer. `ctx.text(text, label)` returns the
 * text to keep, `ctx.binary(buf, label)` sees what is never edited, and
 * `ctx.problem(reason, label)` hears about a layer that could not be opened.
 * Returns the same buffer when nothing changed.
 */
function walk(buf, label, ctx) {
  if (isZip(buf)) {
    let entries;
    try {
      entries = readZip(buf);
    } catch (error) {
      ctx.problem(`zip it cannot list (${error.message})`, label);
      return buf;
    }
    let changed = false;
    for (const entry of entries) {
      if (entry.directory) continue;
      const out = walk(entry.data, `${label}!${entry.name}`, ctx);
      if (out !== entry.data) {
        entry.data = out;
        changed = true;
      }
    }
    return changed ? writeZip(entries) : buf;
  }
  if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
    let inner;
    try {
      inner = gunzipSync(buf);
    } catch {
      ctx.problem('gzip it cannot open', label);
      return buf;
    }
    const out = walk(inner, `${label}#gzip`, ctx);
    return out === inner ? buf : gzipSync(out);
  }
  const text = asText(buf);
  if (isZlib(buf)) {
    let inner;
    try {
      inner = inflateSync(buf);
    } catch {
      inner = undefined;
    }
    if (inner) {
      const out = walk(inner, `${label}#zlib`, ctx);
      return out === inner ? buf : deflateSync(out);
    }
    // "x^" can start ordinary text; real zlib data never decodes as text.
    if (text === undefined) {
      ctx.problem('zlib data it cannot open', label);
      return buf;
    }
  }
  if (text === undefined) {
    ctx.binary(buf, label);
    return buf;
  }
  const out = mapText(text, label, ctx);
  return out === text ? buf : Buffer.from(out, 'utf8');
}

/** Text with its data:…;base64 layers opened; only the text between is edited. */
function mapText(text, label, ctx) {
  let out = '';
  let last = 0;
  let changed = false;
  for (const m of text.matchAll(DATA_BASE64)) {
    const run = m[1];
    if (run.length < MIN_BASE64_RUN) continue;
    const decoded = Buffer.from(run, 'base64');
    const again = decoded.toString('base64');
    const padded = run.endsWith('=');
    if (again !== run && (padded || again.replace(/=+$/, '') !== run)) {
      ctx.problem('data:…;base64 it cannot decode', label);
      continue;
    }
    const runStart = m.index + m[0].length - run.length;
    const segment = text.slice(last, runStart);
    const kept = ctx.text(segment, label);
    const inner = walk(decoded, `${label}#base64`, ctx);
    let encoded = run;
    if (inner !== decoded) {
      encoded = inner.toString('base64');
      if (!padded) encoded = encoded.replace(/=+$/, '');
    }
    out += kept + encoded;
    changed ||= kept !== segment || encoded !== run;
    last = runStart + run.length;
  }
  const tail = text.slice(last);
  const keptTail = ctx.text(tail, label);
  if (!changed && keptTail === tail) return text;
  return out + keptTail;
}

// --- Zip -----------------------------------------------------------------------

function readZip(buf) {
  let end = -1;
  const floor = Math.max(0, buf.length - 22 - 0xffff);
  for (let i = buf.length - 22; i >= floor; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error('no end record');
  if (end >= 20 && buf.readUInt32LE(end - 20) === 0x07064b50) {
    throw new Error('zip64');
  }
  const count = buf.readUInt16LE(end + 10);
  const offset = buf.readUInt32LE(end + 16);
  if (count === 0xffff || offset === 0xffffffff) throw new Error('zip64');
  const entries = [];
  let p = offset;
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) {
      throw new Error('bad central directory');
    }
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const size = buf.readUInt32LE(p + 20);
    const length = buf.readUInt32LE(p + 24);
    const nameLength = buf.readUInt16LE(p + 28);
    const local = buf.readUInt32LE(p + 42);
    const nameBytes = Buffer.from(buf.subarray(p + 46, p + 46 + nameLength));
    if (flags & 0x1) throw new Error('encrypted');
    if ([size, length, local].includes(0xffffffff)) throw new Error('zip64');
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) {
      throw new Error('bad local header');
    }
    const start =
      local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + size);
    if (raw.length !== size) throw new Error('truncated');
    let data;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) data = inflateRawSync(raw);
    else throw new Error(`compression method ${method}`);
    if (data.length !== length || crc32(data) >>> 0 !== crc) {
      throw new Error('checksum');
    }
    const name = nameBytes.toString(flags & 0x800 ? 'utf8' : 'latin1');
    entries.push({
      name,
      nameBytes,
      directory: name.endsWith('/'),
      utf8: flags & 0x800,
      madeBy: buf.readUInt16LE(p + 4),
      time: buf.readUInt16LE(p + 12),
      date: buf.readUInt16LE(p + 14),
      external: buf.readUInt32LE(p + 38),
      data,
    });
    p += 46 + nameLength + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return entries;
}

function writeZip(entries) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const method = e.data.length === 0 ? 0 : 8;
    const body = method === 0 ? e.data : deflateRawSync(e.data);
    const crc = crc32(e.data) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(e.utf8, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(e.time, 10);
    local.writeUInt16LE(e.date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(e.nameBytes.length, 26);
    parts.push(local, e.nameBytes, body);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(e.madeBy, 4);
    head.writeUInt16LE(20, 6);
    head.writeUInt16LE(e.utf8, 8);
    head.writeUInt16LE(method, 10);
    head.writeUInt16LE(e.time, 12);
    head.writeUInt16LE(e.date, 14);
    head.writeUInt32LE(crc, 16);
    head.writeUInt32LE(body.length, 20);
    head.writeUInt32LE(e.data.length, 24);
    head.writeUInt16LE(e.nameBytes.length, 28);
    head.writeUInt32LE(e.external, 38);
    head.writeUInt32LE(offset, 42);
    central.push(head, e.nameBytes);
    offset += 30 + e.nameBytes.length + body.length;
  }
  const directory = Buffer.concat(central);
  if (entries.length >= 0xffff || offset + directory.length >= 0xffffffff) {
    throw new Error('too large for a zip without zip64');
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

// --- Files ---------------------------------------------------------------------

function listFiles(paths, problems) {
  const files = [];
  const visit = (path) => {
    let stat;
    try {
      stat = lstatSync(path);
    } catch (error) {
      if (error.code === 'ENOENT') return;
      throw error;
    }
    if (stat.isDirectory()) {
      for (const name of readdirSync(path).sort()) visit(join(path, name));
    } else if (stat.isFile()) {
      files.push(path);
    } else {
      problems.push(`skipped, not a regular file: ${path}`);
    }
  };
  for (const path of paths) visit(path);
  return files;
}

// --- Scrub and verify ----------------------------------------------------------

/**
 * Replaces every password form and every session token in `paths`, in place.
 * Tokens are collected over all files first, so a token is replaced wherever
 * it appears, labelled or not, and keeps one marker throughout.
 */
export function scrub(paths, env) {
  const { passwords, problems, warnings } = passwordsFrom(env);
  const files = listFiles(paths, problems);
  const tokens = new Map();
  const collect = {
    text(text) {
      for (const [kind, value] of tokenMatches(text)) {
        if (!tokens.has(value)) {
          tokens.set(value, `REDACTED_${kind}_${tokens.size + 1}`);
        }
      }
      return text;
    },
    binary() {},
    problem() {},
  };
  for (const file of files) walk(readFileSync(file), file, collect);

  const needles = needlesFor(passwords, tokens);
  /** @type {Record<string, number>} */
  const counts = {};
  const replace = {
    text(text) {
      let out = text;
      for (const [needle, marker, name] of needles) {
        if (!out.includes(needle)) continue;
        const pieces = out.split(needle);
        counts[name] = (counts[name] ?? 0) + pieces.length - 1;
        out = pieces.join(marker);
      }
      return out;
    },
    binary() {},
    problem(reason, label) {
      problems.push(`${reason}: ${label}`);
    },
  };
  for (const file of files) {
    const buf = readFileSync(file);
    const out = walk(buf, file, replace);
    if (out !== buf) writeFileSync(file, out);
  }
  return { problems, warnings, counts, tokens, files: files.length };
}

/**
 * Reads `paths` again from disk and lists what is left: any form of a
 * password or of a token `scrub` collected, a fresh auth cookie, bearer or
 * JWT, a secret inside a binary, and any layer or file it could not open.
 */
export function verify(paths, env, tokens) {
  const problems = [];
  const needles = needlesFor(passwordsFrom(env).passwords, tokens);
  const ctx = {
    text(text, label) {
      for (const [needle, , name] of needles) {
        if (text.includes(needle)) problems.push(`${name} left: ${label}`);
      }
      for (const [kind] of tokenMatches(text)) {
        problems.push(`${kind} left: ${label}`);
      }
      return text;
    },
    binary(buf, label) {
      for (const [needle, , name] of needles) {
        if (buf.includes(needle)) {
          problems.push(`${name} inside a binary: ${label}`);
        }
      }
      if (tokenMatches(buf.toString('latin1')).length > 0) {
        problems.push(`token inside a binary: ${label}`);
      }
    },
    problem(reason, label) {
      problems.push(`${reason}: ${label}`);
    },
  };
  for (const file of listFiles(paths, problems)) {
    walk(readFileSync(file), file, ctx);
  }
  return [...new Set(problems)];
}

export function main(paths, env, log = console.log) {
  const result = scrub(paths, env);
  if (result.files === 0) log(`nothing to scrub in ${paths.join(' ')}`);
  for (const warning of result.warnings) log(`::warning::${warning}`);
  for (const [name, count] of Object.entries(result.counts)) {
    log(`scrubbed ${name}: ${count}`);
  }
  const problems = [
    ...new Set([...result.problems, ...verify(paths, env, result.tokens)]),
  ];
  for (const problem of problems) log(`::error::${problem}`);
  return problems.length > 0 ? 1 : 0;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  process.exitCode = main(process.argv.slice(2), process.env);
}
