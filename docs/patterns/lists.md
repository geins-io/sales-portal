# Saved lists — client-only

Saved lists (favorites + custom named lists) are **client-side only**.
Persistence is the SDK's `@geins/crm` `ListsSession`, which stores lists
in browser `localStorage`. There is **no server API**, no database, no
cross-device sync. By design.

## Why

Geins doesn't expose a saved-lists API and isn't building one. Lists
are a low-stakes scratchpad feature — building our own persistence
service for them would mean a database, migrations, auth scoping,
backups, scaling. Out of scope for a "thin layer over Geins" project.

The SDK already solves it. Same paradigm as Ralph and any other Geins
client. If Geins ever ships a server-side lists API, the SDK
abstraction lets us upgrade without changing consumer code.

## Per identity

Lists, favourites and quantities belong to who the page is for: a buyer, or
a rep working for one company (the rep's own company and each customer are
separate). Each identity's lists sit under its own keys,
`geins-lists:<identity>` and `saved-list-quantities:<identity>`, where the
identity is the page identity from `/api/auth/me` (`authStore.pageIdentity`):
two hashes, of the person and of the company, with no email or id in clear.

Why: the browser is shared by everyone who signs in to it. Without an owner,
the next buyer on a shared computer, or a rep after switching customer, saw
and could order from the previous identity's lists.

- The store follows the page's identity, not the cookies. A tab rendered for
  one identity keeps writing that identity's lists after another tab signs in
  someone else.
- A signed-out visitor, or a page whose identity is unknown, has no lists:
  nothing is read or written. A visitor has no list UI anyway.
- Sign-in and a rep's switch are full page loads. Register and sign-out
  change the identity in place; the store watches it and reloads the lists.
- Lists saved before they had an owner (the bare keys) go once to the first
  buyer who signs in with no lists of its own. Never to a rep: a rep's old
  lists may hold several customers'. They stay unshown under the bare keys.
- The SDK's `favorites` getter writes an empty favourites list when it reads
  none, so the store builds an SDK session only for a known owner.

## Trade-offs we accept

- **No cross-device sync.** A list created on desktop doesn't appear
  on the user's phone. Lists are per identity, per browser. For B2B use, this is arguably correct — different
  employees of the same org have different scratchpads.
- **localStorage limits.** Effectively unbounded for any reasonable
  list count. Lost when the user clears browser storage.
- **Item metadata lives beside the list, not in it.** The SDK stores items
  as product alias strings only. The one thing we keep per item is a
  quantity, under our own `saved-list-quantities:<identity>` key
  (`{ [listId]: { [alias]: qty } }`), never inside the SDK's `geins-lists`
  format. Only quantities other than 1 are stored, so a missing entry —
  including every list saved before quantities existed — reads as 1. No
  price snapshot, no item description: the UI fetches fresh product data
  when rendering, and prices change at cart-add time anyway.

## What's exposed

`useFavoritesStore` (`app/stores/favorites.ts`) is the single entry
point. It wraps the SDK and exposes a Pinia-style API:

```ts
const store = useFavoritesStore();

// Built-in favorites list (always present, can't be deleted)
store.toggle(productAlias);
store.isFavorite(productAlias);
store.items; // string[] — favorited aliases
store.count; // number

// Custom named lists
store.lists; // ProductList[] — excludes favorites
store.favorites; // ProductList | null — the favorites list itself
store.getListById(id); // ProductList | null
store.createList(name); // ProductList | null
store.renameList(id, name);
store.deleteList(id);
store.addItemToList(listId, alias);
store.removeItemFromList(listId, alias);
store.productListIds(alias); // string[] — lists containing this product

// Per-item quantities (saved-list detail)
store.getQuantity(listId, alias); // number, 1 when nothing is stored
store.setQuantity(listId, alias, qty); // 1 removes the stored entry
```

All operations are synchronous (localStorage). The store auto-syncs
its reactive state from the SDK after each mutation, and the same sync
drops the quantity of any item or list that no longer exists — so a
removed and re-added item starts at 1 again.

## Consumers

| Location                                                                               | Purpose                                                                                                                                                                                                         |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app/components/shared/AddToListDialog.vue` (used by `ProductCard` + `ProductDetails`) | Star button on product cards opens this; pick which list(s) the product belongs to, including a one-click "Create new list" path.                                                                               |
| `app/pages/portal/favorites.vue`                                                       | Renders the built-in favorites list as a product grid.                                                                                                                                                          |
| `app/pages/portal/lists.vue`                                                           | Lists overview — search by name, create new list.                                                                                                                                                               |
| `app/pages/portal/saved-lists/[id].vue`                                                | List detail — items as rows with a stored quantity, rename / delete / add-all-to-cart / remove individual items. The total and both cart actions use the quantity. Items render via `/api/products/by-aliases`. |
| `app/pages/portal/index.vue`                                                           | Portal landing page widget — "Your Lists" with the 5 most recent.                                                                                                                                               |

## SSR behaviour

`localStorage` is browser-only. On SSR:

- `useFavoritesStore` initialises empty (`items = []`, `lists = []`, `favorites = null`).
- Hydration is driven by `app/plugins/favorites-init.client.ts`, which calls `store.initialize()` once the app boots on the client.
- Pages that depend on list contents (favorites, saved-lists detail) SSR with empty state and fill in after hydration.

### Hydration ordering trap (read this before adding similar stores)

It looks tempting to call `initialize()` from inside the Pinia setup factory, gated on `import.meta.client`:

```ts
// DO NOT DO THIS in setup-style Pinia stores
if (import.meta.client) {
  initialize();
}
```

In Nuxt with Pinia, the factory runs on the client AFTER SSR but BEFORE Pinia restores the serialised SSR payload (`nuxtApp.payload.pinia`). Whatever the factory writes to refs gets clobbered moments later by the empty server state. The visible symptom is "data appears only after the first mutation" — the first mutation triggers a fresh sync, which finally lands.

Canonical fix: a `*.client.ts` Nuxt plugin that calls the store's `initialize()` action. Plugins run after Pinia is fully hydrated, so reads from `localStorage` (or any client-only source) stick. See `app/plugins/favorites-init.client.ts` for the reference shape — apply the same pattern to any future client-storage-backed Pinia store.

A VueUse `useStorage` ref returned as Pinia state has the same trap: the payload restore overwrites it with the server's empty object and `useStorage` writes that back. Return it through `skipHydrate()`, or keep it out of the returned state. The saved-list quantities do the latter: one `useStorage` ref per owner, made in its own effect scope when the owner is set, so a write can never land under another owner's key.

## Why this is NOT in the merchant API config layer

Lists are **runtime user state**, not tenant configuration. The CMS
slot / menu registry from `cms-config.md` is for tenant-configurable
content areas. Lists are per-user, per-device. Different concept,
different storage model.
