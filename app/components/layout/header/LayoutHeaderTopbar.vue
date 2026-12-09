<script setup lang="ts">
import { ArrowLeftRight, LogOut, Mail, User } from 'lucide-vue-next';
import { useAppStore } from '~/stores/app';
import { useAuthStore } from '~/stores/auth';
import { CMS_TAGS } from '#shared/constants/cms';

const authStore = useAuthStore();
const appStore = useAppStore();
const { localePath } = useLocaleMarket();
const { hasFeature } = useTenant();
const { logout } = useLogout();
const { to: contactTo, isResolved: contactResolved } = useCmsPageLink(
  CMS_TAGS.CONTACT_PAGE,
);
const { to: applyTo, isResolved: applyResolved } = useCmsPageLink(
  CMS_TAGS.APPLY_PAGE,
);
</script>

<template>
  <div
    data-slot="topbar"
    class="bg-top-bar-background text-top-bar-text w-full text-sm"
  >
    <div class="content-column flex h-12 items-center justify-between">
      <!-- Left: Contact + Locale. Below sm each item shows its icon or its
           text, never both: with both, this group alone outgrew a phone
           screen. -->
      <div class="flex items-center gap-4">
        <NuxtLink
          v-if="contactResolved"
          :to="contactTo"
          :aria-label="$t('layout.contact_us')"
          class="flex items-center gap-1.5 py-2 hover:underline"
        >
          <Mail class="size-4" />
          <span class="hidden sm:inline">{{ $t('layout.contact_us') }}</span>
        </NuxtLink>
        <LocaleSwitcher variant="text" />
        <MarketSwitcher variant="text" />
        <VatDisplaySwitcher variant="text" />
      </div>

      <!-- Center: Env badge (dev only). Hidden below sm — its ~79px pushed
           the right-hand links past the viewport edge, overflowing the page
           horizontally on non-production environments. -->
      <div
        v-if="
          $config?.public?.environment &&
          $config.public.environment !== 'production'
        "
        class="hidden font-mono text-xs uppercase opacity-75 sm:block"
      >
        {{ $config.public.environment }}
      </div>

      <!-- Right: Apply + Login -->
      <div class="flex items-center gap-4">
        <NuxtLink
          v-if="
            hasFeature('applyForAccount') &&
            !authStore.isAuthenticated &&
            applyResolved
          "
          :to="applyTo"
          class="hidden hover:underline sm:inline"
        >
          {{ $t('layout.apply_for_account') }}
        </NuxtLink>
        <button
          v-if="!authStore.isAuthenticated"
          type="button"
          :aria-label="$t('auth.login')"
          class="flex items-center gap-1.5 py-2 hover:underline"
          data-testid="topbar-login"
          @click="authStore.openSheet()"
        >
          <User class="size-4" />
          <span class="hidden sm:inline">{{ $t('auth.login') }}</span>
        </button>
        <template v-else>
          <!-- A rep who also buys has no banner at its own company: this is
               its way back to its customers. -->
          <button
            v-if="authStore.salesRepAtOwnCompany"
            type="button"
            :aria-label="$t('sales_rep.banner.switch')"
            class="hidden items-center gap-1.5 py-2 hover:underline lg:flex"
            data-testid="topbar-switch-company"
            @click="appStore.salesRepSwitchOpen = true"
          >
            <ArrowLeftRight class="size-4" />
            <span class="hidden sm:inline">{{
              $t('sales_rep.banner.switch')
            }}</span>
          </button>
          <NuxtLink
            :to="localePath('/portal')"
            :aria-label="$t('layout.customer_portal')"
            class="flex items-center gap-1.5 py-2 hover:underline"
            data-testid="topbar-portal"
          >
            <User class="size-4" />
            <span class="hidden sm:inline">{{
              $t('layout.customer_portal')
            }}</span>
          </NuxtLink>
          <button
            type="button"
            :aria-label="$t('auth.logout')"
            class="hidden items-center gap-1.5 py-2 hover:underline lg:flex"
            data-testid="topbar-logout"
            @click="logout"
          >
            <LogOut class="size-4" />
            <span class="hidden sm:inline">{{ $t('auth.logout') }}</span>
          </button>
        </template>
      </div>
    </div>
  </div>
</template>
