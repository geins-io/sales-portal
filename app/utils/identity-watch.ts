/** The answer of `/api/auth/identity`; a changed one reaches the page as a refusal. */
export type IdentityCheck = 'unchanged' | 'changed' | 'failed';

/** At most one check per interval when a tab keeps coming into view. */
export const IDENTITY_CHECK_INTERVAL_MS = 5000;

/**
 * How a page learns, without a click, that another tab changed who is signed
 * in: a tab announces its identity when it loads, and a page checks the
 * cookies when another identity is announced, when it comes into view, and
 * when it comes back through Back or Forward (which also marks it).
 */
export function createIdentityWatch(deps: {
  pageIdentity: () => string | null;
  check: () => Promise<IdentityCheck>;
  markFromHistory: () => void;
  unchanged: () => void;
  /** The page is leaving; nothing more to learn. */
  done: () => boolean;
  /** The dialog is open: even the page's own identity, announced, may close it. */
  dialogOpen: () => boolean;
  post: (message: { identity: string }) => void;
  now: () => number;
}) {
  let lastVisibleCheck = Number.NEGATIVE_INFINITY;

  async function run(): Promise<void> {
    if (deps.done()) return;
    if ((await deps.check()) === 'unchanged') deps.unchanged();
  }

  async function restored(): Promise<void> {
    deps.markFromHistory();
    await run();
  }

  return {
    /** At boot: a page whose HTML came back from the HTTP cache on Back or Forward. */
    boot(navigationType: string | undefined): Promise<void> | void {
      if (navigationType === 'back_forward') return restored();
    },
    /** `pageshow`: a page that came back from the back-forward cache. */
    pageShow(persisted: boolean): Promise<void> | void {
      if (persisted) return restored();
    },
    async visible(): Promise<void> {
      const at = deps.now();
      if (at - lastVisibleCheck < IDENTITY_CHECK_INTERVAL_MS) return;
      lastVisibleCheck = at;
      await run();
    },
    async message(data: unknown): Promise<void> {
      const own = deps.pageIdentity();
      const identity = (data as { identity?: unknown } | null)?.identity;
      if (!own || typeof identity !== 'string') return;
      if (identity === own && !deps.dialogOpen()) return;
      await run();
    },
    announce(): void {
      const own = deps.pageIdentity();
      if (own && !deps.done()) deps.post({ identity: own });
    },
  };
}
