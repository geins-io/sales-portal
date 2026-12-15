/** What a tab posts after it changed the cart: whose cart, and its id now (null: it ended). */
export interface CartMessage {
  identity: string;
  cartId: string | null;
}

/**
 * How a tab learns, without a click, that another tab on the same identity
 * changed the cart: it reads its own cart again, in its own language and
 * market. It never writes the cart id; that follows through the cookie, and
 * a write here would put an ended cart back for every tab. A read waits while
 * the tab is hidden or busy with a change of its own, and happens once.
 */
export function createCartWatch(deps: {
  pageIdentity: () => string | null;
  cartId: () => string | null | undefined;
  isVisible: () => boolean;
  isBusy: () => boolean;
  /** Reads the cart; 'dropped' when a change of this tab's own overtook it. */
  read: () => Promise<'dropped' | undefined>;
  post: (message: CartMessage) => void;
  /** Whether the latest message from another tab on this identity said the cart ended. */
  ended: (ended: boolean) => void;
}) {
  /** A change this tab has not read yet. */
  let stale = false;
  /** A cart a message named, until this tab's own id reaches it. */
  let awaited: string | null = null;

  async function wanted(): Promise<void> {
    if (!deps.isVisible() || deps.isBusy()) {
      stale = true;
      return;
    }
    stale = false;
    if ((await deps.read()) === 'dropped') await wanted();
  }

  return {
    /** A change of this tab's own, for the other tabs. */
    announce(cartId: string | null | undefined): void {
      const identity = deps.pageIdentity();
      if (identity) deps.post({ identity, cartId: cartId || null });
    },
    async message(data: unknown): Promise<void> {
      const own = deps.pageIdentity();
      const { identity, cartId } = (data ?? {}) as Partial<CartMessage>;
      if (!own || identity !== own) return;
      awaited = null;
      deps.ended(!cartId);
      if (!cartId) {
        stale = false;
        return;
      }
      if (cartId !== deps.cartId()) {
        awaited = cartId;
        return;
      }
      await wanted();
    },
    /** This tab's own cart id changed, through the cookie or a change of its own. */
    async cartIdChanged(cartId: string | null | undefined): Promise<void> {
      if (!awaited || cartId !== awaited) return;
      awaited = null;
      await wanted();
    },
    /** The tab came into view or finished a change of its own: a missed change, read if it can be now. */
    async recheck(): Promise<void> {
      if (stale) await wanted();
    },
    /** `pageshow`: a page back from the back-forward cache received nothing while stored. */
    async pageShow(persisted: boolean): Promise<void> {
      if (persisted) await wanted();
    },
  };
}
