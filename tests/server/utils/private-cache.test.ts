import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { H3Event } from 'h3';

// The response headers of a fake event, as h3 keeps them.
let headers: Record<string, string | string[] | number | undefined>;
vi.stubGlobal(
  'getResponseHeader',
  (_event: H3Event, name: string) => headers[name.toLowerCase()],
);
vi.stubGlobal(
  'setResponseHeader',
  (_event: H3Event, name: string, value: string) => {
    headers[name.toLowerCase()] = value;
  },
);

const { setPrivateCache } = await import('../../../server/utils/private-cache');

const EVENT = {} as H3Event;

describe('setPrivateCache', () => {
  beforeEach(() => {
    headers = {};
  });

  it('lets only this browser keep the answer, for the given seconds', () => {
    setPrivateCache(EVENT, 300);

    expect(headers['cache-control']).toBe(
      'private, max-age=300, must-revalidate',
    );
  });

  it('keeps it only for the same cookies: another sign-in or company asks again', () => {
    setPrivateCache(EVENT, 30);

    expect(headers.vary).toBe('Cookie');
  });

  it('adds Cookie to a Vary already set, keeping what is there', () => {
    headers.vary = 'host, accept-encoding';

    setPrivateCache(EVENT, 30);

    expect(headers.vary).toBe('host, accept-encoding, Cookie');
  });

  it('reads a Vary set as several values', () => {
    headers.vary = ['host', 'accept-encoding'];

    setPrivateCache(EVENT, 30);

    expect(headers.vary).toBe('host, accept-encoding, Cookie');
  });

  it('adds Cookie once, whatever its case', () => {
    headers.vary = 'accept-encoding, cookie';

    setPrivateCache(EVENT, 30);

    expect(headers.vary).toBe('accept-encoding, cookie');
  });

  it('leaves a Vary of * as it is: nothing is reused anyway', () => {
    headers.vary = '*';

    setPrivateCache(EVENT, 30);

    expect(headers.vary).toBe('*');
  });

  it('skips empty entries in a Vary already set', () => {
    headers.vary = 'host, , accept-encoding,';

    setPrivateCache(EVENT, 30);

    expect(headers.vary).toBe('host, accept-encoding, Cookie');
  });
});
