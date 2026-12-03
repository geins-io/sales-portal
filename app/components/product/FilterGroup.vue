<script setup lang="ts">
import type { FilterFacet } from '#shared/types/commerce';
import { useId } from 'vue';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '~/components/ui/accordion';
import { Checkbox } from '~/components/ui/checkbox';
import { getFilterGroupLabel } from '~/utils/filter-labels';

const props = defineProps<{
  facet: FilterFacet;
  selected: string[];
}>();

const emit = defineEmits<{
  'update:selected': [value: string[]];
}>();

const { t } = useI18n();

const groupId = useId();

/**
 * `reka-ui`'s CheckboxRoot resolves its aria-label with
 * `document.querySelector('[for="<id>"]')`, so a raw facet value carrying a
 * quote (`10"`) closes the selector string and takes the whole page down.
 * Percent-encoding is injective — `%` is encoded too — so two values can never
 * share an id. A row index would be selector-safe as well, but the lookup is
 * cached against a non-reactive DOM: when a refetch hides a value the rows
 * shift, the checkbox reads its new id before the label's `for` is patched,
 * and the stale aria-label sticks.
 */
const checkboxId = (valueId: string) =>
  `${groupId}-${encodeURIComponent(valueId)}`;

const visibleValues = computed(() =>
  props.facet.values.filter((v) => !v.hidden),
);

/**
 * Hide the whole group when every available value is noise: the placeholder "-"
 * Geins emits for products that carry no real value on a dimension (e.g. the
 * Sku/size facet on products without sizes), or a null/blank label (Geins
 * returns a `ParameterValue` facet whose values carry null labels). Such a
 * group offers nothing to filter by, and a null label would otherwise crash
 * the render on `null.trim()`. Empty groups keep their prior behavior.
 */
const shouldRender = computed(() => {
  const values = visibleValues.value;
  if (values.length === 0) return true;
  return !values.every((v) => {
    const label = v.label?.trim() ?? '';
    return label === '' || label === '-';
  });
});

/**
 * Header label for the filter group accordion. Resolves the facet's identity
 * (`group` / `type` / `filterId`) through the translation dictionary, falling
 * back to the facet's own label for custom parameter filters.
 */
const groupLabel = computed(() => getFilterGroupLabel(props.facet, t));

function toggleValue(valueId: string) {
  const current = [...props.selected];
  const index = current.indexOf(valueId);
  if (index === -1) {
    current.push(valueId);
  } else {
    current.splice(index, 1);
  }
  emit('update:selected', current);
}

function isChecked(valueId: string) {
  return props.selected.includes(valueId);
}
</script>

<template>
  <Accordion
    v-if="shouldRender"
    type="single"
    collapsible
    :default-value="facet.filterId"
  >
    <AccordionItem :value="facet.filterId">
      <!-- font-sans: the trigger sits in an <h3>, which carries the heading font -->
      <AccordionTrigger
        class="mb-5 border-b py-3 font-sans text-base font-semibold"
      >
        <span>
          {{ groupLabel }}
          <span v-if="selected.length > 0" class="text-muted-foreground ml-1">
            ({{ selected.length }})
          </span>
        </span>
      </AccordionTrigger>
      <AccordionContent>
        <div class="flex flex-col gap-1">
          <label
            v-for="value in visibleValues"
            :key="value._id"
            :for="checkboxId(value._id)"
            class="flex items-center gap-3 py-3"
            :class="
              value.count === 0
                ? 'cursor-not-allowed opacity-50'
                : 'cursor-pointer'
            "
          >
            <Checkbox
              :id="checkboxId(value._id)"
              :model-value="isChecked(value.facetId)"
              :disabled="value.count === 0"
              class="data-[state=checked]:border-button-background data-[state=checked]:bg-button-background data-[state=checked]:text-button-text dark:data-[state=checked]:bg-button-background"
              @update:model-value="toggleValue(value.facetId)"
            />
            <span class="flex-1 text-sm">
              {{ value.label }}
            </span>
            <span class="text-muted-foreground text-xs">
              {{ value.count }}
            </span>
          </label>
        </div>
      </AccordionContent>
    </AccordionItem>
  </Accordion>
</template>
