import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  IDENTITY_CHECK_INTERVAL_MS,
  createIdentityWatch,
  type IdentityCheck,
} from '../../app/utils/identity-watch';

let clock = 0;
let own: string | null = 'p.c';
let done = false;
let dialogOpen = false;
const check = vi.fn<() => Promise<IdentityCheck>>();
const markFromHistory = vi.fn();
const unchanged = vi.fn();
const post = vi.fn();

function watch() {
  return createIdentityWatch({
    pageIdentity: () => own,
    check,
    markFromHistory,
    unchanged,
    done: () => done,
    dialogOpen: () => dialogOpen,
    post,
    now: () => clock,
  });
}

beforeEach(() => {
  clock = 100_000;
  own = 'p.c';
  done = false;
  dialogOpen = false;
  check.mockReset().mockResolvedValue('unchanged');
  markFromHistory.mockReset();
  unchanged.mockReset();
  post.mockReset();
});

describe('createIdentityWatch', () => {
  describe('a page back from history', () => {
    it('marks and checks once on a bfcache restore', async () => {
      await watch().pageShow(true);

      expect(markFromHistory).toHaveBeenCalledOnce();
      expect(check).toHaveBeenCalledOnce();
    });

    it('marks and checks once on a boot from the HTTP cache (back_forward)', async () => {
      await watch().boot('back_forward');

      expect(markFromHistory).toHaveBeenCalledOnce();
      expect(check).toHaveBeenCalledOnce();
    });

    it.each(['navigate', 'reload', 'prerender', undefined])(
      'does nothing on a boot of type %s: a reload never checks again',
      async (type) => {
        await watch().boot(type);

        expect(markFromHistory).not.toHaveBeenCalled();
        expect(check).not.toHaveBeenCalled();
      },
    );

    it('does nothing on a pageshow that is not a restore', async () => {
      await watch().pageShow(false);

      expect(check).not.toHaveBeenCalled();
    });

    it('clears the mark when the check answers unchanged', async () => {
      await watch().pageShow(true);

      expect(unchanged).toHaveBeenCalledOnce();
    });

    it('keeps the mark when the check fails', async () => {
      check.mockResolvedValue('failed');

      await watch().pageShow(true);

      expect(unchanged).not.toHaveBeenCalled();
    });
  });

  describe('a tab coming back into view', () => {
    it('checks, at most once per interval', async () => {
      const w = watch();

      await w.visible();
      await w.visible();
      clock += IDENTITY_CHECK_INTERVAL_MS;
      await w.visible();

      expect(check).toHaveBeenCalledTimes(2);
    });
  });

  describe('another tab announcing itself', () => {
    it('checks the cookies when it announces another identity', async () => {
      await watch().message({ identity: 'q.d' });

      expect(check).toHaveBeenCalledOnce();
    });

    it.each([{ identity: 'p.c' }, null, 'p.c', { identity: 3 }])(
      'does nothing for %j',
      async (data) => {
        await watch().message(data);

        expect(check).not.toHaveBeenCalled();
      },
    );

    it('checks an announcement of its own identity while its dialog is open', async () => {
      dialogOpen = true;

      await watch().message({ identity: 'p.c' });

      expect(check).toHaveBeenCalledOnce();
    });

    it('does nothing while its own identity is unknown', async () => {
      own = null;

      await watch().message({ identity: 'q.d' });

      expect(check).not.toHaveBeenCalled();
    });
  });

  it('announces its own identity, and nothing while it is unknown', () => {
    const w = watch();

    w.announce();
    own = null;
    w.announce();

    expect(post.mock.calls).toEqual([[{ identity: 'p.c' }]]);
  });

  it('stops once the page has reacted', async () => {
    done = true;
    const w = watch();

    await w.pageShow(true);
    await w.visible();
    await w.message({ identity: 'q.d' });
    w.announce();

    expect(check).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });
});
