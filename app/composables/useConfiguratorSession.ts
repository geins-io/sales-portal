import {
  defaultDocument,
  defaultWindow,
  useEventListener,
  useIdle,
  useIntervalFn,
  until,
  watchThrottled,
  type WindowEventName,
} from '@vueuse/core';
import { onScopeDispose, ref } from 'vue';
import type {
  CommittedConfiguration,
  Configuration,
  ConfigurationChange,
} from '#shared/types/configurator';
import { isBrowser } from '~/utils/client-helpers';
import { RENEW_LEAD_MS, renewDue } from '~/utils/configurator-page';
import type { Quote, QuoteAddTarget } from '#shared/types/quote';
import { choicesOf, type OrderRowRef } from '~/utils/configurator-replay';
import type { QuoteLineRef } from '~/utils/configurator-quote';

// ---------------------------------------------------------------------------
// One configuration session: create it, post every choice as a batch, commit
// or release it. While the buyer is at work on the page it is renewed
// silently before it runs out; nothing about that is on screen. Given a way to
// add a line, a commit also puts the committed configuration in the cart and
// carries on in a session reopened from that line, so the page stays a live
// configurator after every add.
//
// A session can also edit a configured line: it is reopened from the line, and
// a commit then puts the new configuration on that same line instead of adding
// one. The line keeps its old configuration until that swap has answered.
//
// A configured line of a quotation draft is edited the same way, with two
// differences. Its choices are replayed into a new session rather than
// reopened. And its commit is the server's: one request commits the session and
// puts it on that line in its place, so the page never holds a committed id.
//
// The rule engine runs server-side and is not on the wire, so nothing here
// interprets a document. A change response is the whole re-evaluated state and
// replaces what is held; patching it locally would invent an outcome the
// provider never returned.
//
// Expiry is a state, not a failure: a session that answers 410 is gone and the
// page renders a way to start over, with the choices it last held. A session
// that was committed or released is `closed` instead, and nothing more is sent
// to it — which is what keeps the same 410 from telling a buyer who just
// ordered that their session ran out.
// ---------------------------------------------------------------------------

export type ConfiguratorSessionStatus =
  'idle' | 'active' | 'expired' | 'closed';

/** What counts as the buyer at work on the page. A moving cursor does not. */
const ACTIVITY_EVENTS: WindowEventName[] = [
  'pointerdown',
  'keydown',
  'wheel',
  'touchmove',
  'scroll',
];

/** How often the page asks whether a renew is due; asking sends nothing. */
const RENEW_CHECK_MS = 30_000;

/**
 * How often the buyer's activity asks it, between those checks. A renew that
 * fails leaves it due, so without this a scroll would send one per answer.
 */
const ACTIVITY_CHECK_MS = 5_000;

/** A change batch, a commit with its add, or anything else `run` sends. */
type RunKind = 'change' | 'commit' | 'other';

export interface ConfiguratorSessionError {
  status: number;
  message: string;
  /** The portal's error code, which the production body keeps. */
  code?: string;
}

interface RequestFailure {
  name?: string;
  message?: string;
  status?: number;
  statusCode?: number;
  data?: {
    message?: string;
    statusMessage?: string;
    data?: { code?: unknown };
  };
}

/** An abandoned request is not a failure the page should be told about. */
function wasAborted(cause: unknown): boolean {
  return (cause as RequestFailure).name === 'AbortError';
}

function describe(cause: unknown): ConfiguratorSessionError {
  const failed = cause as RequestFailure;
  const code = failed.data?.data?.code;
  return {
    status: failed.statusCode ?? failed.status ?? 0,
    message:
      failed.data?.message ??
      failed.data?.statusMessage ??
      failed.message ??
      'the request failed',
    ...(typeof code === 'string' ? { code } : {}),
  };
}

/** A configured cart line, by its cart and its own id. */
export interface CartLineRef {
  cartId: string;
  itemId: string;
}

export interface ConfiguratorSessionOptions {
  /**
   * Puts a committed configuration in the cart and answers the line, or none
   * when the cart does not say. Throws when the add fails.
   */
  addLine?: (committed: CommittedConfiguration) => Promise<CartLineRef | null>;
  /**
   * Puts a committed configuration on the line being edited and answers it.
   * Throws when the swap fails, which leaves the line as it was.
   */
  replaceLine?: (
    committed: CommittedConfiguration,
    line: CartLineRef,
  ) => Promise<CartLineRef | null>;
  /**
   * The page came back from the back-forward cache after its session was
   * deleted on leaving, and has to open one again.
   */
  onReturn?: () => void;
  /** A commit was put on the quotation draft line the session was opened from. */
  onQuoteSaved?: (quote: Quote) => void;
}

/**
 * Why an edit is not on the line's own choices: the line's configuration
 * cannot be reopened, so the buyer configures it again from nothing; or the
 * line is not one this buyer can edit any more, so the page is an ordinary one;
 * or the buyer may not change quote request drafts at all.
 */
export type ConfiguratorEditNotice =
  'not_reopenable' | 'line_gone' | 'not_editable';

/**
 * What a failed reopen for an edit means. The line is read as gone only by the
 * portal's codes for the line and the cart: a 404 or a 403 alone could be an
 * unknown configuration, a buyer the provider refuses or a catalogue tenant.
 * Anything else — the provider's replay budget, a timeout, an unreachable
 * backend — is worth another try, so it stays an error the page offers a retry
 * for.
 */
export function reopenFailure(
  failure: ConfiguratorSessionError,
): ConfiguratorEditNotice | null {
  if (failure.status === 422) return 'not_reopenable';
  if (failure.code === 'CART_LINE_GONE' || failure.code === 'CART_NOT_OWN') {
    return 'line_gone';
  }
  return null;
}

/**
 * The same for a draft line: gone, sent with its draft, in a draft this
 * storefront cannot open it in, or worth another try.
 */
function draftReopenFailure(
  failure: ConfiguratorSessionError,
): ConfiguratorEditNotice | null {
  if (failure.code === QUOTE_LINE_GONE) return 'line_gone';
  if (failure.code === 'QUOTE_LINE_NOT_EDITABLE') return 'not_editable';
  return null;
}

const QUOTE_LINE_GONE = 'QUOTE_LINE_GONE';

/** A line opened for an edit: its session, or why there is none on its choices. */
type Reopened =
  | { document: Configuration; notice: ConfiguratorEditNotice | null }
  | { document?: undefined; notice: ConfiguratorEditNotice };

export function useConfiguratorSession({
  addLine,
  replaceLine,
  onReturn,
  onQuoteSaved,
}: ConfiguratorSessionOptions = {}) {
  const configuration = ref<Configuration | null>(null);
  /**
   * A committed configuration the page holds: one whose add failed, kept for
   * the retry, or one committed without a way to add.
   */
  const committed = ref<CommittedConfiguration | null>(null);
  /**
   * Set when the session after an add is a fresh one rather than the line
   * reopened, so the page can say the buyer's choices did not come back.
   */
  const notReopened = ref(false);
  /**
   * Set when a session opened from an order row is on the defaults rather than
   * the order's choices.
   */
  const notReplayed = ref(false);
  /**
   * Set when a session restored after an expiry is on the defaults rather
   * than the choices the expired one held.
   */
  const notRestored = ref(false);
  /** The cart line being edited, while the page edits one. */
  const editing = ref<CartLineRef | null>(null);
  /** The quotation draft line being edited, while the page edits one. */
  const quoteLine = ref<QuoteLineRef | null>(null);
  /**
   * The cart line the held session was reopened from — the edited one, or the
   * one just added — whose quantity the page follows. None for a session
   * started, replayed or restored.
   */
  const source = ref<CartLineRef | null>(null);
  /**
   * A choice was sent to the held session since it was opened. A quantity
   * alone is the page following a line, not the buyer choosing.
   */
  const changed = ref(false);
  const editNotice = ref<ConfiguratorEditNotice | null>(null);
  const status = ref<ConfiguratorSessionStatus>('idle');
  const busy = ref(false);
  const error = ref<ConfiguratorSessionError | null>(null);

  // The idle flag itself is not read: only when the buyer last did something.
  // Its own timer outlives the scope unless stopped.
  const { lastActive, stop: stopIdle } = useIdle(RENEW_LEAD_MS, {
    events: ACTIVITY_EVENTS,
    listenForVisibilityChange: false,
  });
  /** When the session last answered with a new `expiresAt`. */
  let lastContact = 0;
  useIntervalFn(() => void renewQuietly(), RENEW_CHECK_MS);
  watchThrottled(lastActive, () => void renewQuietly(), {
    throttle: ACTIVITY_CHECK_MS,
  });
  // A background tab runs its timers about once a minute. Coming back asks at
  // once, without counting as activity.
  useEventListener(defaultDocument, 'visibilitychange', () => {
    if (defaultDocument?.visibilityState === 'visible') void renewQuietly();
  });

  let inFlight: AbortController | null = null;
  let renewing: AbortController | null = null;
  /** What `run` has in flight, which decides whether a press is remembered. */
  let running: RunKind | null = null;
  /**
   * A press on the action made while a change batch was in flight, with the
   * hook its commit runs. One slot: two presses are still one commit.
   */
  let pressed: (() => void) | null = null;

  /**
   * Set once the page has gone. A step that was not in flight then, such as the
   * reopen after an add the page left behind, must not send anything after it.
   */
  let disposed = false;

  /** The session deleted when the buyer left, which is never sent twice. */
  let leftId: string | null = null;

  /**
   * The draft's market, which the server opened a draft line's session in. A
   * session's currency is fixed at its start, so every later call on it is
   * made there, whatever market the page is on. Kept through a failed save:
   * the retry opens its new session there too.
   */
  let sessionMarket: string | null = null;

  /** A session call's options, in the session's market when it has one. */
  function inSessionMarket<T extends object>(options: T): T {
    return sessionMarket
      ? { ...options, query: { market: sessionMarket } }
      : options;
  }

  /**
   * Another tab changed who is signed in. The page says so and leaves; a
   * renew would only be refused again.
   */
  let identityChanged = false;

  /**
   * Deletes the open session when the buyer leaves. Outside `run`, which
   * refuses once the page has gone, and `keepalive` so the request outlives a
   * closed tab. Not during a commit or its add: the session is still active
   * then, with an id that has been committed.
   */
  function leave(): void {
    const id = liveId();
    if (!id || id === leftId || running === 'commit') return;
    drop(id);
  }

  /** Deletes a session without waiting for the answer or telling a failure. */
  function drop(id: string): void {
    leftId = id;
    void Promise.resolve(
      $fetch(
        `/api/configurations/${id}`,
        inSessionMarket({ method: 'DELETE' as const, keepalive: true }),
      ),
    ).catch(() => {});
  }

  // An in-app navigation unmounts the page; a closed tab or a full load only
  // hides the document.
  useEventListener(defaultWindow, 'pagehide', leave);
  // A page the back-forward cache brings back holds the session it deleted.
  useEventListener(defaultWindow, 'pageshow', (event: PageTransitionEvent) => {
    const held = configuration.value;
    if (!event.persisted || !held || held.configurationId !== leftId) return;
    leftId = null;
    pressed = null;
    configuration.value = null;
    source.value = null;
    notReopened.value = false;
    notReplayed.value = false;
    notRestored.value = false;
    status.value = 'idle';
    onReturn?.();
  });

  onScopeDispose(() => {
    leave();
    disposed = true;
    pressed = null;
    inFlight?.abort();
    renewing?.abort();
    stopIdle();
  });

  /**
   * The one place a request is made. While a batch is in flight the form is
   * locked and a second one is dropped rather than queued: the response is the
   * whole state, so two batches in the air would race over what the buyer sees.
   */
  async function run<T>(
    task: (signal: AbortSignal) => Promise<T>,
    kind: RunKind = 'other',
  ): Promise<T | undefined> {
    if (busy.value || disposed) return undefined;

    const controller = new AbortController();
    inFlight = controller;
    running = kind;
    busy.value = true;
    error.value = null;

    try {
      return await task(controller.signal);
    } catch (cause) {
      if (wasAborted(cause)) return undefined;
      const failure = describe(cause);
      // With a record held the session is finished; a 410 then belongs to the
      // add and is a failure like any other.
      if (failure.status === 410 && !committed.value) {
        status.value = 'expired';
      } else {
        error.value = failure;
        // Every later call on a session priced in another currency is refused
        // the same way, its release included, which would keep it active and
        // stop a new start.
        if (failure.code === 'CURRENCY_MISMATCH') close();
      }
      return undefined;
    } finally {
      inFlight = null;
      running = null;
      busy.value = false;
    }
  }

  /** The id of a session that is still worth talking to. */
  function liveId(): string | null {
    return status.value === 'active' && configuration.value
      ? configuration.value.configurationId
      : null;
  }

  function close(): void {
    status.value = 'closed';
  }

  /**
   * Never during SSR: the same POST runs again after hydration and every page
   * load would leak a session.
   */
  /** What the last start asked for, which a failed reopen starts again. */
  let started: { productId: string; quantity: number } | null = null;

  function hold(
    document: Configuration,
    line: CartLineRef | null = null,
  ): void {
    configuration.value = document;
    source.value = line;
    changed.value = false;
    committed.value = null;
    status.value = 'active';
    lastContact = Date.now();
  }

  async function start(productId: string, quantity = 1): Promise<void> {
    if (!isBrowser() || status.value === 'active') return;
    started = { productId, quantity };
    sessionMarket = null;

    const created = await run((signal) =>
      $fetch<Configuration>('/api/configurations', {
        method: 'POST',
        body: { productId, quantity },
        signal,
      }),
    );
    if (created) hold(created);
  }

  /**
   * A new session holding an order row's choices, which the server replays.
   * Not on the server, for the same reason as `start`.
   */
  async function replay(productId: string, row: OrderRowRef): Promise<void> {
    if (!isBrowser() || status.value === 'active') return;
    started = { productId, quantity: 1 };
    sessionMarket = null;

    const result = await run((signal) =>
      $fetch<{ configuration: Configuration; replayed: boolean }>(
        '/api/configurations/from-order',
        { method: 'POST', body: { productId, ...row }, signal },
      ),
    );
    if (!result) return;
    notReplayed.value = !result.replayed;
    hold(result.configuration);
  }

  /**
   * The line being edited, reopened with its committed choices. Not on the
   * server, for the same reason as `start`.
   */
  async function edit(productId: string, line: CartLineRef): Promise<void> {
    if (!isBrowser() || status.value === 'active') return;
    started = { productId, quantity: 1 };
    sessionMarket = null;
    editing.value = line;
    editNotice.value = null;
    await reopenLine();
  }

  /**
   * The draft line being edited, in a new session the server replays its
   * choices into. Not on the server, for the same reason as `start`.
   */
  async function editQuoteLine(
    productId: string,
    line: QuoteLineRef,
  ): Promise<void> {
    if (!isBrowser() || status.value === 'active') return;
    started = { productId, quantity: 1 };
    sessionMarket = null;
    quoteLine.value = line;
    editNotice.value = null;
    await reopenLine();
  }

  /**
   * A draft line the buyer may not change: held for the way back to the draft,
   * with nothing asked of the server.
   */
  function refuseQuoteLine(line: QuoteLineRef): void {
    sessionMarket = null;
    quoteLine.value = line;
    editNotice.value = 'not_editable';
  }

  /** The cart line's committed configuration, reopened. */
  async function reopenCartLine(
    line: CartLineRef,
    signal: AbortSignal,
  ): Promise<Reopened> {
    const document = await $fetch<Configuration>('/api/configurations/reopen', {
      method: 'POST',
      body: line,
      signal,
    });
    return { document, notice: null };
  }

  /**
   * The draft line's choices in a new session. Choices that did not land leave
   * the session the server made on the defaults, which is held as it is.
   */
  async function reopenQuoteLine(
    productId: string,
    line: QuoteLineRef,
    signal: AbortSignal,
  ): Promise<Reopened> {
    const {
      configuration: document,
      replayed,
      marketId,
    } = await $fetch<{
      configuration: Configuration;
      replayed: boolean;
      marketId?: string;
    }>('/api/configurations/from-quote', {
      method: 'POST',
      body: { productId, ...line },
      signal,
    });
    sessionMarket = marketId ?? null;
    return { document, notice: replayed ? null : 'not_reopenable' };
  }

  /**
   * Opens the line being edited again: first, after a failed try, after the
   * session expired, and to revert. The line itself is untouched until a swap.
   */
  async function reopenLine(): Promise<void> {
    const line = editing.value;
    const draftLine = quoteLine.value;
    const product = started?.productId;
    if ((!line && !draftLine) || !product) return;
    // The page shows loading rather than the expired face while it reopens.
    if (status.value === 'expired') status.value = 'closed';

    const result = await run(async (signal): Promise<Reopened> => {
      try {
        return await (line
          ? reopenCartLine(line, signal)
          : reopenQuoteLine(product, draftLine as QuoteLineRef, signal));
      } catch (cause) {
        const notice = wasAborted(cause)
          ? null
          : (line ? reopenFailure : draftReopenFailure)(describe(cause));
        if (!notice) throw cause;
        return { notice };
      }
    });
    if (!result) return;
    editNotice.value = result.notice;
    if (result.document) return hold(result.document, line);
    // A draft line that is gone leaves nothing to configure: the buyer came
    // from the draft, and the page only offers the way back to it.
    if (!line) return;
    if (result.notice === 'line_gone') editing.value = null;
    if (started) await start(started.productId, started.quantity);
  }

  /** The caller decides when — a measurement field on blur, an option at once. */
  async function applyChanges(changes: ConfigurationChange[]): Promise<void> {
    const id = liveId();
    // The route rejects an empty batch, and there is nothing to re-evaluate.
    if (!id || changes.length === 0) return;
    // `run` would drop it, and the press held for the batch in flight is not
    // this call's to take.
    if (busy.value) return;
    if (changes.some((change) => change.type !== 'quantity')) {
      changed.value = true;
    }

    const updated = await run(
      (signal) =>
        $fetch<Configuration>(
          `/api/configurations/${id}/changes`,
          inSessionMarket({
            method: 'POST' as const,
            body: { changes },
            signal,
          }),
        ),
      'change',
    );
    const press = pressed;
    pressed = null;
    if (!updated) return;
    configuration.value = updated;
    lastContact = Date.now();
    // Validity is the answer's: the page could only judge the document before.
    if (press && updated.isValid === true) await commit(press);
  }

  /**
   * Renews the session when `renewDue` says so. Asked every `RENEW_CHECK_MS`
   * whatever the state, on the buyer's activity and when the tab comes back; a
   * session that is not live answers no. Past expiry it asks the server rather
   * than trust this clock, and only the answer shows the session as expired.
   * Outside `run`, so it never locks the form or drops a buyer's change, and
   * never reports a failure: a session that is gone shows as expired, anything
   * else is tried again on the next check. A batch in flight moves `expiresAt`
   * itself.
   */
  async function renewQuietly(): Promise<void> {
    const id = liveId();
    const held = configuration.value;
    if (!id || !held || busy.value || renewing || disposed || identityChanged) {
      return;
    }
    const due = renewDue({
      expiresAt: held.expiresAt,
      now: Date.now(),
      lastActive: lastActive.value,
      lastContact,
    });
    if (!due) return;

    const controller = new AbortController();
    renewing = controller;
    try {
      const { expiresAt } = await $fetch<{ expiresAt: string }>(
        `/api/configurations/${id}/renew`,
        inSessionMarket({ method: 'POST' as const, signal: controller.signal }),
      );
      const current = configuration.value;
      if (liveId() === id && current) {
        // A batch that answered meanwhile was sent later, and may carry the
        // later expiry; the earlier one would move expiry back.
        if (Date.parse(expiresAt) > Date.parse(current.expiresAt)) {
          current.expiresAt = expiresAt;
        }
        lastContact = Date.now();
      }
    } catch (cause) {
      const failure = describe(cause);
      if (failure.code === 'IDENTITY_CHANGED') identityChanged = true;
      else if (!wasAborted(cause) && failure.status === 410) {
        if (liveId() === id) status.value = 'expired';
      }
    } finally {
      renewing = null;
    }
  }

  /**
   * A new session holding the choices of the one that expired, at its
   * quantity, which the server replays. With no document held there is
   * nothing to restore, and it starts from the defaults. Not on the server,
   * for the same reason as `start`.
   */
  async function restore(productId: string): Promise<void> {
    if (!isBrowser() || status.value === 'active') return;
    const held = configuration.value;
    if (!held) return start(productId);
    started = { productId, quantity: held.quantity };
    // The page shows loading rather than the expired face while it restores.
    status.value = 'closed';

    const result = await run((signal) =>
      $fetch<{ configuration: Configuration; replayed: boolean }>(
        '/api/configurations/restore',
        inSessionMarket({
          method: 'POST' as const,
          body: { productId, quantity: held.quantity, ...choicesOf(held) },
          signal,
        }),
      ),
    );
    if (!result) return;
    notReplayed.value = false;
    notRestored.value = !result.replayed;
    hold(result.configuration);
  }

  /**
   * Adds the record. Once it is in, the document goes too, which the page shows
   * as loading until `carryOn` has a session again. A failed add keeps the
   * record instead, so the retry adds it rather than committing again, which
   * the finished session would refuse.
   */
  async function add(
    record: CommittedConfiguration,
    addTo: NonNullable<ConfiguratorSessionOptions['addLine']>,
  ): Promise<{ line: CartLineRef | null }> {
    try {
      const line = await addTo(record);
      committed.value = null;
      configuration.value = null;
      close();
      return { line };
    } catch (cause) {
      committed.value = record;
      close();
      throw cause;
    }
  }

  /** `add`'s counterpart for an edit: the record goes onto the edited line. */
  async function swap(
    record: CommittedConfiguration,
    line: CartLineRef,
    swapOnto: NonNullable<ConfiguratorSessionOptions['replaceLine']>,
  ): Promise<{ line: CartLineRef | null }> {
    try {
      const swapped = await swapOnto(record, line);
      committed.value = null;
      configuration.value = null;
      editing.value = null;
      editNotice.value = null;
      close();
      return { line: swapped ?? line };
    } catch (cause) {
      committed.value = record;
      close();
      throw cause;
    }
  }

  /** What a commit does with its record: onto the edited line, or a new one. */
  function place(
    record: CommittedConfiguration,
  ): Promise<{ line: CartLineRef | null }> | undefined {
    const line = editing.value;
    if (line && replaceLine) return swap(record, line, replaceLine);
    if (addLine) return add(record, addLine);
    return undefined;
  }

  /**
   * The page after an add: the session reopened from the new line, with the
   * buyer's choices, or a fresh one when there is no line or the reopen fails.
   * Either way the form and its action are back for another add.
   */
  async function carryOn(line: CartLineRef | null): Promise<void> {
    if (line) {
      // A failed reopen is not the buyer's failure: it answers null rather than
      // an error, which would show for a moment before the fresh start. Once
      // the page has gone, `run` sends nothing, the start included.
      const reopened = await run((signal) =>
        $fetch<Configuration>('/api/configurations/reopen', {
          method: 'POST',
          body: line,
          signal,
        }).catch(() => null),
      );
      if (reopened) return hold(reopened, line);
    }
    notReopened.value = true;
    if (started) await start(started.productId, started.quantity);
  }

  /**
   * Commit, then add the line, in one request window: a second press in between
   * would add the same committed id twice, and that gives two lines. The form
   * stays on screen, busy, until the add has answered, so the buyer sees
   * progress from the press to the drawer.
   *
   * A press during a change batch is remembered and runs once the batch has
   * answered, if the answer is valid. `onRun` runs when the commit goes out,
   * not at the press, so a refusal of that batch is still told as one.
   */
  async function commit(onRun?: () => void): Promise<void> {
    if (busy.value) {
      // The blur that sent a typed value started this batch on the same press.
      if (running === 'change') pressed = onRun ?? (() => {});
      return;
    }
    const id = liveId();
    if (!id) return;
    onRun?.();
    notReopened.value = false;
    notReplayed.value = false;
    notRestored.value = false;
    if (quoteLine.value) return saveToQuote(id, quoteLine.value);

    const added = await run(async (signal) => {
      const result = await $fetch<CommittedConfiguration>(
        `/api/configurations/${id}/commit`,
        { method: 'POST', signal },
      );
      const placed = place(result);
      if (placed) return placed;
      committed.value = result;
      close();
      return undefined;
    }, 'commit');
    if (added) await carryOn(added.line);
  }

  /**
   * The server commits the session and puts it on the draft line. A failed
   * save may or may not have committed it, and the page cannot tell, so the
   * session is over either way: deleted quietly and closed, with its document
   * kept for `retryQuoteSave`. A line the draft no longer holds is told as at
   * the open.
   */
  async function saveToQuote(id: string, line: QuoteLineRef): Promise<void> {
    const saved = await run(
      (signal) =>
        $fetch<{ quote: Quote }>(
          `/api/configurations/${id}/quote-line`,
          inSessionMarket({
            method: 'POST' as const,
            body: { productId: started?.productId, ...line },
            signal,
          }),
        ),
      'commit',
    );
    if (saved) {
      close();
      onQuoteSaved?.(saved.quote);
      return;
    }
    const failure = error.value;
    if (!failure) return;
    drop(id);
    close();
    if (failure.code === QUOTE_LINE_GONE) editNotice.value = 'line_gone';
  }

  /**
   * The configuration on screen as a new line of a request draft, or of a new
   * draft. The server commits, which finishes the session, and a draft line
   * cannot be reopened, so the same choices go into a new session.
   *
   * After an add the form stays on screen, busy, until the new session holds
   * them, as after an add to the cart. A failed add may or may not have
   * committed the session, so it is deleted and the choices restored as after
   * an expiry. Answers the draft, or null when nothing was added.
   */
  async function addToQuote(
    target: QuoteAddTarget,
    skuId: number,
  ): Promise<Quote | null> {
    // A press that blurred a typed field started a batch; the add waits for it.
    if (busy.value) await until(busy).toBe(false);
    const id = liveId();
    const held = configuration.value;
    if (!id || held?.isValid !== true || !started) return null;
    const { productId } = started;

    // One run, so the form stays busy from the press to the new session and
    // nothing renews or deletes the session the add commits.
    const result = await run(async (signal) => {
      const { quote } = await $fetch<{ quote: Quote }>(
        `/api/configurations/${id}/quote-add`,
        inSessionMarket({
          method: 'POST' as const,
          body: { skuId, ...target },
          signal,
        }),
      );
      const next = await $fetch<{
        configuration: Configuration;
        replayed: boolean;
      }>(
        '/api/configurations/restore',
        inSessionMarket({
          method: 'POST' as const,
          body: { productId, quantity: held.quantity, ...choicesOf(held) },
          signal,
        }),
      ).catch(() => null);
      return { quote, next };
    }, 'commit');

    if (!result) {
      if (disposed) return null;
      drop(id);
      close();
      await restore(productId);
      return null;
    }
    if (result.next) {
      notReplayed.value = false;
      notRestored.value = !result.next.replayed;
      hold(result.next.configuration);
    } else {
      // The add went in; only the new session failed, so the page starts one
      // and says the choices did not come back.
      close();
      notRestored.value = true;
      await start(productId, held.quantity);
    }
    return result.quote;
  }

  /**
   * A save onto the draft line again, after one that failed: the choices on
   * screen go into a new session, which is saved only if they all came back.
   */
  async function retryQuoteSave(): Promise<void> {
    if (!quoteLine.value || !configuration.value || !started) return;
    const failed = status.value === 'closed';
    if (!failed) return;
    await restore(started.productId);
    if (liveId() && !notRestored.value) await commit();
  }

  /** Sends the kept record again, onto the edited line or as a new one. */
  async function retryAdd(): Promise<void> {
    const record = committed.value;
    if (!record) return;

    const added = await run(() => place(record) ?? Promise.resolve(undefined));
    if (added) await carryOn(added.line);
  }

  /** Back to the line's own choices, still editing it. */
  async function revertEdit(): Promise<void> {
    if (!editing.value && !quoteLine.value) return;
    if (liveId()) {
      await release();
      if (status.value !== 'closed') return;
    }
    await reopenLine();
  }

  /**
   * Leaves the line as it is: the session is released, and the page carries on
   * from the line as after an add, no longer editing it. After a swap that
   * found the line gone there is nothing to carry on from, so the page starts
   * afresh without saying the choices did not come back.
   */
  async function cancelEdit(): Promise<void> {
    const line = editing.value;
    if (!line) return;
    const gone = error.value?.code === 'CART_LINE_GONE';
    if (liveId()) {
      await release();
      if (status.value !== 'closed') return;
    }
    editing.value = null;
    editNotice.value = null;
    committed.value = null;
    if (!gone) return carryOn(line);
    if (started) await start(started.productId, started.quantity);
  }

  async function release(): Promise<void> {
    const id = liveId();
    if (!id) return;

    // The route answers a bare 204, so success is the absence of a throw rather
    // than a body — and leaving the body type to be inferred is what overflows
    // Nitro's route types.
    const released = await run(async (signal) => {
      await $fetch<null>(
        `/api/configurations/${id}`,
        inSessionMarket({ method: 'DELETE' as const, signal }),
      );
      return true;
    });
    if (released) {
      notReopened.value = false;
      notReplayed.value = false;
      notRestored.value = false;
      close();
    }
  }

  return {
    configuration,
    committed,
    notReopened,
    notReplayed,
    notRestored,
    editing,
    quoteLine,
    source,
    changed,
    editNotice,
    status,
    busy,
    error,
    start,
    edit,
    replay,
    editQuoteLine,
    refuseQuoteLine,
    retryQuoteSave,
    restore,
    reopenLine,
    revertEdit,
    cancelEdit,
    applyChanges,
    commit,
    retryAdd,
    release,
    addToQuote,
  };
}
