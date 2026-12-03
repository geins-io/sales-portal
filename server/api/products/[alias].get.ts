import type { CategoryNode } from '#shared/utils/breadcrumb-trail';
import { ancestorsFromCategories } from '#shared/utils/breadcrumb-trail';
import { ProductAliasSchema } from '../../schemas/api-input';
import { isConfigurableProduct } from '../../services/configurator';
import { getProduct } from '../../services/products';
import { sanitizeWidgetHtml } from '../../utils/cms-sanitize';
import { varyByMarketCookies } from '../../utils/private-cache';

function sanitizeProductTexts<
  T extends { texts?: { text1?: string; text2?: string; text3?: string } },
>(product: T): T {
  if (!product.texts) return product;

  const texts = { ...product.texts };
  for (const key of ['text1', 'text2', 'text3'] as const) {
    if (typeof texts[key] === 'string') {
      texts[key] = sanitizeWidgetHtml(texts[key]);
    }
  }
  return { ...product, texts };
}

export default defineEventHandler(async (event) => {
  const parsed = ProductAliasSchema.safeParse({
    alias: getRouterParam(event, 'alias'),
  });
  // A miss, not a 500: the page shows its error page for anything but a 404.
  if (!parsed.success) {
    throw createAppError(ErrorCode.NOT_FOUND, 'Product not found');
  }
  const validatedAlias = parsed.data.alias;
  const auth = await optionalAuth(event);

  setResponseHeader(
    event,
    'Cache-Control',
    auth?.authToken
      ? 'private, no-cache'
      : 'public, s-maxage=60, stale-while-revalidate=600',
  );
  varyByMarketCookies(event);

  return withErrorHandling(
    async () => {
      const product = await getProduct(
        { alias: validatedAlias, userToken: auth?.authToken },
        event,
      );
      if (!product) {
        // Don't let the CDN cache the 404. A freshly-published product would
        // otherwise stay 404 for the s-maxage window on every edge.
        setResponseHeader(event, 'Cache-Control', 'no-store');
        throw createAppError(ErrorCode.NOT_FOUND, 'Product not found');
      }
      // The trail follows the PRIMARY category, walked out of the category
      // closure this same response already carries — no second round trip. The
      // list page has no such payload and resolves its ancestors by alias
      // instead; the asymmetry is deliberate, see docs on the two helpers.
      // `categories` is destructured off rather than passed on: it is 339 B on
      // the smallest tenant measured, 909 B on the largest, and the only thing
      // client-side that needs it is the CMS area's category filters, which
      // need the ids alone — forwarded below as `categoryIds`.
      // `type` goes to the seam below and no further: `configurable` is the
      // client's one signal.
      const { categories, type, ...withoutClosure } = product as {
        productId?: number;
        type?: string | null;
        primaryCategory?: { categoryId?: number };
        categories?: (CategoryNode | null)[];
        texts?: { text1?: string; text2?: string; text3?: string };
      } & Record<string, unknown>;

      const ancestors = ancestorsFromCategories(
        categories,
        withoutClosure.primaryCategory?.categoryId,
      );

      // The whole closure, not just the primary category: a CMS container's
      // Category filter may sit on any category the product is assigned to, or
      // on an ancestor of one, and Geins does not derive them from the product.
      const categoryIds = (categories ?? [])
        .map((c) => c?.categoryId)
        .filter((id): id is number => typeof id === 'number');

      // The portal-side name for a product the configurator stands behind; the
      // question goes to the seam, because whether the product's own type is
      // enough depends on the backend. Spread only when true, so an ordinary
      // product's response is what it was before the configurator.
      const configurable = isConfigurableProduct(event, {
        productId: String(withoutClosure.productId),
        type,
      });

      return {
        ...sanitizeProductTexts(withoutClosure),
        ancestors,
        ...(categoryIds.length ? { categoryIds } : {}),
        ...(configurable ? { configurable } : {}),
      };
    },
    { operation: 'products.get' },
  );
});
