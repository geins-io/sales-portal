<script setup lang="ts">
import type { DetailProduct, ListProduct } from '#shared/types/commerce';
import { filterVisibleCampaigns, getStockStatus } from '#shared/types/commerce';
import { productPath } from '#shared/utils/route-helpers';
import { THUMBNAIL_WIDTHS } from '#shared/utils/image';
import { Badge } from '~/components/ui/badge';
import {
  ShoppingCart,
  SlidersHorizontal,
  Star,
  AlertCircle,
} from 'lucide-vue-next';
import { useAuthStore } from '~/stores/auth';
import { useCartStore } from '~/stores/cart';
import { useFavoritesStore } from '~/stores/favorites';

/**
 * Brief product shape for surfaces that don't have the full Geins SDK
 * payload. Favorites and Purchased Products on the portal landing only
 * have alias, name, image, a pre-formatted price string and the sku to
 * add. Avoids a second GraphQL round-trip per row just to render a card.
 *
 * ProductCard also accepts the full Geins SDK shape
 * (ListProduct | DetailProduct) used by PLP, PDP, search, related
 * products, and cart. The isFullProduct() type guard discriminates.
 */
export interface ProductCardItem {
  name: string;
  imageFileName?: string | null;
  imageUrl?: string | null;
  price?: string | number | null;
  salePrice?: string | number | null;
  articleNumber?: string | null;
  alias?: string | null;
  /** The product page, when it differs from the alias's language. */
  canonicalUrl?: string | null;
  skuId?: number;
  /** Left out for a card that adds one known SKU, such as a purchased one. */
  skuCount?: number;
  configurable?: boolean;
}

type ProductCardProp = ProductCardItem | ListProduct | DetailProduct;

const props = withDefaults(
  defineProps<{
    product: ProductCardProp;
    variant?: 'grid' | 'list';
    /** Position in a page's main grid; sets how early its image loads. */
    index?: number;
  }>(),
  { variant: 'grid', index: undefined },
);

const { t } = useI18n();
const { localePath } = useLocaleMarket();

function isFullProduct(p: ProductCardProp): p is ListProduct | DetailProduct {
  return 'unitPrice' in p;
}

const cartStore = useCartStore();
const favoritesStore = useFavoritesStore();
const authStore = useAuthStore();
const { hasFeature, isCatalogMode } = useTenant();
const { canAccess, pageTypeOf } = useFeatureAccess();
const canPurchase = computed(
  () => canAccess('orderPlacement') && !isCatalogMode.value,
);
// A configurable product cannot be bought without a configuration, so where
// the card would offer add to cart it links to the page that makes one. The
// page's own rule picks the product, so the card never links a buyer to a
// configurator the page would not show. A guest gets neither price nor button:
// configuring needs sign-in, and the card still links to the product page.
const pageType = computed(() => pageTypeOf(props.product));
const isConfigurable = computed(() => pageType.value === 'configurable');
const signInToConfigure = computed(
  () => pageType.value === 'sign-in-to-configure',
);
const { showPrice } = usePriceVisibility();
const isOutOfStock = computed(() => {
  if (!isFullProduct(props.product)) return false;
  const stock = props.product.totalStock;
  if (!stock) return false;
  return getStockStatus(stock) === 'out-of-stock';
});

// A card cannot pick between SKUs, so a product with several sends the buyer
// to its page instead of adding the first.
const hasSeveralSkus = computed(() => {
  if (isFullProduct(props.product))
    return (props.product.skus?.length ?? 0) > 1;
  return (props.product.skuCount ?? 1) > 1;
});

const productAlias = computed<string | null>(() => {
  if (isFullProduct(props.product)) return props.product.alias ?? null;
  return props.product.alias ?? null;
});

const isFavorited = computed(() => {
  if (!productAlias.value) return false;
  return favoritesStore.isFavorite(productAlias.value);
});

// A rep working for a customer keeps no lists or favourites.
const offersLists = computed(
  () => authStore.isAuthenticated && !authStore.inCustomerSession,
);

const showListPicker = ref(false);

function openListPicker() {
  if (!productAlias.value) return;
  showListPicker.value = true;
}

const firstImage = computed(() => {
  if (isFullProduct(props.product)) {
    return props.product.productImages?.[0];
  }
  return null;
});

const imageFileName = computed(() => {
  if (isFullProduct(props.product)) return firstImage.value?.fileName ?? null;
  return props.product.imageFileName ?? null;
});

const imageUrl = computed(() => {
  if (isFullProduct(props.product)) return firstImage.value?.url ?? null;
  return props.product.imageUrl ?? null;
});

// The first card is the grid's largest image candidate; the rest of the first
// mobile viewport (four cards) loads eagerly, everything below it lazily.
const EAGER_CARDS = 4;
const imageLoading = computed(() =>
  props.index !== undefined && props.index < EAGER_CARDS ? 'eager' : 'lazy',
);

// Rendered card width per breakpoint, measured on the product grids.
const GRID_IMAGE_SIZES =
  '(min-width: 1440px) 282px, (min-width: 1024px) 20vw, (min-width: 768px) 28vw, 38vw';

const productUrl = computed(() => {
  if (isFullProduct(props.product)) {
    if (props.product.canonicalUrl) {
      return localePath(productPath(props.product.canonicalUrl));
    }
    return localePath(productPath(props.product.alias));
  }
  const target = props.product?.canonicalUrl || props.product?.alias;
  return target ? localePath(productPath(target)) : null;
});

const skuId = computed(() => {
  if (isFullProduct(props.product)) return props.product.skus?.[0]?.skuId;
  return props.product.skuId;
});

const maxQuantity = computed(() => {
  if (isFullProduct(props.product)) {
    const stock = props.product.totalStock?.totalStock;
    return stock && stock > 0 ? stock : 99;
  }
  return undefined;
});

const visibleCampaigns = computed(() => {
  if (isFullProduct(props.product)) {
    return filterVisibleCampaigns(props.product.discountCampaigns ?? []);
  }
  return [];
});

const quantity = ref(1);
const isAdding = ref(false);
const addError = ref(false);

async function addToCart() {
  if (!skuId.value) return;
  isAdding.value = true;
  addError.value = false;
  try {
    await cartStore.addItem(skuId.value, quantity.value);
    if (cartStore.error) {
      addError.value = true;
    }
  } catch {
    addError.value = true;
  } finally {
    isAdding.value = false;
  }
}
</script>

<template>
  <!-- Grid variant -->
  <div
    v-if="variant === 'grid'"
    class="bg-card border-card-border flex h-full flex-col overflow-hidden rounded-md border"
    data-testid="product-card"
  >
    <div class="relative p-3">
      <div
        class="bg-muted group relative aspect-square w-full overflow-hidden rounded-md"
      >
        <NuxtLink v-if="productUrl" :to="productUrl" class="block size-full">
          <GeinsImage
            v-if="imageFileName"
            :file-name="imageFileName"
            :url="imageUrl"
            type="product"
            :alt="product?.name ?? ''"
            :loading="imageLoading"
            :priority="index === 0"
            :sizes="GRID_IMAGE_SIZES"
            aspect-ratio="1"
            class="size-full object-contain transition-transform group-hover:scale-105"
          />
          <div
            v-else
            class="text-muted-foreground flex size-full items-center justify-center text-xs"
            data-testid="image-fallback"
          >
            {{ t('product.no_image') }}
          </div>
        </NuxtLink>
        <div v-else class="block size-full">
          <GeinsImage
            v-if="imageFileName"
            :file-name="imageFileName"
            :url="imageUrl"
            type="product"
            :alt="product?.name ?? ''"
            :loading="imageLoading"
            :priority="index === 0"
            :sizes="GRID_IMAGE_SIZES"
            aspect-ratio="1"
            class="size-full object-contain transition-transform group-hover:scale-105"
          />
          <div
            v-else
            class="text-muted-foreground flex size-full items-center justify-center text-xs"
            data-testid="image-fallback"
          >
            {{ t('product.no_image') }}
          </div>
        </div>
        <!-- Campaign badges -->
        <div
          v-if="visibleCampaigns.length"
          class="absolute top-2 left-2 flex flex-col gap-1"
        >
          <Badge
            v-for="campaign in visibleCampaigns"
            :key="campaign.name"
            variant="destructive-soft"
            data-testid="campaign-badge"
          >
            {{ campaign.name }}
          </Badge>
        </div>
      </div>
    </div>

    <div class="flex flex-1 flex-col gap-2 px-4 pb-4">
      <div class="flex items-start justify-between gap-2">
        <p
          v-if="product?.articleNumber"
          class="text-muted-foreground text-xs"
          data-testid="article-number"
        >
          <template v-if="isFullProduct(product)">
            {{ t('product.article_number', { number: product.articleNumber }) }}
          </template>
          <template v-else>
            {{ product.articleNumber }}
          </template>
        </p>
        <span v-else />
        <Button
          v-if="productAlias && offersLists && hasFeature('wishlist')"
          variant="ghost"
          size="icon-sm"
          data-testid="wishlist-button"
          :data-favorited="isFavorited"
          class="bg-card hover:bg-accent -mt-1 shrink-0 rounded-md"
          :class="isFavorited ? 'text-foreground' : 'text-muted-foreground'"
          :aria-label="t('product.wishlist')"
          @click.prevent.stop="openListPicker"
        >
          <Star class="size-4" :fill="isFavorited ? 'currentColor' : 'none'" />
        </Button>
      </div>

      <NuxtLink v-if="productUrl" :to="productUrl" class="hover:underline">
        <h3 class="line-clamp-2 text-base leading-tight font-medium">
          {{ product?.name }}
        </h3>
      </NuxtLink>
      <h3 v-else class="line-clamp-2 text-base leading-tight font-medium">
        {{ product?.name }}
      </h3>

      <StockIndicator
        v-if="isFullProduct(product) && product.totalStock"
        :stock="product.totalStock"
        size="sm"
      />

      <!-- A guest gets no price for a configurable product. -->
      <div v-if="signInToConfigure" />

      <!-- Price (full Geins shape) -->
      <PriceDisplay
        v-else-if="isFullProduct(product) && product.unitPrice"
        :price="product.unitPrice"
        :lowest-price="product.lowestPrice"
        :discount-type="product.discountType"
        :campaign-names="visibleCampaigns.map((c) => c.name)"
        class="text-base font-semibold"
        testid="card-price"
      />

      <!-- Price (brief ProductCardItem shape) -->
      <div
        v-else-if="
          showPrice && !isFullProduct(product) && product.price != null
        "
        class="flex items-baseline gap-2"
      >
        <span
          v-if="product.salePrice != null"
          class="text-danger text-sm font-semibold"
          data-testid="sale-price"
        >
          {{ product.salePrice }}
        </span>
        <span
          v-if="product.salePrice != null"
          class="text-muted-foreground text-xs line-through"
          data-testid="original-price"
        >
          {{ product.price }}
        </span>
        <span v-else class="text-sm font-semibold" data-testid="price">
          {{ product.price }}
        </span>
      </div>

      <template v-if="canPurchase && !signInToConfigure">
        <div v-if="isConfigurable" class="mt-auto flex pt-3">
          <Button v-if="productUrl" as-child class="h-9 min-w-0 flex-1 px-4">
            <NuxtLink :to="productUrl" data-testid="configure-product-link">
              <SlidersHorizontal class="size-4 shrink-0" />
              <span class="truncate">
                {{ t('configurator.configure_product') }}
              </span>
            </NuxtLink>
          </Button>
        </div>
        <OutOfStockBlock v-else-if="isOutOfStock" class="mt-auto pt-3" />
        <div v-else-if="hasSeveralSkus" class="mt-auto flex pt-3">
          <Button v-if="productUrl" as-child class="h-9 min-w-0 flex-1 px-4">
            <NuxtLink :to="productUrl" data-testid="go-to-product-link">
              <span class="truncate">{{ t('product.go_to_product') }}</span>
            </NuxtLink>
          </Button>
        </div>
        <div v-else class="mt-auto flex items-center gap-3 pt-3">
          <QuantityInput
            v-model="quantity"
            :min="1"
            :max="maxQuantity"
            class="h-9 shrink-0"
          />
          <Button
            data-testid="add-to-cart-button"
            class="@container/add h-9 min-w-0 flex-1 overflow-hidden px-4"
            :variant="addError ? 'destructive' : 'default'"
            :aria-label="t('cart.add_to_cart_short')"
            :disabled="!skuId || isAdding"
            @click="addToCart"
          >
            <!-- 8.25rem: the room inside the button the icon, its margin and the
                 Swedish label need. A narrower button shows the icon alone. -->
            <AlertCircle
              v-if="addError"
              class="size-4 shrink-0 @min-[8.25rem]/add:mr-1.5"
            />
            <ShoppingCart
              v-else
              class="size-4 shrink-0 @min-[8.25rem]/add:mr-1.5"
            />
            <span class="hidden whitespace-nowrap @min-[8.25rem]/add:inline">
              {{
                addError ? t('cart.add_failed') : t('cart.add_to_cart_short')
              }}
            </span>
          </Button>
        </div>
      </template>
    </div>
    <AddToListDialog
      v-if="productAlias && offersLists"
      v-model:open="showListPicker"
      :product-alias="productAlias"
    />
  </div>

  <!-- List variant: compact single-row on md+, stacked on mobile -->
  <div
    v-else
    class="bg-card border-card-border flex flex-col gap-3 rounded-md border px-3 py-2 md:flex-row md:items-center md:gap-4"
    data-testid="product-card"
  >
    <div class="flex min-w-0 items-center gap-3 md:contents">
      <div
        class="bg-muted relative aspect-square size-16 shrink-0 overflow-hidden rounded-md"
      >
        <NuxtLink v-if="productUrl" :to="productUrl" class="block size-full">
          <GeinsImage
            v-if="imageFileName"
            :file-name="imageFileName"
            :url="imageUrl"
            type="product"
            :alt="product?.name ?? ''"
            loading="lazy"
            sizes="64px"
            :widths="THUMBNAIL_WIDTHS"
            aspect-ratio="1"
            class="size-full object-contain"
          />
        </NuxtLink>
        <div v-else class="block size-full">
          <GeinsImage
            v-if="imageFileName"
            :file-name="imageFileName"
            :url="imageUrl"
            type="product"
            :alt="product?.name ?? ''"
            loading="lazy"
            sizes="64px"
            :widths="THUMBNAIL_WIDTHS"
            aspect-ratio="1"
            class="size-full object-contain"
          />
        </div>
        <div
          v-if="visibleCampaigns.length"
          class="absolute top-1 left-1 flex flex-col gap-0.5"
        >
          <Badge
            v-for="campaign in visibleCampaigns"
            :key="campaign.name"
            variant="destructive-soft"
            data-testid="campaign-badge"
          >
            {{ campaign.name }}
          </Badge>
        </div>
      </div>

      <div class="flex min-w-0 flex-1 flex-col gap-0.5">
        <NuxtLink v-if="productUrl" :to="productUrl" class="hover:underline">
          <h3 class="line-clamp-1 text-sm leading-tight font-semibold">
            {{ product?.name }}
          </h3>
        </NuxtLink>
        <h3 v-else class="line-clamp-1 text-sm leading-tight font-semibold">
          {{ product?.name }}
        </h3>
        <p
          v-if="product?.articleNumber"
          class="text-muted-foreground text-xs"
          data-testid="article-number"
        >
          <template v-if="isFullProduct(product)">
            {{ t('product.article_number', { number: product.articleNumber }) }}
          </template>
          <template v-else>
            {{ product.articleNumber }}
          </template>
        </p>
        <StockIndicator
          v-if="isFullProduct(product) && product.totalStock"
          :stock="product.totalStock"
          size="sm"
        />
      </div>
    </div>

    <div
      class="flex items-center justify-between gap-3 md:contents md:justify-end"
    >
      <!-- A guest gets no price for a configurable product. Kept when empty:
           it holds the left slot, as PriceDisplay's root does. -->
      <div v-if="signInToConfigure" />
      <PriceDisplay
        v-else-if="isFullProduct(product) && product.unitPrice"
        :price="product.unitPrice"
        :lowest-price="product.lowestPrice"
        :discount-type="product.discountType"
        :campaign-names="visibleCampaigns.map((c) => c.name)"
        class="shrink-0 text-base font-semibold"
        testid="card-price"
      />
      <!-- Brief ProductCardItem shape. Kept when empty: it holds the left slot. -->
      <div
        v-else-if="!isFullProduct(product)"
        class="flex shrink-0 items-baseline gap-2"
      >
        <template v-if="showPrice && product.price != null">
          <span
            v-if="product.salePrice != null"
            class="text-danger text-sm font-semibold"
            data-testid="sale-price"
          >
            {{ product.salePrice }}
          </span>
          <span
            v-if="product.salePrice != null"
            class="text-muted-foreground text-xs line-through"
            data-testid="original-price"
          >
            {{ product.price }}
          </span>
          <span v-else class="text-sm font-semibold" data-testid="price">
            {{ product.price }}
          </span>
        </template>
      </div>

      <template v-if="canPurchase && !signInToConfigure">
        <div class="flex shrink-0 items-center gap-2">
          <template v-if="isConfigurable">
            <Button v-if="productUrl" as-child class="h-9 px-4">
              <NuxtLink :to="productUrl" data-testid="configure-product-link">
                <SlidersHorizontal class="size-4 shrink-0" />
                {{ t('configurator.configure_product') }}
              </NuxtLink>
            </Button>
          </template>
          <OutOfStockBlock v-else-if="isOutOfStock" class="shrink-0" />
          <template v-else-if="hasSeveralSkus">
            <Button v-if="productUrl" as-child class="h-9 px-4">
              <NuxtLink :to="productUrl" data-testid="go-to-product-link">
                {{ t('product.go_to_product') }}
              </NuxtLink>
            </Button>
          </template>
          <template v-else>
            <QuantityInput
              v-model="quantity"
              :min="1"
              :max="maxQuantity"
              class="h-9"
            />
            <Button
              data-testid="add-to-cart-button"
              class="h-9 px-4"
              :variant="addError ? 'destructive' : 'default'"
              :aria-label="t('cart.add_to_cart')"
              :disabled="!skuId || isAdding"
              @click="addToCart"
            >
              <AlertCircle v-if="addError" class="size-4 shrink-0 sm:mr-1.5" />
              <ShoppingCart v-else class="size-4 shrink-0 sm:mr-1.5" />
              <span class="hidden whitespace-nowrap sm:inline">
                {{ addError ? t('cart.add_failed') : t('cart.add_to_cart') }}
              </span>
            </Button>
          </template>
          <Button
            v-if="productAlias && offersLists && hasFeature('wishlist')"
            variant="ghost"
            size="icon-sm"
            data-testid="wishlist-button"
            :data-favorited="isFavorited"
            class="shrink-0"
            :class="isFavorited ? 'text-foreground' : 'text-muted-foreground'"
            :aria-label="t('product.wishlist')"
            @click.prevent.stop="openListPicker"
          >
            <Star
              class="size-4"
              :fill="isFavorited ? 'currentColor' : 'none'"
            />
          </Button>
        </div>
      </template>
    </div>

    <AddToListDialog
      v-if="productAlias && offersLists"
      v-model:open="showListPicker"
      :product-alias="productAlias"
    />
  </div>
</template>
