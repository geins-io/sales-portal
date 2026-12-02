import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { H3Event } from 'h3';
import { H3Error } from 'h3';
import {
  ErrorCode,
  appErrorCodeOf,
  createAppError,
  wrapServiceCall,
} from '../../server/utils/errors';
import { salesRepRefusalOf } from '../../server/utils/sdk-error';
import {
  isEndedSession,
  recordEndedSession,
} from '../../server/utils/sales-rep-renewal';
import {
  pickerPathFor,
  reactionTo,
  refusalAction,
} from '../../app/utils/identity-refusal';
import { logger } from '../../server/utils/logger';

vi.mock('../../server/utils/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

/** A GraphQL refusal as the SDK throws it on a write: the errors on the error itself. */
function thrownWith(code: string) {
  return Object.assign(new Error('refused'), {
    graphQLErrors: [{ message: 'refused', extensions: { code } }],
  });
}

/** As the SDK rewraps it on a read: the GraphQL error is the cause. */
function rewrappedWith(code: string) {
  return Object.assign(new Error('read failed'), {
    code: 'GRAPHQL_ERROR',
    cause: thrownWith(code),
  });
}

describe('salesRepRefusalOf', () => {
  it.each([
    ['SalesRepSessionEnded', 'ended'],
    ['SalesRepCompanyOutOfScope', 'out-of-scope'],
    ['SalesRepCannotStartSession', 'inactive'],
  ])('reads %s on the error and on its cause', (code, refusal) => {
    expect(salesRepRefusalOf(thrownWith(code))).toBe(refusal);
    expect(salesRepRefusalOf(rewrappedWith(code))).toBe(refusal);
  });

  it('reads nothing from another code, a plain error or no error', () => {
    expect(salesRepRefusalOf(thrownWith('LoginRequired'))).toBeNull();
    expect(salesRepRefusalOf(new Error('SalesRepSessionEnded'))).toBeNull();
    expect(salesRepRefusalOf(undefined)).toBeNull();
  });
});

describe('appErrorCodeOf', () => {
  it('reads the code an app error was answered with', () => {
    expect(appErrorCodeOf(createAppError(ErrorCode.SALES_REP_INACTIVE))).toBe(
      'SALES_REP_INACTIVE',
    );
  });

  it('reads nothing from an error without data, or from no app error', () => {
    expect(appErrorCodeOf(new H3Error('no data'))).toBeUndefined();
    expect(
      appErrorCodeOf(
        Object.assign(new Error('x'), { data: { code: 'NOT_FOUND' } }),
      ),
    ).toBeUndefined();
    expect(appErrorCodeOf(null)).toBeUndefined();
  });
});

describe('wrapServiceCall and a rep refusal', () => {
  it('logs which service was refused, with the SDK error', async () => {
    await wrapServiceCall(
      () => Promise.reject(rewrappedWith('SalesRepSessionEnded')),
      'cart',
    ).catch(() => undefined);

    expect(logger.warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        code: 'SALES_REP_CUSTOMER_GONE',
        service: 'cart',
        sdkError: expect.objectContaining({ code: 'GRAPHQL_ERROR' }),
      }),
    );
  });

  it.each([
    ['SalesRepSessionEnded', ErrorCode.SALES_REP_CUSTOMER_GONE, 409],
    ['SalesRepCannotStartSession', ErrorCode.SALES_REP_INACTIVE, 403],
  ])('maps %s to its own code', async (code, mapped, status) => {
    await expect(
      wrapServiceCall(() => Promise.reject(rewrappedWith(code)), 'cart'),
    ).rejects.toMatchObject({ statusCode: status, data: { code: mapped } });
  });

  it.each([
    [ErrorCode.SALES_REP_CUSTOMER_GONE, 'No longer one of your customers'],
    [ErrorCode.SALES_REP_INACTIVE, 'The sales rep is not active'],
    [
      ErrorCode.SALES_REP_SESSION_UNAVAILABLE,
      'The customer session could not be renewed',
    ],
  ])('answers %s with its own public message', (code, message) => {
    expect(createAppError(code)).toMatchObject({ message });
  });

  it('answers the transient refusal 503', () => {
    expect(
      createAppError(ErrorCode.SALES_REP_SESSION_UNAVAILABLE),
    ).toMatchObject({ statusCode: 503 });
  });

  it('keeps any other failure at 502', async () => {
    await expect(
      wrapServiceCall(
        () => Promise.reject(thrownWith('SalesRepCompanyOutOfScope')),
        'sales-rep',
      ),
    ).rejects.toMatchObject({ statusCode: 502 });
  });
});

describe('the ended-session record', () => {
  vi.stubGlobal('defineNitroPlugin', (fn: (app: unknown) => void) => fn);
  type Hook = (error: unknown, context: { event?: H3Event }) => void;
  let hook: Hook;

  beforeEach(async () => {
    const plugin = (await import('../../server/plugins/05.sales-rep-ended'))
      .default as unknown as (app: {
      hooks: { hook: (name: string, fn: Hook) => void };
    }) => void;
    plugin({
      hooks: {
        hook: (name, fn) => {
          expect(name).toBe('error');
          hook = fn;
        },
      },
    });
  });

  function eventSpeakingWith(token: string) {
    const setCookie = vi.fn();
    vi.stubGlobal('setCookie', setCookie);
    vi.stubGlobal('deleteCookie', setCookie);
    const event = {
      context: {
        session: {
          status: 'active',
          tokens: { authToken: token, refreshToken: '' },
          own: { authToken: 'own', refreshToken: 'r' },
        },
      },
    } as unknown as H3Event;
    return { event, setCookie };
  }

  it('records the session a CUSTOMER_GONE answer came from, and writes no cookie', () => {
    const { event, setCookie } = eventSpeakingWith('session-a');

    hook(createAppError(ErrorCode.SALES_REP_CUSTOMER_GONE), { event });

    expect(isEndedSession('session-a')).toBe(true);
    expect(setCookie).not.toHaveBeenCalled();
  });

  it('records nothing for any other error, or without a session on top', () => {
    const { event } = eventSpeakingWith('session-b');
    hook(createAppError(ErrorCode.SALES_REP_INACTIVE), { event });
    hook(createAppError(ErrorCode.NOT_FOUND), { event });
    hook(new Error('boom'), { event });
    expect(isEndedSession('session-b')).toBe(false);

    const own = {
      context: {
        session: {
          status: 'active',
          tokens: { authToken: 'own-only', refreshToken: 'r' },
        },
      },
    } as unknown as H3Event;
    hook(createAppError(ErrorCode.SALES_REP_CUSTOMER_GONE), { event: own });
    expect(isEndedSession('own-only')).toBe(false);

    hook(createAppError(ErrorCode.SALES_REP_CUSTOMER_GONE), {});
    hook(createAppError(ErrorCode.SALES_REP_CUSTOMER_GONE), {
      event: {} as H3Event,
    });
  });

  it('is read back for the same token only', () => {
    recordEndedSession('session-c');
    expect(isEndedSession('session-c')).toBe(true);
    expect(isEndedSession('session-d')).toBe(false);
  });
});

describe('reactionTo', () => {
  it.each([
    ['SALES_REP_CUSTOMER_GONE', 'picker'],
    ['SALES_REP_INACTIVE', 'picker'],
    ['SALES_REP_SESSION_UNAVAILABLE', 'reload'],
  ])('answers %s with %s', (code, reaction) => {
    expect(reactionTo({ code })).toBe(reaction);
  });

  it('reads the code from the error data, whatever else it carries', () => {
    expect(
      reactionTo({ code: 'SALES_REP_CUSTOMER_GONE', now: { kind: 'buyer' } }),
    ).toBe('picker');
  });

  it('has no reaction to anything else', () => {
    expect(reactionTo({ code: 'SESSION_EXPIRED' })).toBeNull();
    expect(reactionTo({ code: 'NOT_FOUND' })).toBeNull();
    expect(reactionTo({})).toBeNull();
    expect(reactionTo(null)).toBeNull();
    expect(reactionTo('SALES_REP_CUSTOMER_GONE')).toBeNull();
  });
});

describe('refusalAction', () => {
  const PICKER = '/se/sv/sales-rep/choose-customer';
  const onPage = (currentPath: string, more = {}) => ({
    currentPath,
    pickerPath: PICKER,
    onRepStepPage: false,
    reloadedBefore: false,
    ...more,
  });

  it('loads a store page again once for a session that could not be renewed', () => {
    expect(refusalAction('reload', onPage('/se/sv/portal'))).toBe('reload');
  });

  it('never loads a page twice in one page life', () => {
    expect(
      refusalAction(
        'reload',
        onPage('/se/sv/portal', { reloadedBefore: true }),
      ),
    ).toBeNull();
  });

  it('never loads a rep-step page again: it would answer the same, forever', () => {
    expect(
      refusalAction('reload', onPage(PICKER, { onRepStepPage: true })),
    ).toBeNull();
  });

  it('loads the picker for a customer that is gone, unless it is there already', () => {
    expect(refusalAction('picker', onPage('/se/sv/portal'))).toBe('picker');
    expect(
      refusalAction('picker', onPage('/se/sv/p/x', { reloadedBefore: true })),
    ).toBe('picker');
    expect(
      refusalAction('picker', onPage(PICKER, { onRepStepPage: true })),
    ).toBeNull();
  });
});

describe('pickerPathFor', () => {
  it("keeps the current page's market and language", () => {
    expect(pickerPathFor('/fi/en/p/kopparror-12-mm')).toBe(
      '/fi/en/sales-rep/choose-customer',
    );
  });

  it('answers the bare picker for a path without a prefix', () => {
    expect(pickerPathFor('/cart')).toBe('/sales-rep/choose-customer');
  });
});
