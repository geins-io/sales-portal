// @vitest-environment happy-dom
import { describe, it, expect, beforeEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { effectScope, nextTick } from 'vue';
import { FAVORITES_LIST_ID } from '@geins/crm';
import { useFavoritesStore } from '../../app/stores/favorites';
import { useAuthStore } from '../../app/stores/auth';
import type { SalesRepProfile } from '../../shared/types/sales-rep';

/** Lists and quantities belong to the page identity: a person and a company. */

const LISTS = 'geins-lists';
const QUANTITIES = 'saved-list-quantities';
const BUYER = 'aaaaaaaaaaaaaaaa.1111111111111111';
const OTHER_BUYER = 'bbbbbbbbbbbbbbbb.1111111111111111';
const REP_AT_CUSTOMER = 'cccccccccccccccc.2222222222222222';

const REP: SalesRepProfile = {
  id: 'rep-1',
  name: 'Rep',
  email: 'rep@example.com',
  organization: { id: 'org-1', name: 'Agents', type: 'AGENT' },
  buysForOwnCompany: true,
  sessionCompany: null,
};

function storedLists(key: string): Array<{ id: string; name: string }> {
  return JSON.parse(localStorage.getItem(key) ?? '[]');
}

function legacyList(name: string, items: string[]) {
  return { id: `id-${name}`, name, items, createdAt: 1, updatedAt: 1 };
}

/** The page is rendered for `identity`, as the SSR payload restores it. */
function renderedFor(identity: string | null, salesRep?: SalesRepProfile) {
  const auth = useAuthStore();
  auth.pageIdentity = identity;
  auth.salesRep = salesRep ?? null;
}

async function settle() {
  await nextTick();
  await nextTick();
}

describe('saved lists per identity', () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
  });

  it("stores lists, favourites and quantities under the owner's keys only", async () => {
    renderedFor(BUYER);
    const store = useFavoritesStore();
    store.initialize();

    store.toggle('alpha');
    const list = store.createList('Weekly')!;
    store.addItemToList(list.id, 'beta');
    store.setQuantity(list.id, 'beta', 3);
    await settle();

    expect(localStorage.getItem(LISTS)).toBeNull();
    expect(localStorage.getItem(QUANTITIES)).toBeNull();
    expect(storedLists(`${LISTS}:${BUYER}`).map((l) => l.name)).toEqual([
      'Favorites',
      'Weekly',
    ]);
    expect(JSON.parse(localStorage.getItem(`${QUANTITIES}:${BUYER}`)!)).toEqual(
      { [list.id]: { beta: 3 } },
    );
  });

  it("shows only the new identity's lists after a change, and keeps the old ones", async () => {
    renderedFor(BUYER);
    const store = useFavoritesStore();
    store.initialize();
    const mine = store.createList('Mine')!;
    store.addItemToList(mine.id, 'alpha');
    store.setQuantity(mine.id, 'alpha', 4);
    store.toggle('alpha');

    renderedFor(REP_AT_CUSTOMER, REP);
    await settle();
    expect(store.lists).toEqual([]);
    expect(store.items).toEqual([]);
    expect(store.getQuantity(mine.id, 'alpha')).toBe(1);
    store.createList('For the customer');
    await settle();
    expect(localStorage.getItem(`${QUANTITIES}:${REP_AT_CUSTOMER}`)).toBeNull();

    renderedFor(BUYER);
    await settle();
    expect(store.lists.map((l) => l.name)).toEqual(['Mine']);
    expect(store.items).toEqual(['alpha']);
    expect(store.getQuantity(mine.id, 'alpha')).toBe(4);
  });

  it('empties the store on sign-out and then writes nothing', async () => {
    renderedFor(BUYER);
    const store = useFavoritesStore();
    store.initialize();
    const list = store.createList('Mine')!;
    store.toggle('alpha');
    const before = { ...localStorage };

    renderedFor('anon');
    await settle();
    expect(store.lists).toEqual([]);
    expect(store.items).toEqual([]);
    expect(store.favorites).toBeNull();

    expect(store.toggle('beta')).toBe(false);
    expect(store.createList('Visitor')).toBeNull();
    store.add('beta');
    store.remove('alpha');
    store.clear();
    store.addItemToList(list.id, 'gamma');
    store.removeItemFromList(list.id, 'gamma');
    store.renameList(list.id, 'Renamed');
    store.deleteList(list.id);
    store.pruneStaleAliases([]);
    store.setQuantity(list.id, 'alpha', 5);
    expect(store.getQuantity(list.id, 'alpha')).toBe(1);
    expect(store.productListIds('alpha')).toEqual([]);
    await settle();
    expect({ ...localStorage }).toEqual(before);
  });

  it.each([
    ['a visitor', 'anon'],
    ['an unknown identity', null],
  ])('reads and writes no storage at all for %s', async (_label, identity) => {
    localStorage.setItem(LISTS, JSON.stringify([legacyList('Old', ['alpha'])]));
    const before = { ...localStorage };
    renderedFor(identity);
    const store = useFavoritesStore();
    store.initialize();

    // The SDK's favourites getter writes on read: nothing may reach it.
    expect(store.isFavorite('alpha')).toBe(false);
    expect(store.getQuantity('id-Old', 'alpha')).toBe(1);
    store.toggle('alpha');
    store.createList('Nope');
    store.setQuantity('id-Old', 'alpha', 2);
    await settle();

    expect(store.lists).toEqual([]);
    expect({ ...localStorage }).toEqual(before);
  });

  it('picks up the identity when it arrives after the store started', async () => {
    localStorage.setItem(
      `${LISTS}:${BUYER}`,
      JSON.stringify([legacyList('Mine', [])]),
    );
    renderedFor(null);
    const store = useFavoritesStore();
    store.initialize();
    expect(store.lists).toEqual([]);

    renderedFor(BUYER);
    await settle();
    expect(store.lists.map((l) => l.name)).toEqual(['Mine']);
  });

  it("keeps every operation on the owner's own lists", async () => {
    renderedFor(BUYER);
    const store = useFavoritesStore();
    store.initialize();

    store.add('alpha');
    store.add('beta');
    store.remove('alpha');
    expect(store.items).toEqual(['beta']);
    store.clear();
    expect(store.items).toEqual([]);
    store.add('gone');
    store.add('kept');
    store.pruneStaleAliases(['kept']);
    expect(store.items).toEqual(['kept']);

    expect(store.createList('   ')).toBeNull();
    const one = store.createList('  One  ')!;
    const two = store.createList('Two')!;
    expect(store.lists.map((l) => l.name)).toEqual(['One', 'Two']);
    store.renameList(one.id, 'First');
    expect(store.getListById(one.id)?.name).toBe('First');
    expect(store.getListById(two.id)?.name).toBe('Two');
    store.addItemToList(one.id, 'alpha');
    expect(store.getListById(one.id)?.items).toEqual(['alpha']);
    store.addItemToList(two.id, 'alpha');
    expect(store.productListIds('alpha')).toEqual([one.id, two.id]);
    store.removeItemFromList(two.id, 'alpha');
    expect(store.getListById(two.id)?.items).toEqual([]);
    store.deleteList(two.id);
    expect(store.lists.map((l) => l.name)).toEqual(['First']);

    renderedFor(OTHER_BUYER);
    await settle();
    renderedFor(BUYER);
    await settle();
    expect(store.items).toEqual(['kept']);
    expect(store.lists.map((l) => l.name)).toEqual(['First']);
  });

  it('keeps saving quantities after the scope that first read them ends', async () => {
    renderedFor(BUYER);
    const store = useFavoritesStore();
    const caller = effectScope();
    caller.run(() => store.initialize());
    caller.stop();
    const list = store.createList('Mine')!;
    store.addItemToList(list.id, 'alpha');

    store.setQuantity(list.id, 'alpha', 3);
    await settle();

    expect(JSON.parse(localStorage.getItem(`${QUANTITIES}:${BUYER}`)!)).toEqual(
      { [list.id]: { alpha: 3 } },
    );
  });

  describe('lists saved before they had an owner', () => {
    beforeEach(() => {
      localStorage.setItem(
        LISTS,
        JSON.stringify([
          { ...legacyList('Favorites', ['fav']), id: FAVORITES_LIST_ID },
          legacyList('Old', ['alpha']),
        ]),
      );
      localStorage.setItem(
        QUANTITIES,
        JSON.stringify({ 'id-Old': { alpha: 7 } }),
      );
    });

    it('go to the first buyer who signs in, once', async () => {
      renderedFor(BUYER);
      const store = useFavoritesStore();
      store.initialize();

      expect(store.lists.map((l) => l.name)).toEqual(['Old']);
      expect(store.items).toEqual(['fav']);
      expect(store.getQuantity('id-Old', 'alpha')).toBe(7);
      expect(localStorage.getItem(LISTS)).toBeNull();
      expect(localStorage.getItem(QUANTITIES)).toBeNull();

      renderedFor(OTHER_BUYER);
      await settle();
      expect(store.lists).toEqual([]);
    });

    it('go to a buyer whose identity arrives after the store started', async () => {
      renderedFor(null);
      const store = useFavoritesStore();
      store.initialize();

      renderedFor(BUYER);
      await settle();
      expect(store.lists.map((l) => l.name)).toEqual(['Old']);
      expect(store.getQuantity('id-Old', 'alpha')).toBe(7);
    });

    it('never go to a rep, and stay for a buyer after it', async () => {
      renderedFor(REP_AT_CUSTOMER, REP);
      const store = useFavoritesStore();
      store.initialize();

      expect(store.lists).toEqual([]);
      expect(localStorage.getItem(LISTS)).not.toBeNull();
      expect(localStorage.getItem(QUANTITIES)).not.toBeNull();

      renderedFor(BUYER);
      await settle();
      expect(store.lists.map((l) => l.name)).toEqual(['Old']);
    });

    it('go to the buyer also when no quantity was ever saved', () => {
      localStorage.removeItem(QUANTITIES);
      renderedFor(BUYER);
      const store = useFavoritesStore();
      store.initialize();

      expect(store.lists.map((l) => l.name)).toEqual(['Old']);
      expect(store.getQuantity('id-Old', 'alpha')).toBe(1);
      expect(localStorage.getItem(`${QUANTITIES}:${BUYER}`)).toBeNull();
    });

    it('do not go to a buyer who already has lists of its own', () => {
      localStorage.setItem(
        `${LISTS}:${BUYER}`,
        JSON.stringify([legacyList('Mine', [])]),
      );
      renderedFor(BUYER);
      const store = useFavoritesStore();
      store.initialize();

      expect(store.lists.map((l) => l.name)).toEqual(['Mine']);
      expect(localStorage.getItem(LISTS)).not.toBeNull();
    });
  });
});
