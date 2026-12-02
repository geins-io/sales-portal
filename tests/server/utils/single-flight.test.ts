import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createSingleFlight } from '../../../server/utils/single-flight';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('createSingleFlight', () => {
  it('runs once for callers that arrive while the call is in flight', async () => {
    const once = createSingleFlight<string>(1000);
    let finish!: (value: string) => void;
    const fn = vi.fn(() => new Promise<string>((r) => (finish = r)));

    const calls = [once('k', fn), once('k', fn), once('k', fn)];
    finish('answer');

    expect(await Promise.all(calls)).toEqual(['answer', 'answer', 'answer']);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('answers from the settled result until the grace window ends, counted from settle', async () => {
    const once = createSingleFlight<string>(1000);
    const fn = vi.fn(async () => 'answer');
    await once('k', fn);

    vi.advanceTimersByTime(999);
    await once('k', fn);
    expect(fn).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1);
    await once('k', fn);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('keeps no thrown error', async () => {
    const once = createSingleFlight<string>(1000);
    const fn = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce('answer');

    await expect(once('k', fn)).rejects.toThrow('boom');
    expect(await once('k', fn)).toBe('answer');
  });

  it('keeps keys apart', async () => {
    const once = createSingleFlight<string>(1000);
    expect(await once('a', async () => 'A')).toBe('A');
    expect(await once('b', async () => 'B')).toBe('B');
  });

  it('evicts the oldest entry once full', async () => {
    const once = createSingleFlight<string>(60_000, 2);
    const fn = vi.fn(async () => 'answer');
    await once('a', fn);
    await once('b', fn);
    await once('c', fn);

    await once('a', fn);
    expect(fn).toHaveBeenCalledTimes(4);
    await once('c', fn);
    expect(fn).toHaveBeenCalledTimes(4);
  });
});
