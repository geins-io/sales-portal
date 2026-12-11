import { defineStore } from 'pinia';
import type { EffectScope, Ref } from 'vue';
import { useStorage } from '@vueuse/core';
import { ListsSession, FAVORITES_LIST_ID } from '@geins/crm';
import type { ProductList } from '@geins/crm';
import type { StorageInterface } from '@geins/core';
import { LOCAL_STORAGE_KEYS } from '#shared/constants/storage';
import { ANONYMOUS_PAGE_IDENTITY } from '#shared/utils/page-identity';
import { useAuthStore } from '~/stores/auth';

const { SAVED_LISTS, SAVED_LIST_QUANTITIES } = LOCAL_STORAGE_KEYS;

/** List id, then product alias. */
type Quantities = Record<string, Record<string, number>>;

/** Each identity's own copy of a key; the bare key is the lists saved before owners. */
function ownedKey(key: string, owner: string): string {
  return `${key}:${owner}`;
}

/** The SDK's storage, under the owner's own keys. */
class OwnedLocalStorage implements StorageInterface {
  constructor(private readonly owner: string) {}

  get(key: string): string | undefined {
    return localStorage.getItem(ownedKey(key, this.owner)) ?? undefined;
  }

  set(key: string, value: string): void {
    localStorage.setItem(ownedKey(key, this.owner), value);
  }

  remove(key: string): void {
    localStorage.removeItem(ownedKey(key, this.owner));
  }
}

/** The signed-in identity the page was rendered for; none for a visitor. */
function ownerOf(pageIdentity: string | null): string | null {
  return pageIdentity === ANONYMOUS_PAGE_IDENTITY ? null : pageIdentity;
}

/**
 * Lists saved before they had an owner go once to the first buyer with none
 * of its own. Never to a rep: they may hold several customers' lists.
 */
function adoptOwnerlessLists(owner: string): void {
  const lists = localStorage.getItem(SAVED_LISTS);
  if (lists === null) return;
  if (localStorage.getItem(ownedKey(SAVED_LISTS, owner)) !== null) return;
  localStorage.setItem(ownedKey(SAVED_LISTS, owner), lists);
  localStorage.removeItem(SAVED_LISTS);
  const quantities = localStorage.getItem(SAVED_LIST_QUANTITIES);
  if (quantities !== null) {
    localStorage.setItem(ownedKey(SAVED_LIST_QUANTITIES, owner), quantities);
    localStorage.removeItem(SAVED_LIST_QUANTITIES);
  }
}

export const useFavoritesStore = defineStore('favorites', () => {
  const authStore = useAuthStore();
  const items = ref<string[]>([]);
  const count = computed(() => items.value.length);

  // All custom lists (excludes the built-in favorites list). Surfaces
  // the ListsSession state reactively so the AddToListDialog can render
  // + react to additions / removals without subscribing directly to the
  // SDK session.
  const lists = ref<ProductList[]>([]);
  const favorites = ref<ProductList | null>(null);

  /** Whose lists the store shows and writes; none reads and writes nothing. */
  let owner: string | null = null;
  let session: ListsSession | null = null;

  // Only quantities other than 1 are stored; a missing entry reads as 1.
  // One storage ref per owner, read the moment the owner is set: a ref that
  // switched keys later would let a write land under the new owner's key.
  const quantitiesStore = shallowRef<{ ref: Ref<Quantities> }>({
    ref: ref({}),
  });
  const quantities = () => quantitiesStore.value.ref.value;
  const storeQuantities = (next: Quantities) => {
    quantitiesStore.value.ref.value = next;
  };
  let quantitiesScope: EffectScope | null = null;

  function getSession(): ListsSession | null {
    if (!session) setOwner(ownerOf(authStore.pageIdentity));
    return session;
  }

  function setOwner(next: string | null) {
    if (import.meta.server || next === owner) return;
    if (next && !authStore.isSalesRep) adoptOwnerlessLists(next);
    owner = next;
    quantitiesScope?.stop();
    quantitiesScope = null;
    let stored = ref<Quantities>({});
    if (next) {
      quantitiesScope = effectScope(true);
      stored =
        quantitiesScope.run(() =>
          useStorage<Quantities>(
            ownedKey(SAVED_LIST_QUANTITIES, next),
            {},
            undefined,
            { writeDefaults: false },
          ),
        ) ?? stored;
    }
    quantitiesStore.value = { ref: stored };
    session = next
      ? new ListsSession({ storage: new OwnedLocalStorage(next) })
      : null;
    syncFromSession();
  }

  // Register and sign-out change the identity without a page load.
  watch(
    () => authStore.pageIdentity,
    (identity) => setOwner(ownerOf(identity)),
  );

  function syncFromSession() {
    const s = getSession();
    if (!s) {
      items.value = [];
      lists.value = [];
      favorites.value = null;
      return;
    }
    const fav = s.favorites;
    favorites.value = fav;
    items.value = fav.items;
    const allLists = s.getLists();
    lists.value = allLists.filter((l) => l.id !== FAVORITES_LIST_ID);
    pruneQuantities(allLists);
  }

  function pruneQuantities(allLists: ProductList[]) {
    const kept: Record<string, Record<string, number>> = {};
    let changed = false;
    for (const [listId, byAlias] of Object.entries(quantities())) {
      const list = allLists.find((l) => l.id === listId);
      const keptAliases: Record<string, number> = {};
      for (const [alias, qty] of Object.entries(byAlias ?? {})) {
        if (list?.items.includes(alias)) keptAliases[alias] = qty;
        else changed = true;
      }
      if (Object.keys(keptAliases).length > 0) kept[listId] = keptAliases;
      else changed = true;
    }
    if (changed) storeQuantities(kept);
  }

  function initialize() {
    syncFromSession();
  }

  // Hydration is driven by `app/plugins/favorites-init.client.ts`, which
  // runs after Pinia restores the SSR payload. Calling `initialize()`
  // inside this factory would race that restore and lose the
  // localStorage state. See `docs/patterns/lists.md`.

  function toggle(productId: string): boolean {
    const s = getSession();
    if (!s) return false;
    const result = s.toggleFavorite(productId);
    syncFromSession();
    return result;
  }

  function add(productId: string) {
    const s = getSession();
    if (!s) return;
    s.addItem(FAVORITES_LIST_ID, productId);
    syncFromSession();
  }

  function remove(productId: string) {
    const s = getSession();
    if (!s) return;
    s.removeItem(FAVORITES_LIST_ID, productId);
    syncFromSession();
  }

  function clear() {
    const s = getSession();
    if (!s) return;
    s.clearItems(FAVORITES_LIST_ID);
    syncFromSession();
  }

  function isFavorite(productId: string): boolean {
    // Read from reactive items array so Vue tracks dependency changes
    return items.value.includes(productId);
  }

  // --- Custom list operations (backing the AddToListDialog) ---------------

  /**
   * Create a new custom list. Returns the created list, or null on
   * server render / empty name. Sync happens before the return value
   * so callers can immediately reference it in reactive state.
   */
  function createList(name: string): ProductList | null {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const s = getSession();
    if (!s) return null;
    const created = s.createList(trimmed);
    syncFromSession();
    return created;
  }

  /**
   * Add a product to a specific list. Accepts the built-in favorites
   * list id too, so the dialog can treat favorites uniformly.
   */
  function addItemToList(listId: string, productId: string) {
    const s = getSession();
    if (!s) return;
    s.addItem(listId, productId);
    syncFromSession();
  }

  /** Remove a product from a specific list. */
  function removeItemFromList(listId: string, productId: string) {
    const s = getSession();
    if (!s) return;
    s.removeItem(listId, productId);
    syncFromSession();
  }

  /** IDs of all lists that currently contain `productId`. */
  function productListIds(productId: string): string[] {
    const s = getSession();
    if (!s) return [];
    return s
      .getLists()
      .filter((l) => l.items.includes(productId))
      .map((l) => l.id);
  }

  /** Delete a custom list by id. No-op for the built-in favorites list. */
  function deleteList(listId: string) {
    if (listId === FAVORITES_LIST_ID) return;
    const s = getSession();
    if (!s) return;
    s.deleteList(listId);
    syncFromSession();
  }

  /** Rename a custom list. No-op for the built-in favorites list. */
  function renameList(listId: string, name: string) {
    if (listId === FAVORITES_LIST_ID) return;
    const trimmed = name.trim();
    if (!trimmed) return;
    const s = getSession();
    if (!s) return;
    s.renameList(listId, trimmed);
    syncFromSession();
  }

  function getQuantity(listId: string, productId: string): number {
    const qty = quantities()[listId]?.[productId];
    return typeof qty === 'number' && Number.isInteger(qty) && qty >= 1
      ? qty
      : 1;
  }

  function setQuantity(listId: string, productId: string, qty: number) {
    if (!session) return;
    const value = Number.isFinite(qty) ? Math.max(1, Math.floor(qty)) : 1;
    const siblings = Object.entries(quantities()[listId] ?? {}).filter(
      ([alias]) => alias !== productId,
    );
    const byAlias = Object.fromEntries(
      value === 1 ? siblings : [...siblings, [productId, value]],
    );
    const otherLists = Object.entries(quantities()).filter(
      ([id]) => id !== listId,
    );
    storeQuantities(
      Object.fromEntries(
        Object.keys(byAlias).length > 0
          ? [...otherLists, [listId, byAlias]]
          : otherLists,
      ),
    );
  }

  /** Look up a single list by id (favorites or custom). */
  function getListById(listId: string): ProductList | null {
    if (listId === FAVORITES_LIST_ID) return favorites.value;
    return lists.value.find((l) => l.id === listId) ?? null;
  }

  /**
   * Remove any stored alias that is not present in `foundAliases`.
   *
   * Called after a successful `/api/products/by-aliases` response so the
   * badge count matches the number of products that actually rendered. Aliases
   * that returned null from the API are stale (deleted / renamed products) and
   * have no value staying in localStorage. Each removal goes through the SDK
   * session so the change persists across page loads.
   */
  function pruneStaleAliases(foundAliases: string[]) {
    const found = new Set(foundAliases);
    const stale = items.value.filter((alias) => !found.has(alias));
    if (stale.length === 0) return;
    const s = getSession();
    if (!s) return;
    for (const alias of stale) {
      s.removeItem(FAVORITES_LIST_ID, alias);
    }
    syncFromSession();
  }

  return {
    items,
    count,
    lists,
    favorites,
    initialize,
    toggle,
    add,
    remove,
    clear,
    isFavorite,
    createList,
    addItemToList,
    removeItemFromList,
    productListIds,
    deleteList,
    renameList,
    getListById,
    getQuantity,
    setQuantity,
    pruneStaleAliases,
  };
});
