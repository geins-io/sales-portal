import { randomUUID } from 'node:crypto';
import type {
  CartLineConfiguration,
  LineConfigurationSection,
} from '#shared/types/commerce';
import type {
  CommittedConfiguration,
  Configuration,
  ConfigurationChange,
  CreateConfigurationInput,
} from '#shared/types/configurator';
import type {
  ConfigurableCandidate,
  ConfiguratorBackend,
  ConfiguratorContext,
  ConfiguredCartLine,
} from '../configurator';
import { applyChangeBatch } from './changes';
import { cloneSessionState, createSessionState, evaluate } from './evaluate';
import { findSeed } from './seed';
import { createSessionStore, type StoredSession } from './store';
import { buildCommittedSections } from './committed';
import { buildSummary } from './summary';

// ---------------------------------------------------------------------------
// Fixture backend.
//
// A small in-memory stand-in for the CPQ service: start a session, post every
// choice as a batch, get the whole re-evaluated document back. It exists so the
// portal can build routes and UI against the real flow before the SDK can reach
// the service, and it is meant to be deleted whole when the SDK lands. No Geins
// SDK import belongs in this folder.
// ---------------------------------------------------------------------------

/** How long a session lives from its last change. */
export const SESSION_MINUTES = 20;

/** How long a finished session answers 410 before the id goes back to 404. */
export const DEPARTED_RETENTION_HOURS = 24;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export interface FixtureConfiguratorBackend extends ConfiguratorBackend {
  /** Its lines are plain Geins lines, so it always reads them itself. */
  cartLineConfigurations: NonNullable<
    ConfiguratorBackend['cartLineConfigurations']
  >;
  /** What a committed configuration froze, for a cart line to read back. */
  readCommitted(
    id: string,
    ctx: ConfiguratorContext,
  ): CommittedConfiguration | undefined;
  /** Whether the cart line is one this fixture added, so it can reopen it. */
  ownsLine(cartId: string, itemId: string, ctx: ConfiguratorContext): boolean;
}

export function createFixtureConfiguratorBackend({
  now = Date.now,
}: { now?: () => number } = {}): FixtureConfiguratorBackend {
  const store = createSessionStore(now, DEPARTED_RETENTION_HOURS * HOUR);
  /**
   * Each record with the structure it froze. The structure sits beside the
   * record rather than on it: the record is what a commit answers, and a commit
   * answers no structure.
   */
  const committed = new Map<
    string,
    { record: CommittedConfiguration; sections: LineConfigurationSection[] }
  >();
  /** The state each record was committed from, so a line can be reopened. */
  const committedStates = new Map<
    string,
    Pick<StoredSession, 'seed' | 'state'>
  >();
  /** Which record each added line carries: `hostname|cartId|itemId`. */
  const lines = new Map<string, string>();
  const lineKey = (ctx: ConfiguratorContext, cartId: string, itemId: string) =>
    `${ctx.hostname}|${cartId}|${itemId}`;

  const expiry = () => now() + SESSION_MINUTES * MINUTE;

  const identityOf = (id: string, session: StoredSession) => ({
    configurationId: id,
    expiresAt: new Date(session.expiresAt).toISOString(),
  });

  const documentOf = (id: string, session: StoredSession): Configuration =>
    evaluate(session.seed, session.state, identityOf(id, session));

  return {
    // The fixture is one catalogue for every tenant, so the context is not
    // read here; the seam passes it because a backend that asks the platform
    // will need it. The type is not read either: the seeds stand for ordinary
    // catalogue products, typed `"product"`.
    isConfigurable({ productId }: ConfigurableCandidate): boolean {
      return findSeed(productId) !== undefined;
    },

    async create(
      input: CreateConfigurationInput,
      ctx: ConfiguratorContext,
    ): Promise<Configuration> {
      const seed = findSeed(input.productId);
      if (!seed) {
        throw createAppError(
          ErrorCode.NOT_FOUND,
          `'${input.productId}' is not a configurable product`,
        );
      }

      const id = randomUUID();
      const session: StoredSession = {
        seed,
        state: createSessionState(input.quantity),
        expiresAt: expiry(),
      };
      store.put(ctx.hostname, id, session);
      return documentOf(id, session);
    },

    async get(id: string, ctx: ConfiguratorContext): Promise<Configuration> {
      return documentOf(id, store.require(ctx.hostname, id));
    },

    async applyChanges(
      id: string,
      changes: ConfigurationChange[],
      ctx: ConfiguratorContext,
    ): Promise<Configuration> {
      const session = store.require(ctx.hostname, id);
      session.state = applyChangeBatch(
        session.seed,
        session.state,
        identityOf(id, session),
        changes,
      );
      session.expiresAt = expiry();
      return documentOf(id, session);
    },

    async renew(
      id: string,
      ctx: ConfiguratorContext,
    ): Promise<{ expiresAt: string }> {
      const session = store.require(ctx.hostname, id);
      session.expiresAt = expiry();
      return { expiresAt: new Date(session.expiresAt).toISOString() };
    },

    async release(id: string, ctx: ConfiguratorContext): Promise<void> {
      store.require(ctx.hostname, id).departedAt = now();
    },

    async commit(
      id: string,
      ctx: ConfiguratorContext,
    ): Promise<CommittedConfiguration> {
      const session = store.require(ctx.hostname, id);
      const config = documentOf(id, session);
      if (!config.isValid) {
        throw createAppError(
          ErrorCode.VALIDATION_ERROR,
          'The configuration is not complete',
        );
      }

      const record: CommittedConfiguration = {
        committedConfigurationId: randomUUID(),
        configurationId: id,
        articleNumber: config.articleNumber,
        quantity: config.quantity,
        // Frozen: the session departs with this call, so nothing can move the
        // price under a cart line that references the record.
        unitPrice: config.unitPrice,
        discountPercent: config.discountPercent,
        weightPerUnit: config.weightPerUnit,
        summary: buildSummary(config),
      };
      const key = `${ctx.hostname}|${record.committedConfigurationId}`;
      committed.set(key, { record, sections: buildCommittedSections(config) });
      committedStates.set(key, {
        seed: session.seed,
        state: cloneSessionState(session.state),
      });
      session.departedAt = now();
      return record;
    },

    // There is no configured cart behind the fixture, so the line goes in as a
    // plain one: what the buyer sees is the SKU, at its catalogue price.
    async addToCart(
      cartId: string,
      line: ConfiguredCartLine,
      ctx: ConfiguratorContext,
    ): Promise<{ itemId: string | null }> {
      const key = `${ctx.hostname}|${line.committedConfigurationId}`;
      if (!committed.has(key)) {
        throw createAppError(
          ErrorCode.NOT_FOUND,
          'No such committed configuration',
        );
      }
      if (!ctx.cart) {
        throw createAppError(
          ErrorCode.INTERNAL_ERROR,
          'The configurator context carries no cart',
        );
      }
      const cart = await ctx.cart.addPlainItem(cartId, {
        skuId: line.skuId,
        quantity: line.quantity,
      });
      // A plain add of a SKU already in the cart lands on that line, which then
      // reopens as the latest configuration added to it.
      const itemId =
        cart.items?.find((item) => item.skuId === line.skuId)?.id ?? null;
      if (itemId) lines.set(lineKey(ctx, cartId, itemId), key);
      return { itemId };
    },

    async reopen(
      cartId: string,
      itemId: string,
      ctx: ConfiguratorContext,
    ): Promise<Configuration> {
      const from = committedStates.get(
        lines.get(lineKey(ctx, cartId, itemId)) ?? '',
      );
      if (!from) {
        // A quotation draft's lines are Geins' own, which the fixture never
        // added and cannot open again.
        const prefix = lineKey(ctx, cartId, '');
        const addedTo = [...lines.keys()].some((key) => key.startsWith(prefix));
        throw addedTo
          ? createAppError(
              ErrorCode.CART_LINE_GONE,
              'No configured line to reopen',
            )
          : createAppError(
              ErrorCode.CONFIGURATION_NOT_REOPENABLE,
              'A line the fixture never added',
            );
      }
      const id = randomUUID();
      const session: StoredSession = {
        seed: from.seed,
        state: cloneSessionState(from.state),
        expiresAt: expiry(),
      };
      store.put(ctx.hostname, id, session);
      return documentOf(id, session);
    },

    // The line is a plain one, so the cart itself changes only in quantity:
    // otherwise only which record it reopens as.
    async replaceLine(
      cartId: string,
      itemId: string,
      committedConfigurationId: string,
      ctx: ConfiguratorContext,
      quantity?: number,
    ): Promise<{ itemId: string }> {
      const key = `${ctx.hostname}|${committedConfigurationId}`;
      if (!committed.has(key)) {
        throw createAppError(
          ErrorCode.NOT_FOUND,
          'No such committed configuration',
        );
      }
      const line = lineKey(ctx, cartId, itemId);
      if (!lines.has(line)) {
        throw createAppError(ErrorCode.CART_LINE_GONE, 'No configured line');
      }
      if (quantity !== undefined) {
        if (!ctx.cart?.updatePlainItem) {
          throw createAppError(
            ErrorCode.INTERNAL_ERROR,
            'The configurator context carries no cart update',
          );
        }
        await ctx.cart.updatePlainItem(cartId, { id: itemId, quantity });
      }
      lines.set(line, key);
      return { itemId };
    },

    // The SDK line carries no configuration, so the record each line was added
    // or replaced with is read back from here.
    async cartLineConfigurations(cartId: string, ctx: ConfiguratorContext) {
      const prefix = lineKey(ctx, cartId, '');
      const read = new Map<string, CartLineConfiguration>();
      for (const [line, key] of lines) {
        const entry = committed.get(key);
        if (!line.startsWith(prefix) || !entry) continue;
        read.set(line.slice(prefix.length), {
          configurationId: entry.record.committedConfigurationId,
          summary: entry.record.summary,
          sections: entry.sections,
        });
      }
      return read;
    },

    // An order placed from them is the platform's, which carries none.
    async orderLineChoices() {
      return null;
    },

    ownsLine(cartId: string, itemId: string, ctx: ConfiguratorContext) {
      return lines.has(lineKey(ctx, cartId, itemId));
    },

    readCommitted(id: string, ctx: ConfiguratorContext) {
      return committed.get(`${ctx.hostname}|${id}`)?.record;
    },
  };
}

/** The instance the seam hands out, on the real clock. */
export const fixtureConfiguratorBackend: FixtureConfiguratorBackend =
  createFixtureConfiguratorBackend();
