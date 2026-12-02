import { describe, it, expect } from 'vitest';
import {
  continueTarget,
  identityChangeAction,
} from '../../app/utils/identity-change';

const fresh = {
  left: false,
  renderedAnon: false,
  fromHistory: false,
  signedOut: false,
};

describe('identityChangeAction', () => {
  it('ignores every change once the page is leaving: one reload, never two', () => {
    expect(
      identityChangeAction({
        left: true,
        renderedAnon: true,
        fromHistory: true,
        signedOut: true,
      }),
    ).toBe('ignore');
    expect(identityChangeAction({ ...fresh, left: true })).toBe('ignore');
  });

  it.each([
    [{ renderedAnon: false, fromHistory: false }],
    [{ renderedAnon: false, fromHistory: true }],
    [{ renderedAnon: true, fromHistory: false }],
    [{ renderedAnon: true, fromHistory: true }],
  ])(
    'reloads a page signed out elsewhere silently, never asking: %j',
    (state) => {
      expect(
        identityChangeAction({ ...fresh, ...state, signedOut: true }),
      ).toBe('reload');
    },
  );

  it('reloads a page rendered anonymous that came back from history, silently', () => {
    expect(
      identityChangeAction({ ...fresh, renderedAnon: true, fromHistory: true }),
    ).toBe('reload');
  });

  it.each([
    [{ renderedAnon: true, fromHistory: false }],
    [{ renderedAnon: false, fromHistory: true }],
    [{ renderedAnon: false, fromHistory: false }],
  ])('opens the dialog for someone signed in now: %j', (state) => {
    expect(identityChangeAction({ ...fresh, ...state })).toBe('dialog');
  });
});

describe('continueTarget', () => {
  it('goes to the portal start for a page rendered signed in, never the same URL', () => {
    expect(
      continueTarget({
        renderedAnon: false,
        currentPath: '/se/sv/portal/orders/123',
      }),
    ).toEqual({ assign: '/se/sv/portal' });
  });

  it('works on a path with no market and locale', () => {
    expect(continueTarget({ renderedAnon: false, currentPath: '/x' })).toEqual({
      assign: '/portal',
    });
  });

  it('reloads the same URL for a page rendered anonymous', () => {
    expect(
      continueTarget({ renderedAnon: true, currentPath: '/se/sv/p/x' }),
    ).toEqual({ reload: true });
  });
});
