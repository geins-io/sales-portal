<script setup lang="ts">
import type { MenuItemType } from '#shared/types/cms';
import { getMenuLabel } from '#shared/utils/menu';
import { ChevronRight, CircleArrowRight } from 'lucide-vue-next';
import { NavigationMenuLink } from '~/components/ui/navigation-menu';

const props = defineProps<{
  /** The open top item's children. */
  items: MenuItemType[];
}>();

const { t } = useI18n();
const { visibleChildren, linkTag, linkAttrs } = useHeaderMenuLinks();

// The open item of each level, the items themselves, not their ids: a menu
// item's id is optional. Column n + 1 shows the children of the n-th.
const openPath = shallowRef<MenuItemType[]>([]);
const columnId = useId();

// The path as far as each item is still among its parent's children.
const path = computed(() => {
  const open: MenuItemType[] = [];
  let level = props.items;
  for (const item of openPath.value) {
    if (!level.includes(item)) break;
    open.push(item);
    level = visibleChildren(item);
  }
  return open;
});

// A level column's key is the index path to its open item, so another
// category opens a new column, scrolled to its top.
const columnKeys = computed(() => {
  let level = props.items;
  let key = '';
  return path.value.map((item) => {
    key = key ? `${key}.${level.indexOf(item)}` : `${level.indexOf(item)}`;
    level = visibleChildren(item);
    return key;
  });
});

function toggle(level: number, item: MenuItemType) {
  const above = path.value.slice(0, level);
  openPath.value = path.value[level] === item ? above : [...above, item];
}

// A category row looks the same as a button or a link. Link classes go
// through NavigationMenuLink's `class`, where cn() replaces its own small
// text and padding; on the child both would apply.
const toggleClass =
  'focus-visible:ring-ring/50 flex w-full items-center justify-between gap-3 text-left outline-none focus-visible:ring-[3px]';
const rowClass = 'hover:bg-muted rounded-md px-3 py-2.5 text-base font-medium';
const columnRowClass = 'hover:bg-muted rounded-md px-3 py-1.5 text-sm';
const linkClass =
  'block underline-offset-4 hover:text-inherit focus:bg-transparent focus:text-inherit';
</script>

<template>
  <div class="flex min-h-0 items-stretch" data-testid="menu-catalogue">
    <!--
    Each column scrolls by itself, so an open column stays at the top. The
    3px padding, offset by a negative margin, keeps the rows' focus ring
    inside the scroll box.
    -->
    <div
      data-menu-column
      class="my-[-3px] ml-[-3px] flex w-[calc(18rem+3px)] shrink-0 flex-col gap-0.5 overflow-y-auto overscroll-contain py-[3px] pr-6 pl-[3px]"
    >
      <template v-for="item in items" :key="item.id">
        <button
          v-if="visibleChildren(item).length"
          type="button"
          :class="[toggleClass, rowClass, path[0] === item ? 'bg-muted' : '']"
          :aria-expanded="path[0] === item"
          :aria-controls="path[0] === item ? `${columnId}-0` : undefined"
          @click="toggle(0, item)"
        >
          <span class="min-w-0">{{ getMenuLabel(item) }}</span>
          <ChevronRight
            class="text-muted-foreground size-4 shrink-0"
            aria-hidden="true"
          />
        </button>
        <NavigationMenuLink v-else as-child :class="[linkClass, rowClass]">
          <component :is="linkTag(item)" v-bind="linkAttrs(item)">
            {{ getMenuLabel(item) }}
          </component>
        </NavigationMenuLink>
      </template>
    </div>

    <div
      v-for="(open, level) in path"
      :id="`${columnId}-${level}`"
      :key="columnKeys[level]"
      data-menu-column
      class="border-border my-[-3px] flex w-64 shrink-0 flex-col gap-0.5 overflow-y-auto overscroll-contain border-l px-6 py-[3px]"
    >
      <NavigationMenuLink
        as-child
        class="mb-2 flex-row items-center gap-2 self-start rounded-md px-3 py-1.5 text-base font-semibold underline-offset-4 hover:bg-transparent hover:text-inherit hover:underline focus:bg-transparent focus:text-inherit"
      >
        <component
          :is="linkTag(open)"
          v-bind="linkAttrs(open)"
          :aria-label="t('layout.menu_go_to', { name: getMenuLabel(open) })"
        >
          {{ getMenuLabel(open) }}
          <CircleArrowRight class="size-4 shrink-0" aria-hidden="true" />
        </component>
      </NavigationMenuLink>
      <template v-for="child in visibleChildren(open)" :key="child.id">
        <button
          v-if="visibleChildren(child).length"
          type="button"
          :class="[
            toggleClass,
            columnRowClass,
            path[level + 1] === child ? 'bg-muted' : '',
          ]"
          :aria-expanded="path[level + 1] === child"
          :aria-controls="
            path[level + 1] === child ? `${columnId}-${level + 1}` : undefined
          "
          @click="toggle(level + 1, child)"
        >
          <span class="min-w-0">{{ getMenuLabel(child) }}</span>
          <ChevronRight
            class="text-muted-foreground size-4 shrink-0"
            aria-hidden="true"
          />
        </button>
        <NavigationMenuLink
          v-else
          as-child
          :class="[linkClass, columnRowClass]"
        >
          <component :is="linkTag(child)" v-bind="linkAttrs(child)">
            {{ getMenuLabel(child) }}
          </component>
        </NavigationMenuLink>
      </template>
    </div>
  </div>
</template>
