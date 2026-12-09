import { describe, it, expect, vi } from 'vitest';
import type { H3Event } from 'h3';

interface FakeEvent {
  request: Record<string, string | undefined>;
  response: Record<string, string | null>;
  maxAge: Record<string, number | undefined>;
  deletedOn: Record<string, string | undefined>;
}

vi.stubGlobal(
  'getCookie',
  (event: FakeEvent, name: string) => event.request[name],
);
vi.stubGlobal(
  'setCookie',
  (
    event: FakeEvent,
    name: string,
    value: string,
    options: { maxAge?: number } = {},
  ) => {
    event.response[name] = value;
    event.maxAge[name] = options.maxAge;
  },
);
vi.stubGlobal(
  'deleteCookie',
  (event: FakeEvent, name: string, options: { path?: string } = {}) => {
    event.response[name] = null;
    event.deletedOn[name] = options.path;
  },
);

const {
  clearSalesRepCookies,
  getSalesRepOwnCookie,
  setAuthCookies,
  setSalesRepOwnCookie,
} = await import('../../../server/utils/cookies');

const THIRTY_DAYS = 30 * 24 * 60 * 60;

function makeEvent(request: FakeEvent['request']): FakeEvent & H3Event {
  return {
    request,
    response: {},
    maxAge: {},
    deletedOn: {},
  } as unknown as FakeEvent & H3Event;
}

const TOKENS = { token: 't', refreshToken: 'r', expiresIn: 900 };

describe('the own-company mark of a rep who also buys', () => {
  it('reads as set only for its own value', () => {
    expect(getSalesRepOwnCookie(makeEvent({ sales_rep_own: '1' }))).toBe(true);
    expect(getSalesRepOwnCookie(makeEvent({}))).toBe(false);
    expect(getSalesRepOwnCookie(makeEvent({ sales_rep_own: '0' }))).toBe(false);
  });

  it('lives as long as the sign-in: 30 days, or the browser session', () => {
    const kept = makeEvent({});
    setSalesRepOwnCookie(kept);
    expect(kept.response.sales_rep_own).toBe('1');
    expect(kept.maxAge.sales_rep_own).toBe(THIRTY_DAYS);

    const sessionOnly = makeEvent({ session_only: '1' });
    setSalesRepOwnCookie(sessionOnly);
    expect(sessionOnly.response.sales_rep_own).toBe('1');
    expect(sessionOnly.maxAge.sales_rep_own).toBeUndefined();
  });

  it('goes with the rep cookies at sign-in and sign-out', () => {
    const event = makeEvent({ sales_rep_own: '1' });

    clearSalesRepCookies(event);

    expect(event.response.sales_rep_own).toBeNull();
    // On the path it was set on, or the browser keeps it.
    expect(event.deletedOn.sales_rep_own).toBe('/');
  });

  it('leaves no delete behind when the browser has no mark', () => {
    const event = makeEvent({});

    clearSalesRepCookies(event);

    expect(event.response).not.toHaveProperty('sales_rep_own');
  });

  describe('when the own pair rotates', () => {
    it('is set again for as long as the new refresh token', () => {
      const event = makeEvent({ sales_rep_own: '1' });

      setAuthCookies(event, TOKENS);

      expect(event.response.sales_rep_own).toBe('1');
      expect(event.maxAge.sales_rep_own).toBe(THIRTY_DAYS);
      expect(event.maxAge.refresh_token).toBe(THIRTY_DAYS);
    });

    it('stays a browser-session mark without remember-me', () => {
      const event = makeEvent({ sales_rep_own: '1', session_only: '1' });

      setAuthCookies(event, TOKENS);

      expect(event.response.sales_rep_own).toBe('1');
      expect(event.maxAge.sales_rep_own).toBeUndefined();
    });

    it('is not set when the browser has none', () => {
      const event = makeEvent({});

      setAuthCookies(event, TOKENS);

      expect(event.response).not.toHaveProperty('sales_rep_own');
    });

    it('is not set again by a sign-in, which starts over', () => {
      for (const rememberMe of [true, false]) {
        const event = makeEvent({ sales_rep_own: '1' });

        setAuthCookies(event, { ...TOKENS, rememberMe });

        expect(event.response).not.toHaveProperty('sales_rep_own');
      }
    });
  });
});
