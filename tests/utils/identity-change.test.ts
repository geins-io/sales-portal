import { describe, it, expect } from 'vitest';
import {
  continueTarget,
  identityChangeAction,
} from '../../app/utils/identity-change';

describe('identityChangeAction', () => {
  it('ignores every change after the first in a page life', () => {
    expect(
      identityChangeAction({
        reacted: true,
        renderedAnon: true,
        fromHistory: true,
      }),
    ).toBe('ignore');
    expect(
      identityChangeAction({
        reacted: true,
        renderedAnon: false,
        fromHistory: false,
      }),
    ).toBe('ignore');
  });

  it('reloads a page rendered anonymous that came back from history, silently', () => {
    expect(
      identityChangeAction({
        reacted: false,
        renderedAnon: true,
        fromHistory: true,
      }),
    ).toBe('reload');
  });

  it.each([
    [{ renderedAnon: true, fromHistory: false }],
    [{ renderedAnon: false, fromHistory: true }],
    [{ renderedAnon: false, fromHistory: false }],
  ])('opens the dialog otherwise: %j', (state) => {
    expect(identityChangeAction({ reacted: false, ...state })).toBe('dialog');
  });
});

describe('continueTarget', () => {
  const PATH = '/se/sv/portal/orders/123';

  it.each([
    [{ kind: 'customer', companyId: '4', name: 'B AB' }],
    [{ kind: 'buyer', name: 'b@example.com' }],
    [{ kind: 'rep', name: 'rep@example.com' }],
  ] as const)(
    'goes to the portal start for a page rendered signed in, never the same URL: %j',
    (now) => {
      expect(
        continueTarget(now, { renderedAnon: false, currentPath: PATH }),
      ).toEqual({ assign: '/se/sv/portal' });
    },
  );

  it('goes to sign-in, back to the portal start, after a sign-out', () => {
    expect(
      continueTarget(
        { kind: 'signed-out' },
        { renderedAnon: false, currentPath: PATH },
      ),
    ).toEqual({ assign: '/se/sv/login?redirect=%2Fse%2Fsv%2Fportal' });
  });

  it('works on a path with no market and locale', () => {
    expect(
      continueTarget(
        { kind: 'signed-out' },
        { renderedAnon: false, currentPath: '/x' },
      ),
    ).toEqual({ assign: '/login?redirect=%2Fportal' });
  });

  it.each([
    [{ kind: 'customer', companyId: '4', name: 'B AB' }],
    [{ kind: 'buyer', name: 'b@example.com' }],
    [{ kind: 'signed-out' }],
  ] as const)(
    'reloads the same URL for a page rendered anonymous, whatever the change: %j',
    (now) => {
      expect(
        continueTarget(now, { renderedAnon: true, currentPath: '/se/sv/p/x' }),
      ).toEqual({ reload: true });
    },
  );
});
