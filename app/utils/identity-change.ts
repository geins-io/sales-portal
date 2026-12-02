import { handOverTarget } from './sales-rep-hand-over';

export type IdentityChangeAction = 'ignore' | 'reload' | 'dialog';

/**
 * What a page does when it learns that another tab changed who is signed in.
 * A sign-out reloads the page in place, silently: a public page then shows
 * signed out, a portal page goes to sign-in. So does a page rendered
 * anonymous that came back through Back or Forward, which holds nobody's
 * data. Someone signed in now gets the dialog, which follows the newest
 * identity while it is open. Once the page is leaving, nothing more.
 */
export function identityChangeAction(state: {
  left: boolean;
  renderedAnon: boolean;
  fromHistory: boolean;
  signedOut: boolean;
}): IdentityChangeAction {
  if (state.left) return 'ignore';
  if (state.signedOut) return 'reload';
  return state.renderedAnon && state.fromHistory ? 'reload' : 'dialog';
}

/**
 * Where the dialog's one button goes. A page rendered signed in may show the
 * previous identity's order or cart, so it goes to the portal start, as a
 * rep's hand-over does; a page rendered anonymous loads again in place.
 */
export function continueTarget(page: {
  renderedAnon: boolean;
  currentPath: string;
}): { reload: true } | { assign: string } {
  if (page.renderedAnon) return { reload: true };
  return { assign: handOverTarget(page.currentPath, undefined, null) };
}
