<script setup lang="ts">
/**
 * CMS Content Catch-All Page
 *
 * Matches any URL not handled by type-prefixed routes (/c/, /p/, /b/, /s/)
 * or named pages (cart, checkout, login, etc.).
 *
 * This is always the LAST matched route due to Vue Router's catch-all priority.
 */
import { computed } from 'vue';
import { AlertTriangle as AlertTriangleIcon } from 'lucide-vue-next';
import {
  normalizeSlugToPath,
  stripLocaleMarketPrefix,
} from '#shared/utils/locale-market';
import { hasPageTag } from '#shared/utils/cms-tags';
import { useEntityUrlRecovery } from '~/composables/useEntityUrlRecovery';
import type { ContentPageType } from '#shared/types/cms';
import { CMS_MENUS, CMS_TAGS } from '#shared/constants/cms';

const route = useRoute();
const { localePath, localeQuery, validMarkets } = useLocaleMarket();

// On a prefixed route the slug is already without its prefix; checking the
// tenant's markets keeps a slug such as `om-oss/vd` from reading as one.
const normalizedPath = computed(() =>
  stripLocaleMarketPrefix(
    normalizeSlugToPath(route.params.slug as string | string[] | undefined),
    [...validMarkets.value],
  ),
);

// Extract the page slug (last segment of the path)
const pageSlug = computed(() => {
  const path = normalizedPath.value;
  if (path === '/') return '/';
  const segments = path.split('/').filter(Boolean);
  return segments[segments.length - 1] ?? '/';
});

const { settle } = useEntityUrlRecovery();

const {
  data: page,
  error,
  status,
} = await useFetch<ContentPageType>(() => `/api/cms/page/${pageSlug.value}`, {
  retry: 0,
  query: localeQuery,
  dedupe: 'defer',
});

// A failed read shows the error page. A page the CMS does not have runs the
// inbound recovery hop first: a prefix-less entity canonical (pasted Geins url,
// stale bookmark) or a renamed slug 301s to its typed route, else a real 404
// (see useEntityUrlRecovery). CMS hits never reach the resolver.
await settle(
  { error, status },
  () => !page.value?.id && !page.value?.containers?.length,
  route.path,
);

// SEO: canonical + hreflang tags
const { seoLinks } = useSeoLinks(normalizedPath);

useSeoMeta({
  ogUrl: () => seoLinks.value.find((l) => l.rel === 'canonical')?.href ?? '',
});

// Page head meta from CMS
useHead(
  computed(() => {
    if (!page.value) return {};
    return {
      title: page.value.meta?.title || page.value.title || '',
      meta: [
        ...(page.value.meta?.description
          ? [{ name: 'description', content: page.value.meta.description }]
          : []),
      ],
    };
  }),
);

// Pages tagged with `CMS_TAGS.SIDEBAR_MENU` render the
// `CMS_MENUS.SIDEBAR_FALLBACK` menu as a sidebar nav. Geins serializes
// admin tags as `#menu` so the inline tag check has to go through
// `hasPageTag` to normalize the prefix; see `shared/utils/cms-tags.ts`.
const sidebarFallbackMenu = useCmsMenu(CMS_MENUS.SIDEBAR_FALLBACK);
const hasSidebar = computed(() =>
  hasPageTag(page.value, CMS_TAGS.SIDEBAR_MENU),
);
const sidebarMenuId = computed<string | null>(
  () => sidebarFallbackMenu.value?.menuLocationId ?? null,
);

// Content-frame model: a CMS page renders its content on a white bordered
// "sheet" (background + border + capped width) only when it is a sidebar/menu
// page (`hasSidebar` above) or a form page (`#apply` / `#contact`). Every other
// content page renders full-bleed like the start page; long-form rich-text
// blocks inside it self-frame at the block level via CmsContainer's
// `frameRichText`. Keeping this as one named decision stops the frame drifting
// back to a global wrapper applied to every page.
const isFramedFormPage = computed(
  () =>
    hasPageTag(page.value, CMS_TAGS.APPLY_PAGE) ||
    hasPageTag(page.value, CMS_TAGS.CONTACT_PAGE),
);
</script>

<template>
  <div>
    <!-- Loading skeleton -->
    <div
      v-if="status === 'pending'"
      class="content-column py-8"
      data-testid="route-loading"
    >
      <div class="flex flex-col gap-4">
        <Skeleton class="h-8 w-1/3" />
        <Skeleton class="h-4 w-full" />
        <Skeleton class="h-4 w-5/6" />
        <Skeleton class="h-4 w-2/3" />
      </div>
    </div>

    <!-- Error state -->
    <EmptyState
      v-else-if="error"
      :icon="AlertTriangleIcon"
      :title="$t('common.something_went_wrong')"
      :description="$t('common.unable_to_resolve_route')"
      action-label="Home"
      :action-to="localePath('/')"
      data-testid="route-error"
    />

    <!-- Sidebar layout: page tagged with 'menu' in CMS -->
    <div
      v-else-if="hasSidebar && page?.containers?.length"
      class="content-column py-8"
    >
      <div class="md:flex md:gap-8">
        <ErrorBoundary v-if="sidebarMenuId" section="sidebar-nav">
          <PageSidebarNav
            :menu-location-id="sidebarMenuId"
            class="mb-6 md:mb-0 md:w-56 md:shrink-0"
          />
        </ErrorBoundary>
        <div class="min-w-0 flex-1">
          <div
            data-testid="content-frame"
            class="border-card-border rounded-lg border bg-white p-2 pt-4 md:p-8"
          >
            <ErrorBoundary section="cms-content">
              <CmsWidgetArea
                :containers="page.containers"
                class="max-w-2xl"
                priority
              />
            </ErrorBoundary>
          </div>
        </div>
      </div>
    </div>

    <!-- Framed sheet: apply/contact form pages (no sidebar). Whole content area
         sits on a white bordered card with the content capped for readability. -->
    <div
      v-else-if="isFramedFormPage && page?.containers?.length"
      class="content-column py-8"
    >
      <div
        data-testid="content-frame"
        class="border-card-border rounded-lg border bg-white p-8"
      >
        <ErrorBoundary section="cms-content">
          <CmsWidgetArea
            :containers="page.containers"
            class="max-w-2xl"
            priority
          />
        </ErrorBoundary>
      </div>
    </div>

    <!-- Full-bleed: every other content page renders like the start page. Blocks
         self-position by their CMS design; rich-text blocks self-frame so
         long-form copy stays readable (frame-rich-text). -->
    <div v-else-if="page?.containers?.length">
      <ErrorBoundary section="cms-content">
        <CmsWidgetArea
          :containers="page.containers"
          frame-rich-text
          full-bleed
          priority
        />
      </ErrorBoundary>
    </div>

    <!-- Published page with no blocks for this visitor: header and footer only -->
    <div v-else-if="page?.id" data-testid="cms-empty-page" />

    <!-- Empty / 404 -->
    <div v-else>
      <p>{{ $t('common.unable_to_resolve_route') }}</p>
    </div>
  </div>
</template>
