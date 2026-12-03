---
title: Buyer markets from getUser.availableChannels, by market id
status: accepted
created: 2026-06-04
updated: 2026-12-03
author: '@geins-io'
tags: [auth, market, currency, multi-market]
---

# ADR-020: Buyer markets from getUser.availableChannels, by market id

## Context

A business buyer's product catalog and prices resolve per market, and each
market is bound to a currency. A buyer left on a market whose currency none of
their prices are in sees an empty catalog.

A Geins market has an **id** (`DK|DKK`: country and currency) and an **alias**
(`dk`: the country only). Aliases are not unique per channel: one channel can
hold `DK|SEK`, `DK|EUR` and `DK|DKK`, all with alias `dk`. The Merchant API
takes either as `marketId`; for a shared alias it serves the first market with
it, in channel order. The store settings list the aliases only.

Geins builds `getUser.availableChannels[].availableMarkets[]` as follows:

1. It starts from every active market of the user's channel.
2. For an active buyer, the markets are filtered by the company's set-up:
   - one of the company's channels must match;
   - the country of a shipping, or billing-and-shipping, address must match
     (a billing-only address does not count);
   - with "Restrict to assigned price lists" on the company, the currency must
     match one of the company's price lists;
   - with "Restrict to assigned price lists" on the buyer, the currency must
     match one of the buyer's assigned price lists.
3. A price list without a currency matches every currency.
4. An empty list is possible by design.

Measured on a test company (2026-12-03), the list follows a change in Studio
at once; product prices from a changed price list can take a few minutes.

### History: the delivery-country match

The first version of this decision matched the company's delivery-address
country (`getCompany`) against the channel's markets (`getChannel`), because
`availableChannels` had come back empty for a price-list-restricted buyer.
The rule above explains that case: the buyer's price-list currency had no
market in its delivery country, so the list was correctly empty. The match also
worked by alias, so a buyer could not land on the second market of a shared
alias, and it ignored price lists, so a restricted buyer could land on a market
with no products.

## Decision

**A buyer's markets are `getUser.availableChannels` for the tenant channel, by
market id** (`server/utils/buyer-market.ts`). The delivery-country match is
removed.

**Markets are identified by id; the alias stays the URL segment.** The URL and
the `market` cookie keep the alias. A `market-id` cookie chooses among the
markets that share it (`server/utils/market-id.ts`):

- The URL's alias always wins. `market-id` counts only when it is one of the
  alias's markets; otherwise the first market with the alias, in channel order,
  is used and `market-id` is rewritten.
- For a signed-in buyer, only the buyer's markets count, in the buyer's order.
- Every Geins call sends the resolved id (`getRequestMarket`), and every call to
  our own `/api` routes carries it as `?market=`
  ([ADR-026](026-api-calls-carry-the-page-language.md)).

**Sign-in** (`server/utils/buyer-market-resolver.ts`, also run on
`/api/auth/me` and at the start of a rep's customer session) keeps the buyer
on the current market when it is theirs. Otherwise it moves them to their first
market of the current alias, else to their first market, and sets the cookies.
It answers `market` and `marketId` only on a move, so the client reloads only
then, and always answers the buyer's `markets` for the switcher.

**The deep-link guard** (`server/middleware/01.buyer-market.ts`) narrows the
market id of a page to the buyer's market with that alias, without a redirect.
A URL whose alias has no buyer market is redirected to the buyer's first market.

**The switcher** shows one row per market id, labelled with its own currency.
A signed-in buyer sees only their markets, and no switcher with one.

**An empty or unreadable list fails open** everywhere: no move, no redirect,
every market in the switcher.

## Consequences

- Every channel market is reachable, including markets that share a country,
  and the label always matches the currency the page is served in.
- A restricted buyer lands on a market their price lists cover, not merely the
  one in their country.
- A buyer whose set-up matches no market gets an empty list, and sees every
  market. That is a set-up gap in Studio, not something the storefront can
  resolve. The portal reads the list as given and does not rebuild the rule.
- The minutes after a Studio change can disagree: the list moves at once,
  prices follow later.
- Page URLs whose alias names several markets are not shared-cacheable
  ([ADR-010](010-navigation-performance.md)).
- Each page and each `/api` call that names a market reads the channel markets
  from a per-storefront cache (`server/utils/channel-markets.ts`), cleared by
  the config webhook. A failed read falls back to the alias, which Geins serves
  as the first market with it.
