<script setup lang="ts">
import type {
  ConfigurationChange,
  ConfigurationOptionGroup,
} from '#shared/types/configurator';
import { AlertCircle, ChevronRight, Plus, Search } from 'lucide-vue-next';
import {
  groupRowCount,
  hasImageColumn,
  hasNothingToChoose,
  isAtSelectionLimit,
  leavesNothingToDecide,
  matchesOptionQuery,
  NONE_ROW_VALUE,
  offersNoneRow,
  refusesOptionIn,
  selectionLimit,
  shownOptions,
  showsRequiredMark,
  usesChooser,
  usesSearch,
} from '~/utils/configurator-form';
import {
  isOptionReadOnly,
  isSingleSelect,
  repicksTheChoice,
  singleChoiceChanges,
} from '#shared/utils/configurator-choice';
import { Input } from '~/components/ui/input';
import { RadioGroup } from '~/components/ui/radio-group';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '~/components/ui/sheet';

/**
 * One `ConfigurationOptionGroup`, and the groups nested inside it.
 *
 * Selecting inside a single-choice group emits one batch: a deselect for each
 * row already chosen, then the pick (`singleChoiceChanges`).
 *
 * A single choice the buyer may skip leads with "nothing chosen", which is
 * chosen whenever no real option is. Choosing it deselects the chosen option.
 *
 * The group's own messages sit beside its title as an icon, as the prototype.
 * The icon is a control of its own, so the heading holds no other.
 *
 * Under the heading the options sit in one box, the only outline: the rows
 * inside it are flat and one line separates them. A nested group is a box of
 * its own inside it, in line with the rows rather than indented.
 *
 * A group with nothing to choose says so, and its rows stay on show, disabled,
 * each with the reason: the buyer sees what the earlier choices ruled out.
 * The form's lock is kept apart from that, because a batch in flight is not a
 * reason.
 *
 * A required single choice of one chosen option leaves nothing to decide: its
 * row is not a control and says it cannot be changed.
 *
 * A refused choice is said once for the group, above its rows: a group with
 * more than one option picks from a panel that has closed by the time the
 * answer comes, and the refused row is not the one on show.
 *
 * A multi choice with a maximum stops offering more once it is reached: the
 * add row goes, and the panel's unchosen rows are disabled. The provider would
 * refuse the extra pick with an error on the group.
 */
const {
  group,
  level = 4,
  disabled = false,
  parentUnavailable = false,
  refused = null,
} = defineProps<{
  group: ConfigurationOptionGroup;
  /** Heading level, one below the section the group sits in. */
  level?: number;
  /** The form's lock while a change batch is in flight. */
  disabled?: boolean;
  /** The group this one is nested in is unavailable, so this one is too. */
  parentUnavailable?: boolean;
  /** The change the provider refused last, whichever node it was aimed at. */
  refused?: ConfigurationChange | null;
}>();

/** A batch: everything one interaction sends, in the order it is sent. */
const emit = defineEmits<{ change: [ConfigurationChange[]] }>();

const { t } = useI18n();

/** The group as the buyer sees it: its blank options left out. */
const shown = computed(() => ({ ...group, options: shownOptions(group) }));

const single = computed(() => isSingleSelect(group));
const required = computed(() => showsRequiredMark(group));
const unavailable = computed(() => parentUnavailable || !group.available);
const locked = computed(() => disabled || unavailable.value);
const nothing = computed(() => unavailable.value || hasNothingToChoose(group));
const refusedHere = computed(() => refusesOptionIn(refused, group));
const none = computed(() => offersNoneRow(group));
const settled = computed(
  () => !unavailable.value && leavesNothingToDecide(group),
);
const heading = computed(() => `h${Math.min(level, 6)}`);
/** A section heads its groups at level 5, so a deeper one is nested. */
const titleSize = computed(() => (level > 5 ? 'text-sm' : 'text-base'));

// A group with a choice to make is chosen from a panel rather than listed, as
// the prototype's option layouts: a single choice shows one row for it, a
// multi choice shows what is chosen and a row that adds more.
const chooser = computed(() => usesChooser(groupRowCount(shown.value)));
const imageColumn = computed(() => hasImageColumn(shown.value.options));
const chosen = computed(() =>
  group.options.filter((option) => option.selected),
);
const limit = computed(() => selectionLimit(group));
const atLimit = computed(() => isAtSelectionLimit(group));

const sheetOpen = ref(false);
const searchable = computed(() => usesSearch(shown.value.options.length));
const query = ref('');
/** With no search on show there is nothing typed to filter by. */
const activeQuery = computed(() => (searchable.value ? query.value : ''));
const matches = computed(() =>
  shown.value.options.filter((option) =>
    matchesOptionQuery(option, activeQuery.value),
  ),
);
/** Searched by its label, as any row is by what it shows. */
const noneMatches = computed(
  () =>
    none.value &&
    matchesOptionQuery(
      { name: t('configurator.none_option'), articleNumber: '' },
      activeQuery.value,
    ),
);

function openSheet() {
  query.value = '';
  sheetOpen.value = true;
}

/** No row carries an empty id, so an empty model checks nothing. */
const selectedId = computed(
  () => group.options.find((option) => option.selected)?.id ?? '',
);
const sheetValue = computed(
  () => selectedId.value || (none.value ? NONE_ROW_VALUE : ''),
);

/** A choice the provider holds cannot be undone from here. */
const noneLocked = computed(
  () =>
    locked.value || (!!chosen.value[0] && isOptionReadOnly(chosen.value[0])),
);

/**
 * A row's change as the group sends it: a single-choice pick replaces, and a
 * pick of the row already chosen sends nothing.
 */
function onRowChange(change: ConfigurationChange) {
  if (repicksTheChoice(group, change)) return;
  emit(
    'change',
    single.value && change.type === 'option' && change.selected
      ? singleChoiceChanges(group, change)
      : [change],
  );
}

function onPick(value: unknown) {
  const picked = group.options.find((option) => option.id === value);
  if (!picked) return;
  onRowChange({
    type: 'option',
    optionId: picked.id,
    instanceId: picked.instanceId,
    selected: true,
    lock: 'none',
  });
}

/**
 * A single choice is made once, so the panel closes behind it. Several are
 * made in a row, so it stays open. A quantity is stepped, and only the stepper
 * sends one, so a step keeps it open too.
 */
function onSheetChange(change: ConfigurationChange) {
  onRowChange(change);
  const stepped = change.type === 'option' && change.quantity !== undefined;
  if (single.value && !stepped) sheetOpen.value = false;
}

/** Deselects the chosen option; with nothing chosen there is nothing to send. */
function pickNone() {
  const current = chosen.value[0];
  sheetOpen.value = false;
  if (!current || noneLocked.value) return;
  emit('change', [
    {
      type: 'option',
      optionId: current.id,
      instanceId: current.instanceId,
      selected: false,
      lock: 'none',
    },
  ]);
}

function onSheetPick(value: unknown) {
  if (value === NONE_ROW_VALUE) {
    pickNone();
    return;
  }
  onPick(value);
  sheetOpen.value = false;
}
</script>

<template>
  <section data-testid="configurator-group" :data-group-id="group.id">
    <component
      :is="heading"
      class="bg-muted flex items-center gap-1.5 rounded-t-md px-3 py-2.5"
    >
      <span
        data-testid="configurator-group-header"
        class="font-medium"
        :class="titleSize"
      >
        {{ group.name }}
        <span
          v-if="required"
          class="text-danger"
          data-testid="configurator-group-required"
        >
          <span aria-hidden="true">*</span>
          <span class="sr-only">{{ t('configurator.required') }}</span>
        </span>
      </span>
      <ConfiguratorGroupInfo
        v-if="group.messages.length"
        :messages="group.messages"
        :group-name="group.name"
      />
    </component>

    <div
      data-testid="configurator-group-options"
      class="divide-border divide-y rounded-b-md border border-t-0 p-2"
    >
      <p
        v-if="refusedHere"
        class="text-danger flex items-start gap-2 p-3 text-sm"
        data-testid="configurator-change-refused"
      >
        <AlertCircle class="mt-0.5 size-4 shrink-0" />
        {{ t('configurator.change_refused_option') }}
      </p>

      <ConfiguratorOptionChooser
        v-if="chooser && single"
        :chosen="chosen[0]"
        :none="none"
        :count="shown.options.length"
        :quantity-editable="group.quantityEditable"
        :image-column="imageColumn"
        :disabled="disabled"
        :unavailable="unavailable"
        :nothing-to-choose="nothing"
        @open="openSheet"
        @change="onRowChange"
      />

      <div v-else-if="chooser" class="divide-border divide-y">
        <ConfiguratorOptionRow
          v-for="option in chosen"
          :key="`${option.id}-${option.instanceId}`"
          :option="option"
          :single="false"
          :quantity-editable="group.quantityEditable"
          :image-column="imageColumn"
          :disabled="disabled"
          :unavailable="unavailable"
          @change="onRowChange"
        />

        <button
          v-if="chosen.length < shown.options.length && !atLimit"
          type="button"
          data-testid="configurator-group-add"
          class="text-primary hover:bg-muted hover:text-primary/80 flex w-full cursor-pointer items-center justify-between gap-3 p-3 text-left text-sm font-medium transition-colors"
          @click="openSheet"
        >
          <span class="flex items-center gap-2">
            <Plus class="size-4" />
            {{
              nothing
                ? t('configurator.nothing_to_choose')
                : !chosen.length
                  ? t('configurator.choose')
                  : limit
                    ? t('configurator.add_bounded', limit)
                    : t('configurator.add_more')
            }}
          </span>
          <ChevronRight class="size-5 shrink-0" />
        </button>
      </div>

      <RadioGroup
        v-else-if="single"
        :model-value="selectedId"
        :disabled="locked"
        class="divide-border gap-0 divide-y"
        @update:model-value="onPick"
      >
        <ConfiguratorOptionRow
          v-for="option in shown.options"
          :key="`${option.id}-${option.instanceId}`"
          :option="option"
          single
          :quantity-editable="group.quantityEditable"
          :image-column="imageColumn"
          :disabled="disabled"
          :unavailable="unavailable"
          :settled="settled"
          @change="onRowChange"
        />
      </RadioGroup>

      <div v-else class="divide-border divide-y">
        <ConfiguratorOptionRow
          v-for="option in shown.options"
          :key="`${option.id}-${option.instanceId}`"
          :option="option"
          :single="false"
          :quantity-editable="group.quantityEditable"
          :image-column="imageColumn"
          :disabled="disabled"
          :unavailable="unavailable"
          @change="onRowChange"
        />
      </div>

      <p
        v-if="!chooser && nothing"
        data-testid="configurator-group-nothing"
        class="text-muted-foreground p-3 text-sm"
      >
        {{ t('configurator.nothing_to_choose') }}
      </p>

      <ConfiguratorOptionGroup
        v-for="nested in group.optionGroups"
        :key="nested.id"
        :group="nested"
        :level="level + 1"
        :disabled="disabled"
        :parent-unavailable="unavailable"
        :refused="refused"
        class="mt-3 border-t-0!"
        @change="emit('change', $event)"
      />
    </div>

    <!-- The whole list, in the same rows, so a choice looks the same wherever
         it is made. The panel carries its own RadioGroup: its content is
         teleported out of this one, and reka-ui finds a group's items by
         looking inside its own element. -->
    <Sheet v-model:open="sheetOpen">
      <SheetContent
        side="right"
        data-testid="configurator-group-sheet"
        class="flex h-dvh w-full flex-col gap-0 p-0 sm:max-w-lg"
      >
        <SheetHeader class="border-b px-6 py-4">
          <SheetTitle>
            {{ t('configurator.choose_in_group', { name: group.name }) }}
          </SheetTitle>
          <SheetDescription v-if="limit" data-testid="configurator-group-limit">
            {{ t('configurator.choose_up_to', limit) }}
          </SheetDescription>
        </SheetHeader>

        <div v-if="searchable" class="border-b px-6 py-3">
          <div class="relative">
            <Search
              class="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
            />
            <Input
              v-model="query"
              type="search"
              data-testid="configurator-group-search"
              :placeholder="t('configurator.search')"
              class="pl-9"
            />
          </div>
        </div>

        <div class="min-h-0 flex-1 overflow-y-auto px-6 py-4">
          <RadioGroup
            v-if="single"
            :model-value="sheetValue"
            :disabled="locked"
            class="divide-border gap-0 divide-y"
            @update:model-value="onSheetPick"
          >
            <ConfiguratorNoneRow
              v-if="noneMatches"
              :selected="!selectedId"
              :disabled="noneLocked"
              @pick="pickNone"
            />
            <ConfiguratorOptionRow
              v-for="option in matches"
              :key="`${option.id}-${option.instanceId}`"
              :option="option"
              single
              :quantity-editable="group.quantityEditable"
              :image-column="imageColumn"
              :disabled="disabled"
              :unavailable="unavailable"
              @change="onSheetChange"
            />
          </RadioGroup>

          <div v-else class="divide-border divide-y">
            <ConfiguratorOptionRow
              v-for="option in matches"
              :key="`${option.id}-${option.instanceId}`"
              :option="option"
              :single="false"
              :quantity-editable="group.quantityEditable"
              :image-column="imageColumn"
              :disabled="disabled || (atLimit && !option.selected)"
              :unavailable="unavailable"
              @change="onSheetChange"
            />
          </div>

          <p
            v-if="!matches.length && !noneMatches"
            data-testid="configurator-group-no-matches"
            class="text-muted-foreground py-8 text-center text-sm"
          >
            {{ t('configurator.no_matches') }}
          </p>
        </div>
      </SheetContent>
    </Sheet>
  </section>
</template>
