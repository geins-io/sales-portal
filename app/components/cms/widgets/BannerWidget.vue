<script setup lang="ts">
import { NuxtLink } from '#components';
import type { ContentImageType } from '@geins/types';
import type { BannerWidgetData, ContentConfigType } from '#shared/types/cms';
import { resolveImageFileName } from '#shared/types/cms';
import { widgetImageUrl, widgetMobileImage } from '#shared/utils/cms-image';
import { normalizeMenuUrl } from '#shared/utils/menu';

const props = defineProps<{
  data: BannerWidgetData;
  config: ContentConfigType;
  layout: string;
  /** The page's first widget: its image is the largest candidate. */
  priority?: boolean;
  /** The widget's images as the API lists them, with their library URLs. */
  images?: ContentImageType[];
}>();

/** Height in css px of a full-width banner; its image is asked for to cover it. */
const FULL_WIDTH_HEIGHT = 400;

const imageFileName = computed(() => resolveImageFileName(props.data.image));
const imageUrl = computed(() =>
  widgetImageUrl(props.images, imageFileName.value),
);
const mobileImage = computed(() =>
  widgetMobileImage(props.data.image, props.images),
);
const hasLink = computed(() => !!bannerHref.value);
const { localePath, validMarkets } = useLocaleMarket();
const currentHost = useRequestURL().host;

// '' for a missing href and for an unsafe scheme: the banner renders unlinked.
const bannerHref = computed(() =>
  normalizeMenuUrl(props.data.image?.href, currentHost, undefined, [
    ...validMarkets.value,
  ]),
);
const hasOverlay = computed(
  () => props.data.text1 || props.data.text2 || props.data.buttonText,
);

/** Whether the banner is full-width (determined by config.size or classNames) */
const fullWidth = computed(
  () =>
    props.config.size === 'full' ||
    props.data.classNames === 'full' ||
    props.layout === 'full',
);

/**
 * Text & button placement — depends on fullWidth.
 * Geins CMS banner placement logic.
 *
 * Uses textAndButtonPlacementFullWidth when full-width,
 * textAndButtonPlacement when not full-width.
 *
 * Full-width: 0=left, 1=middle/center, 2=right
 * Not full-width: 0=below-image, 1=on-image
 */
const placement = computed(() => {
  return fullWidth.value
    ? (props.data.textAndButtonPlacementFullWidth ?? 0)
    : (props.data.textAndButtonPlacement ?? 0);
});

/** Whether text is overlaid on image vs below it */
const isOverlay = computed(() => {
  if (fullWidth.value) {
    // Full-width: always overlaid (left/middle/right are positions on the image)
    return true;
  }
  // Not full-width: 0=below-image, 1=on-image
  return placement.value === 1;
});

/**
 * Text alignment for the overlay.
 * Full-width: 0=left, 1=center, 2=right
 */
const overlayAlignment = computed(() => {
  if (!fullWidth.value) return 'items-center text-center';
  switch (placement.value) {
    case 0:
      return 'items-start text-left';
    case 2:
      return 'items-end text-right';
    case 1:
    default:
      return 'items-center text-center';
  }
});

/**
 * Text color — Geins CMS maps 0=primary, 1=secondary.
 * We use foreground (dark) for primary (0) and white for secondary (1).
 */
const textColorClass = computed(() => {
  return props.data.textColor === 0 ? 'text-foreground' : 'text-white';
});
</script>

<template>
  <component
    :is="hasLink ? NuxtLink : 'div'"
    :to="hasLink ? localePath(bannerHref) : undefined"
    class="relative block overflow-hidden"
    :style="fullWidth ? { height: `${FULL_WIDTH_HEIGHT}px` } : undefined"
    data-testid="cms-widget"
  >
    <GeinsImage
      v-if="imageFileName"
      :file-name="imageFileName"
      :url="imageUrl"
      :path="data.image?.path"
      :mobile="mobileImage"
      type="pagewidget"
      :alt="data.image?.altText || config.displayName || ''"
      loading="eager"
      :priority="priority"
      :sizes="fullWidth ? '100vw' : '(min-width: 1440px) 1280px, 100vw'"
      :cover-height="fullWidth ? FULL_WIDTH_HEIGHT : undefined"
      :class="fullWidth ? 'size-full' : ''"
    />

    <!-- Overlay mode: text on top of image -->
    <div
      v-if="hasOverlay && isOverlay"
      class="absolute inset-0 flex flex-col justify-center"
      :class="[
        fullWidth ? 'content-column py-6 md:py-12' : 'p-6 md:p-12',
        overlayAlignment,
        textColorClass,
      ]"
    >
      <div class="max-w-2xl">
        <p
          v-if="data.text1"
          class="font-heading text-2xl font-bold md:text-4xl lg:text-5xl"
          data-testid="banner-title"
        >
          {{ data.text1 }}
        </p>
        <p
          v-if="data.text2"
          class="mt-2 text-base opacity-90 md:text-lg lg:text-xl"
        >
          {{ data.text2 }}
        </p>
        <span
          v-if="data.buttonText"
          class="bg-button-background text-button-text mt-4 inline-block rounded-md px-6 py-2.5 font-medium"
        >
          {{ data.buttonText }}
        </span>
      </div>
    </div>

    <!-- Below-image mode: text under the image -->
    <div
      v-if="hasOverlay && !isOverlay"
      class="flex flex-col gap-2 p-6"
      :class="textColorClass"
    >
      <p
        v-if="data.text1"
        class="font-heading text-4xl font-bold"
        data-testid="banner-title"
      >
        {{ data.text1 }}
      </p>
      <p v-if="data.text2" class="text-muted-foreground text-sm md:text-base">
        {{ data.text2 }}
      </p>
      <span
        v-if="data.buttonText"
        class="bg-button-background text-button-text mt-2 inline-block self-start rounded-md px-6 py-2 font-medium"
      >
        {{ data.buttonText }}
      </span>
    </div>
  </component>
</template>
