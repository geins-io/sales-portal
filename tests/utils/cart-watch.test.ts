import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createCartWatch } from '../../app/utils/cart-watch';

let own: string | null = 'p.c';
let cartId: string | null | undefined = 'cart-1';
let shown = true;
let busy = false;
const read = vi.fn<() => Promise<'dropped' | undefined>>();
const post = vi.fn();
const ended = vi.fn();

function cartWatch() {
  return createCartWatch({
    pageIdentity: () => own,
    cartId: () => cartId,
    isVisible: () => shown,
    isBusy: () => busy,
    read,
    post,
    ended,
  });
}

beforeEach(() => {
  own = 'p.c';
  cartId = 'cart-1';
  shown = true;
  busy = false;
  read.mockReset().mockResolvedValue(undefined);
  post.mockReset();
  ended.mockReset();
});

describe('cart watch, announcing', () => {
  it('posts the cart id with the identity of the page', () => {
    cartWatch().announce('cart-1');

    expect(post).toHaveBeenCalledWith({ identity: 'p.c', cartId: 'cart-1' });
  });

  it.each([null, undefined, ''])('posts an ended cart as null for %j', (id) => {
    cartWatch().announce(id);

    expect(post).toHaveBeenCalledWith({ identity: 'p.c', cartId: null });
  });

  it('posts nothing before the page knows whose it is', () => {
    own = null;

    cartWatch().announce('cart-1');

    expect(post).not.toHaveBeenCalled();
  });
});

describe('cart watch, a message from another tab', () => {
  it('reads the cart once when it names this cart', async () => {
    await cartWatch().message({ identity: 'p.c', cartId: 'cart-1' });

    expect(read).toHaveBeenCalledOnce();
  });

  it.each([
    ['another identity', { identity: 'p.other', cartId: 'cart-1' }],
    ['no identity', { cartId: 'cart-1' }],
    ['an identity that is not text', { identity: 7, cartId: 'cart-1' }],
    ['nothing', null],
  ])('ignores a message with %s', async (_what, message) => {
    await cartWatch().message(message);

    expect(read).not.toHaveBeenCalled();
  });

  it('ignores every message before the page knows whose it is', async () => {
    own = null;

    await cartWatch().message({ identity: 'p.c', cartId: 'cart-1' });

    expect(read).not.toHaveBeenCalled();
  });

  it.each([null, undefined, ''])(
    'reads nothing for an ended cart (%j), and says another tab ended it',
    async (endedId) => {
      await cartWatch().message({ identity: 'p.c', cartId: endedId });

      expect(read).not.toHaveBeenCalled();
      expect(ended.mock.calls).toEqual([[true]]);
    },
  );

  it('says the cart did not end for a message that names one, as a later change after an ended cart does', async () => {
    await cartWatch().message({ identity: 'p.c', cartId: 'cart-1' });
    await cartWatch().message({ identity: 'p.c', cartId: 'cart-2' });

    expect(ended.mock.calls).toEqual([[false], [false]]);
  });

  it.each([
    ['another identity', { identity: 'p.other', cartId: null }],
    ['no identity', { cartId: null }],
  ])('says nothing for an ended cart from %s', async (_who, message) => {
    await cartWatch().message(message);

    expect(ended).not.toHaveBeenCalled();
  });

  describe('naming a cart this tab does not have yet', () => {
    it('reads nothing until its own cart id follows, then once', async () => {
      const watch = cartWatch();

      await watch.message({ identity: 'p.c', cartId: 'cart-2' });
      expect(read).not.toHaveBeenCalled();

      cartId = 'cart-2';
      await watch.cartIdChanged('cart-2');
      await watch.cartIdChanged('cart-2');

      expect(read).toHaveBeenCalledOnce();
    });

    it('reads nothing when its own cart id moves to some other cart', async () => {
      const watch = cartWatch();

      await watch.message({ identity: 'p.c', cartId: 'cart-2' });
      await watch.cartIdChanged('cart-3');

      expect(read).not.toHaveBeenCalled();
    });

    it('waits for the newest cart a message names', async () => {
      const watch = cartWatch();

      await watch.message({ identity: 'p.c', cartId: 'cart-2' });
      await watch.message({ identity: 'p.c', cartId: 'cart-3' });
      await watch.cartIdChanged('cart-2');
      expect(read).not.toHaveBeenCalled();

      await watch.cartIdChanged('cart-3');
      expect(read).toHaveBeenCalledOnce();
    });

    it('stops waiting when a later message says the cart ended', async () => {
      const watch = cartWatch();

      await watch.message({ identity: 'p.c', cartId: 'cart-2' });
      await watch.message({ identity: 'p.c', cartId: null });
      await watch.cartIdChanged('cart-2');

      expect(read).not.toHaveBeenCalled();
    });

    it('stops waiting when a later message names its own cart, and reads that', async () => {
      const watch = cartWatch();

      await watch.message({ identity: 'p.c', cartId: 'cart-2' });
      await watch.message({ identity: 'p.c', cartId: 'cart-1' });
      await watch.cartIdChanged('cart-2');

      expect(read).toHaveBeenCalledOnce();
    });

    it('reads nothing on a change of its own cart id no message named', async () => {
      await cartWatch().cartIdChanged('cart-2');

      expect(read).not.toHaveBeenCalled();
    });
  });
});

describe('cart watch, a tab out of view', () => {
  it('reads nothing while hidden, then once when it comes into view', async () => {
    shown = false;
    const watch = cartWatch();

    await watch.message({ identity: 'p.c', cartId: 'cart-1' });
    expect(read).not.toHaveBeenCalled();

    shown = true;
    await watch.recheck();
    await watch.recheck();

    expect(read).toHaveBeenCalledOnce();
  });

  it('reads nothing on coming into view when no message came', async () => {
    await cartWatch().recheck();

    expect(read).not.toHaveBeenCalled();
  });

  it('waits for its own cart id while hidden, then reads when in view', async () => {
    shown = false;
    const watch = cartWatch();

    await watch.message({ identity: 'p.c', cartId: 'cart-2' });
    cartId = 'cart-2';
    await watch.cartIdChanged('cart-2');
    expect(read).not.toHaveBeenCalled();

    shown = true;
    await watch.recheck();
    expect(read).toHaveBeenCalledOnce();
  });

  it('forgets a missed change once a message says the cart ended', async () => {
    shown = false;
    const watch = cartWatch();

    await watch.message({ identity: 'p.c', cartId: 'cart-1' });
    await watch.message({ identity: 'p.c', cartId: null });
    shown = true;
    await watch.recheck();

    expect(read).not.toHaveBeenCalled();
  });

  it('reads once when the page comes back from the back-forward cache', async () => {
    const watch = cartWatch();

    await watch.pageShow(true);
    await watch.pageShow(false);

    expect(read).toHaveBeenCalledOnce();
  });
});

describe('cart watch, a tab busy with its own change', () => {
  it('reads nothing while busy, then once when idle', async () => {
    busy = true;
    const watch = cartWatch();

    await watch.message({ identity: 'p.c', cartId: 'cart-1' });
    expect(read).not.toHaveBeenCalled();

    busy = false;
    await watch.recheck();
    await watch.recheck();

    expect(read).toHaveBeenCalledOnce();
  });

  it('reads nothing on going idle when no message came', async () => {
    await cartWatch().recheck();

    expect(read).not.toHaveBeenCalled();
  });

  it('reads again once idle when its read was dropped for a change of its own', async () => {
    const watch = cartWatch();
    read.mockImplementationOnce(async () => {
      busy = true;
      return 'dropped';
    });

    await watch.message({ identity: 'p.c', cartId: 'cart-1' });
    expect(read).toHaveBeenCalledOnce();

    busy = false;
    await watch.recheck();

    expect(read).toHaveBeenCalledTimes(2);
  });

  it('reads again at once when its read was dropped and nothing is on its way any more', async () => {
    read.mockResolvedValueOnce('dropped');

    await cartWatch().message({ identity: 'p.c', cartId: 'cart-1' });

    expect(read).toHaveBeenCalledTimes(2);
  });
});
