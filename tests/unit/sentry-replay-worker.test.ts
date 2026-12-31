import { describe, it, expect, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { resolveSentryReplayWorker } from '../../config/sentry-replay-worker';

const require = createRequire(import.meta.url);

function packageVersion(dir: string): { name: string; version: string } {
  return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
}

describe('resolveSentryReplayWorker', () => {
  it('finds the worker of the Sentry version that is installed', () => {
    const file = resolveSentryReplayWorker();
    // Either separator: require.resolve answers with backslashes on Windows.
    const replayDir = file.slice(0, file.search(/[\\/]build[\\/]/));
    const sentry = packageVersion(
      join(require.resolve('@sentry/nuxt/package.json'), '..'),
    );

    expect(existsSync(file)).toBe(true);
    expect(packageVersion(replayDir)).toMatchObject({
      name: '@sentry/replay',
      version: sentry.version,
    });
  });

  // Replay loads it with `new Worker(url)`, as a classic script: an import or
  // export anywhere in it is a syntax error.
  it('runs as a classic script and answers Replay', () => {
    const source = readFileSync(resolveSentryReplayWorker(), 'utf8');
    const postMessage = vi.fn();
    const addEventListener = vi.fn();

    runInNewContext(source, { addEventListener, postMessage });

    expect(postMessage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ method: 'init', success: true }),
    );

    const [type, onMessage] = addEventListener.mock.calls[0] ?? [];
    expect(type).toBe('message');
    onMessage({ data: { id: 1, method: 'compress', arg: '[]' } });
    expect(postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 1, method: 'compress', success: true }),
    );
  });

  it('throws when a package in the chain cannot be found', () => {
    expect(() =>
      resolveSentryReplayWorker(['@sentry/nuxt', '@sentry/not-a-package']),
    ).toThrow('@sentry/not-a-package');
  });
});
