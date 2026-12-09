import { describe, it, expect } from 'vitest';
import type {
  ConfigurationChange,
  ConfigurationOption,
} from '#shared/types/configurator';
import { formatPrice } from '#shared/types/commerce';
import {
  blockingMessage,
  boundsNarrowed,
  boundsParams,
  dateChangeValue,
  dateInputValue,
  emptyStep,
  groupInfoSeverity,
  groupRowCount,
  hasImageColumn,
  hasNothingToChoose,
  isAtSelectionLimit,
  isVariableReadOnly,
  leavesNothingToDecide,
  matchesOptionQuery,
  messagesBesides,
  NONE_ROW_VALUE,
  offersNoneRow,
  OPTION_CHOOSER_ABOVE,
  OPTION_SEARCH_ABOVE,
  optionBlockReason,
  optionImage,
  optionPricePrefix,
  quantityIsFixed,
  quantityStepperMin,
  refusesOptionIn,
  refusesVariable,
  selectionLimit,
  shownOptions,
  showsQuantityStepper,
  showsRequiredMark,
  signedOptionPrice,
  usesChooser,
  usesSearch,
  variableControl,
} from '../../app/utils/configurator-form';
import {
  isOptionReadOnly,
  isSingleSelect,
  repicksTheChoice,
  singleChoiceChanges,
} from '../../shared/utils/configurator-choice';
import {
  findOption,
  findOptionGroup,
  findVariable,
  makeCabinetConfiguration,
  makeCascadedConfiguration,
  makeInitialConfiguration,
} from '../fixtures/configurator';

type OptionChange = Extract<ConfigurationChange, { type: 'option' }>;

describe('variableControl', () => {
  it('reads the control off the seeded variables', () => {
    const workbench = makeInitialConfiguration();
    const cabinet = makeCabinetConfiguration();

    expect(variableControl(findVariable(workbench, 'width'))).toBe('number');
    expect(variableControl(findVariable(cabinet, 'pallet-code'))).toBe('text');
  });

  it('maps the two value types no seed uses', () => {
    expect(variableControl({ valueType: 'boolean' })).toBe('boolean');
    expect(variableControl({ valueType: 'date' })).toBe('date');
  });
});

describe('isVariableReadOnly', () => {
  it('is true for the provider-owned variable in the cabinet', () => {
    const cabinet = makeCabinetConfiguration();
    expect(isVariableReadOnly(findVariable(cabinet, 'front-area'))).toBe(true);
  });

  it('covers temporarilyLocked, which no seed produces', () => {
    expect(
      isVariableReadOnly({
        selectionSource: 'temporarilyLocked',
        readOnly: false,
      }),
    ).toBe(true);
  });

  it('is true for a variable the provider marks read-only, whatever its source', () => {
    expect(
      isVariableReadOnly({ selectionSource: 'none', readOnly: true }),
    ).toBe(true);
    expect(
      isVariableReadOnly({ selectionSource: 'manual', readOnly: true }),
    ).toBe(true);
  });

  it('is false for every other source', () => {
    const workbench = makeInitialConfiguration();
    expect(isVariableReadOnly(findVariable(workbench, 'width'))).toBe(false);
    expect(
      isVariableReadOnly({ selectionSource: 'groupRule', readOnly: false }),
    ).toBe(false);
    expect(
      isVariableReadOnly({ selectionSource: 'manual', readOnly: false }),
    ).toBe(false);
  });
});

// The contract: no option is read-only under Monitor, every selection state
// lets a manual change through, and `locked` only says why a row is selected.
describe('isOptionReadOnly', () => {
  it('follows readOnly alone', () => {
    expect(isOptionReadOnly({ readOnly: true })).toBe(true);
    expect(isOptionReadOnly({ readOnly: false })).toBe(false);
  });

  it.each(['locked', 'temporarilyLocked'] as const)(
    'leaves a %s row the buyer can change',
    (selectionSource) => {
      const option = findOption(makeInitialConfiguration(), 'top-wood');
      option.selectionSource = selectionSource;
      expect(isOptionReadOnly(option)).toBe(false);
    },
  );
});

describe('repicksTheChoice', () => {
  function top() {
    return findOptionGroup(makeInitialConfiguration(), 'top');
  }
  const pick = (optionId: string, parts: Partial<OptionChange> = {}) => ({
    type: 'option' as const,
    optionId,
    instanceId: '0',
    selected: true,
    lock: 'none' as const,
    ...parts,
  });

  it('is true for a pick of the one row a single choice already holds', () => {
    expect(repicksTheChoice(top(), pick('top-laminate'))).toBe(true);
  });

  it('is false for a pick of a row not chosen', () => {
    expect(repicksTheChoice(top(), pick('top-steel'))).toBe(false);
  });

  it('is false for the chosen row in another instance', () => {
    expect(
      repicksTheChoice(top(), pick('top-laminate', { instanceId: '1' })),
    ).toBe(false);
  });

  it('is false while another row is chosen too, so the replace batch repairs it', () => {
    const group = top();
    group.options.find((o) => o.id === 'top-steel')!.selected = true;
    expect(repicksTheChoice(group, pick('top-laminate'))).toBe(false);
  });

  it('is false for a quantity on the chosen row', () => {
    expect(repicksTheChoice(top(), pick('top-laminate', { quantity: 2 }))).toBe(
      false,
    );
  });

  it('is false for a deselect of the chosen row', () => {
    expect(
      repicksTheChoice(top(), pick('top-laminate', { selected: false })),
    ).toBe(false);
  });

  it('is false in a group that allows several', () => {
    const group = top();
    group.maxSelections = 3;
    expect(repicksTheChoice(group, pick('top-laminate'))).toBe(false);
  });

  it('is false for a variable change', () => {
    expect(
      repicksTheChoice(top(), {
        type: 'variable',
        variableId: 'width',
        value: 1200,
      }),
    ).toBe(false);
  });
});

describe('singleChoiceChanges', () => {
  function top() {
    return findOptionGroup(makeInitialConfiguration(), 'top');
  }
  const select = (optionId: string) => ({
    type: 'option' as const,
    optionId,
    instanceId: '0',
    selected: true,
    lock: 'none' as const,
  });
  const deselect = (optionId: string) => ({
    ...select(optionId),
    selected: false,
  });

  it('deselects the current choice first, then selects the new one', () => {
    expect(singleChoiceChanges(top(), select('top-steel'))).toEqual([
      deselect('top-laminate'),
      select('top-steel'),
    ]);
  });

  it('deselects a locked current choice too, which a sibling pick does not release', () => {
    const group = top();
    group.options[0]!.selectionSource = 'locked';

    expect(singleChoiceChanges(group, select('top-steel'))).toEqual([
      deselect('top-laminate'),
      select('top-steel'),
    ]);
  });

  it('deselects every other chosen row of a group left holding two', () => {
    const group = top();
    group.options[1]!.selected = true;

    expect(singleChoiceChanges(group, select('top-steel'))).toEqual([
      deselect('top-laminate'),
      deselect('top-wood'),
      select('top-steel'),
    ]);
  });

  it('sends the pick alone when it is the current choice or nothing is chosen', () => {
    const empty = top();
    for (const option of empty.options) option.selected = false;

    expect(singleChoiceChanges(top(), select('top-laminate'))).toEqual([
      select('top-laminate'),
    ]);
    expect(singleChoiceChanges(empty, select('top-steel'))).toEqual([
      select('top-steel'),
    ]);
  });

  it('leaves out a current choice the provider will not let go', () => {
    const group = top();
    group.options[0]!.readOnly = true;

    expect(singleChoiceChanges(group, select('top-steel'))).toEqual([
      select('top-steel'),
    ]);
  });

  it('tells two rows of one option apart by their instance', () => {
    const group = top();
    group.options[2] = {
      ...group.options[0]!,
      instanceId: '1',
      selected: false,
    };

    expect(
      singleChoiceChanges(group, {
        ...select('top-laminate'),
        instanceId: '1',
      }),
    ).toEqual([
      deselect('top-laminate'),
      { ...select('top-laminate'), instanceId: '1' },
    ]);
  });
});

describe('isSingleSelect', () => {
  it('follows maxSelections on the seeded groups', () => {
    const workbench = makeInitialConfiguration();
    expect(isSingleSelect(findOptionGroup(workbench, 'top'))).toBe(true);
    expect(isSingleSelect(findOptionGroup(workbench, 'accessories'))).toBe(
      false,
    );
  });

  it('treats a group without a ceiling as multi-choice', () => {
    expect(isSingleSelect({ maxSelections: undefined })).toBe(false);
    expect(isSingleSelect({ maxSelections: 2 })).toBe(false);
  });
});

describe('blockingMessage', () => {
  it('returns the reason an unavailable row carries', () => {
    const cascaded = makeCascadedConfiguration();
    expect(
      blockingMessage(findOption(cascaded, 'acc-castors').messages)?.text,
    ).toBe('Braked castors cannot be combined with electric legs.');
  });

  it('prefers an error over a warning, whatever the order', () => {
    const messages = [
      { severity: 'warning' as const, text: 'second' },
      { severity: 'error' as const, text: 'first' },
    ];
    expect(blockingMessage(messages)?.text).toBe('first');
  });

  it('is undefined when there is nothing to say', () => {
    expect(blockingMessage([])).toBeUndefined();
  });

  it('passes over an info message, which blocks nothing', () => {
    const info = { severity: 'info' as const, text: 'Good to know.' };
    const warning = { severity: 'warning' as const, text: 'Check this.' };
    expect(blockingMessage([info, warning])).toBe(warning);
    expect(blockingMessage([info])).toBeUndefined();
  });
});

describe('boundsParams', () => {
  it('reports the bounds the provider narrowed', () => {
    const cascaded = makeCascadedConfiguration();
    expect(boundsParams(findVariable(cascaded, 'width'))).toEqual({
      min: 800,
      max: 1600,
      unit: 'mm',
    });
  });

  it('is undefined unless both ends are set', () => {
    expect(
      boundsParams({ min: 1, max: undefined, unit: 'mm' }),
    ).toBeUndefined();
    expect(
      boundsParams({ min: undefined, max: 9, unit: 'mm' }),
    ).toBeUndefined();
  });

  it('falls back to an empty unit rather than printing undefined', () => {
    expect(boundsParams({ min: 0, max: 4, unit: undefined })).toEqual({
      min: 0,
      max: 4,
      unit: '',
    });
  });
});

describe('dateInputValue', () => {
  it('cuts a full ISO timestamp down to what a date input takes', () => {
    expect(dateInputValue('2026-09-17T00:00:00.000Z')).toBe('2026-09-17');
    expect(dateInputValue('2026-09-17')).toBe('2026-09-17');
  });

  it('is empty for anything that is not a date', () => {
    expect(dateInputValue(null)).toBe('');
    expect(dateInputValue(1200)).toBe('');
    expect(dateInputValue(true)).toBe('');
    expect(dateInputValue('PAL-80')).toBe('');
  });

  it('will not find a date inside another string, or half of one', () => {
    expect(dateInputValue('week of 2026-09-17')).toBe('');
    expect(dateInputValue('2026-09-1')).toBe('');
  });
});

describe('dateChangeValue', () => {
  it('passes a complete date through', () => {
    expect(dateChangeValue('2026-09-17')).toBe('2026-09-17');
  });

  it('reads a cleared or half-typed field as unset', () => {
    expect(dateChangeValue('')).toBeNull();
    expect(dateChangeValue('2026-09')).toBeNull();
    expect(dateChangeValue('2026-09-17T00:00:00.000Z')).toBeNull();
    expect(dateChangeValue('week of 2026-09-17')).toBeNull();
  });
});

describe('showsRequiredMark', () => {
  it('marks a group the provider requires', () => {
    expect(showsRequiredMark({ available: true, minSelections: 1 })).toBe(true);
    expect(showsRequiredMark({ available: true, minSelections: 2 })).toBe(true);
  });

  it('leaves an optional group unmarked', () => {
    expect(showsRequiredMark({ available: true, minSelections: 0 })).toBe(
      false,
    );
    expect(
      showsRequiredMark({ available: true, minSelections: undefined }),
    ).toBe(false);
  });

  it('leaves a requirement the provider made unavailable unmarked', () => {
    // The buyer cannot answer the group, so it asks nothing of them.
    expect(showsRequiredMark({ available: false, minSelections: 1 })).toBe(
      false,
    );
  });
});

describe('optionPricePrefix', () => {
  it('signs a surcharge', () => {
    expect(optionPricePrefix(1400)).toBe('+');
  });

  it('leaves an amount that carries its own sign alone', () => {
    expect(optionPricePrefix(-250)).toBe('');
  });

  it('renders nothing for a row that adds nothing', () => {
    expect(optionPricePrefix(0)).toBeNull();
  });
});

describe('groupInfoSeverity', () => {
  const error = { severity: 'error', text: 'Out of production.' } as const;
  const warning = { severity: 'warning', text: 'Long lead time.' } as const;
  const info = { severity: 'info', text: 'Fitted at the factory.' } as const;

  it('has none without a message', () => {
    expect(groupInfoSeverity([])).toBeUndefined();
  });

  it('takes the one message it has', () => {
    expect(groupInfoSeverity([info])).toBe('info');
    expect(groupInfoSeverity([warning])).toBe('warning');
    expect(groupInfoSeverity([error])).toBe('error');
  });

  it('takes the most severe of several, wherever it stands', () => {
    expect(groupInfoSeverity([info, warning])).toBe('warning');
    expect(groupInfoSeverity([warning, info])).toBe('warning');
    expect(groupInfoSeverity([info, error, warning])).toBe('error');
    expect(groupInfoSeverity([info, info])).toBe('info');
  });
});

describe('usesChooser', () => {
  it('lists a group of one inline', () => {
    expect(OPTION_CHOOSER_ABOVE).toBe(1);
    expect(usesChooser(1)).toBe(false);
  });

  it('offers a group of two from a chooser', () => {
    expect(usesChooser(2)).toBe(true);
  });

  it('offers the twenty-six colours from a chooser', () => {
    const workbench = makeInitialConfiguration();

    expect(
      usesChooser(groupRowCount(findOptionGroup(workbench, 'color'))),
    ).toBe(true);
  });
});

describe('usesSearch', () => {
  it('offers no search in a panel of seven options', () => {
    expect(OPTION_SEARCH_ABOVE).toBe(7);
    expect(usesSearch(7)).toBe(false);
  });

  it('offers the search from eight options', () => {
    expect(usesSearch(8)).toBe(true);
  });
});

describe('offersNoneRow', () => {
  it('leads an optional single choice with "nothing chosen"', () => {
    expect(offersNoneRow({ maxSelections: 1 })).toBe(true);
    expect(offersNoneRow({ maxSelections: 1, minSelections: 0 })).toBe(true);
  });

  it('gives a required single choice none', () => {
    expect(offersNoneRow({ maxSelections: 1, minSelections: 1 })).toBe(false);
  });

  it('gives a multi choice none, required or not', () => {
    expect(offersNoneRow({})).toBe(false);
    expect(offersNoneRow({ maxSelections: 2 })).toBe(false);
    expect(offersNoneRow({ maxSelections: 3, minSelections: 1 })).toBe(false);
  });
});

describe('NONE_ROW_VALUE', () => {
  // An empty model checks nothing in the group's radio group, so the row that
  // stands for "nothing chosen" must be checked by a value of its own.
  it('is a value of its own, never the empty model', () => {
    expect(NONE_ROW_VALUE).not.toBe('');
  });
});

describe('groupRowCount', () => {
  it('counts "nothing chosen" as a row of an optional single choice', () => {
    const options = findOptionGroup(makeInitialConfiguration(), 'top').options;

    expect(groupRowCount({ options, maxSelections: 1 })).toBe(4);
    expect(groupRowCount({ options, maxSelections: 1, minSelections: 1 })).toBe(
      3,
    );
    expect(groupRowCount({ options })).toBe(3);
  });

  // One real option and "nothing chosen" is a choice of two, so it is made
  // from the chooser like any other.
  it('opens an optional single choice of one real option from the chooser', () => {
    const options = findOptionGroup(
      makeInitialConfiguration(),
      'top',
    ).options.slice(0, 1);

    expect(usesChooser(groupRowCount({ options, maxSelections: 1 }))).toBe(
      true,
    );
    expect(
      usesChooser(
        groupRowCount({ options, maxSelections: 1, minSelections: 1 }),
      ),
    ).toBe(false);
  });
});

describe('optionImage', () => {
  it("reads the first image of the option's product, as the product card does", () => {
    const workbench = makeInitialConfiguration();
    const option = findOption(workbench, 'top-wood');
    option.product!.productImages = [
      {
        fileName: 'beech-front.jpg',
        url: 'https://cdn.example.test/acme/products/beech-front.jpg',
      },
      { fileName: 'beech-side.jpg' },
    ];

    expect(optionImage(option)).toEqual({
      fileName: 'beech-front.jpg',
      url: 'https://cdn.example.test/acme/products/beech-front.jpg',
    });
  });

  it('gives a legacy image its file name and no library url', () => {
    expect(
      optionImage({ product: { productImages: [{ fileName: 'old.jpg' }] } }),
    ).toEqual({ fileName: 'old.jpg', url: null });
  });

  it('has none for an option without a product, or a product without images', () => {
    const workbench = makeInitialConfiguration();
    const option = findOption(workbench, 'top-wood');

    expect(optionImage(option)).toBeUndefined();
    expect(optionImage({ ...option, product: null })).toBeUndefined();
  });

  it('has none for a product the API sent without an image list', () => {
    expect(optionImage({ product: { productImages: null } })).toBeUndefined();
    expect(optionImage({ product: {} })).toBeUndefined();
  });

  it('has none for an image without a file name', () => {
    const workbench = makeInitialConfiguration();
    const option = findOption(workbench, 'top-wood');
    option.product!.productImages = [{ fileName: '' }];

    expect(optionImage(option)).toBeUndefined();
  });
});

describe('hasImageColumn', () => {
  it('is false when no option in the group has an image', () => {
    const workbench = makeInitialConfiguration();

    expect(hasImageColumn(findOptionGroup(workbench, 'top').options)).toBe(
      false,
    );
  });

  it('is true when one option in the group has an image', () => {
    const workbench = makeInitialConfiguration();
    const top = findOptionGroup(workbench, 'top');
    top.options[1]!.product!.productImages = [{ fileName: 'beech.jpg' }];

    expect(hasImageColumn(top.options)).toBe(true);
  });
});

describe('optionBlockReason', () => {
  it('says nothing about a row the buyer may use', () => {
    const workbench = makeInitialConfiguration();

    expect(
      optionBlockReason(findOption(workbench, 'top-wood'), false),
    ).toBeUndefined();
  });

  it('says nothing while the form is locked: a batch in flight is not a fact about the row', () => {
    const cabinet = makeCabinetConfiguration();

    expect(
      optionBlockReason(findOption(cabinet, 'mount-wall'), true),
    ).toBeUndefined();
  });

  it('names a read-only row as read only', () => {
    const workbench = makeInitialConfiguration();
    const option = findOption(workbench, 'top-wood');
    option.readOnly = true;

    expect(optionBlockReason(option, false)).toEqual({ kind: 'read_only' });
  });

  it('does not block a locked row: locked only says why it is selected', () => {
    const workbench = makeInitialConfiguration();
    const option = findOption(workbench, 'top-wood');
    option.selectionSource = 'locked';

    expect(optionBlockReason(option, false)).toBeUndefined();
  });

  it('names a row the rules refuse as unavailable', () => {
    const workbench = makeInitialConfiguration();
    const option = findOption(workbench, 'top-wood');
    option.available = false;

    expect(optionBlockReason(option, false)).toEqual({ kind: 'unavailable' });
  });

  it("gives a blocked row's blocking message as its reason", () => {
    const cabinet = makeCabinetConfiguration();
    const option = findOption(cabinet, 'mount-wall');

    expect(optionBlockReason(option, false)).toEqual({
      kind: 'message',
      message: blockingMessage(option.messages),
    });
  });

  it('names a row of an unavailable group as unavailable, though the row itself is available', () => {
    const workbench = makeInitialConfiguration();

    expect(
      optionBlockReason(findOption(workbench, 'top-wood'), false, true),
    ).toEqual({ kind: 'unavailable' });
  });

  it('keeps a read-only row read only inside an unavailable group', () => {
    const workbench = makeInitialConfiguration();
    const option = findOption(workbench, 'top-wood');
    option.readOnly = true;

    expect(optionBlockReason(option, false, true)).toEqual({
      kind: 'read_only',
    });
  });

  it("gives an unavailable group's row its blocking message first", () => {
    const cabinet = makeCabinetConfiguration();
    const option = findOption(cabinet, 'mount-wall');

    expect(optionBlockReason(option, false, true)).toEqual({
      kind: 'message',
      message: blockingMessage(option.messages),
    });
  });

  it('says nothing about a row of an unavailable group while the form is locked', () => {
    const workbench = makeInitialConfiguration();

    expect(
      optionBlockReason(findOption(workbench, 'top-wood'), true, true),
    ).toBeUndefined();
  });
});

describe('shownOptions', () => {
  function blankOf(id: string, parts: Partial<ConfigurationOption> = {}) {
    const option = findOption(makeInitialConfiguration(), id);
    return { ...option, name: '', articleNumber: '', ...parts };
  }

  it('leaves out an option with neither a name nor an article number', () => {
    const top = findOptionGroup(makeInitialConfiguration(), 'top');
    const real = top.options.map((option) => option.id);
    top.options.push(blankOf('top-wood', { id: 'blank' }));

    expect(shownOptions(top).map((option) => option.id)).toEqual(real);
  });

  it('keeps an option with a name only, or an article number only', () => {
    const named = blankOf('top-wood', { id: 'named', name: 'Beech' });
    const numbered = blankOf('top-wood', {
      id: 'numbered',
      articleNumber: 'F-1',
    });

    expect(
      shownOptions({ options: [named, numbered] }).map((option) => option.id),
    ).toEqual(['named', 'numbered']);
  });

  it('treats a name and an article number of only spaces as blank', () => {
    const spaces = blankOf('top-wood', { name: '  ', articleNumber: ' ' });

    expect(shownOptions({ options: [spaces] })).toEqual([]);
  });

  it('keeps a blank option the provider has selected, so a selection is never hidden', () => {
    const selected = blankOf('top-wood', { selected: true });

    expect(shownOptions({ options: [selected] })).toEqual([selected]);
  });

  it('leaves the group it was given untouched', () => {
    const top = findOptionGroup(makeInitialConfiguration(), 'top');
    top.options.push(blankOf('top-wood', { id: 'blank' }));
    const count = top.options.length;

    shownOptions(top);

    expect(top.options).toHaveLength(count);
  });
});

describe('hasNothingToChoose', () => {
  it('is false for a group with a row the buyer may choose', () => {
    const workbench = makeInitialConfiguration();

    expect(hasNothingToChoose(findOptionGroup(workbench, 'top'))).toBe(false);
  });

  it('is true for a group the provider made unavailable, whatever its rows say', () => {
    const top = findOptionGroup(makeInitialConfiguration(), 'top');
    top.available = false;

    expect(hasNothingToChoose(top)).toBe(true);
  });

  it('is true for an available group whose every row is unavailable', () => {
    const top = findOptionGroup(makeInitialConfiguration(), 'top');
    for (const option of top.options) option.available = false;

    expect(hasNothingToChoose(top)).toBe(true);
  });

  it('is false while one row is still available', () => {
    const top = findOptionGroup(makeInitialConfiguration(), 'top');
    for (const option of top.options.slice(1)) option.available = false;

    expect(hasNothingToChoose(top)).toBe(false);
  });

  it('is false for an available group with no rows of its own, only nested groups', () => {
    expect(hasNothingToChoose({ available: true, options: [] })).toBe(false);
  });

  it('is true for an unavailable group with no rows of its own', () => {
    expect(hasNothingToChoose({ available: false, options: [] })).toBe(true);
  });

  it('is true when every row is one the buyer is not shown', () => {
    const top = findOptionGroup(makeInitialConfiguration(), 'top');
    for (const option of top.options) {
      option.name = '';
      option.articleNumber = '';
      option.selected = false;
    }

    expect(top.options.every((option) => option.available)).toBe(true);
    expect(hasNothingToChoose(top)).toBe(true);
  });

  it('ignores a blank row while the shown rows are all unavailable', () => {
    const top = findOptionGroup(makeInitialConfiguration(), 'top');
    for (const option of top.options) option.available = false;
    top.options.push({
      ...top.options[0]!,
      id: 'blank',
      name: '',
      articleNumber: '',
      selected: false,
      available: true,
    });

    expect(hasNothingToChoose(top)).toBe(true);
  });
});

describe('leavesNothingToDecide', () => {
  /** Table top cut down to its chosen row: one required single choice. */
  function settledTop() {
    const top = findOptionGroup(makeInitialConfiguration(), 'top');
    top.options = top.options.slice(0, 1);
    return top;
  }

  it('is true for a required single choice of one chosen option', () => {
    expect(leavesNothingToDecide(settledTop())).toBe(true);
  });

  it('is false for a required single choice with more than one option', () => {
    const top = findOptionGroup(makeInitialConfiguration(), 'top');

    expect(leavesNothingToDecide(top)).toBe(false);
  });

  it('counts the rows the buyer is shown, not the blank ones', () => {
    const top = findOptionGroup(makeInitialConfiguration(), 'top');
    for (const option of top.options.slice(1)) {
      option.name = '';
      option.articleNumber = '';
    }

    expect(leavesNothingToDecide(top)).toBe(true);
  });

  it('is false for an optional single choice, which can be undone to nothing', () => {
    expect(
      leavesNothingToDecide({ ...settledTop(), minSelections: undefined }),
    ).toBe(false);
    expect(leavesNothingToDecide({ ...settledTop(), minSelections: 0 })).toBe(
      false,
    );
  });

  it('is false for a multi choice of one required option', () => {
    expect(leavesNothingToDecide({ ...settledTop(), maxSelections: 2 })).toBe(
      false,
    );
    expect(
      leavesNothingToDecide({ ...settledTop(), maxSelections: undefined }),
    ).toBe(false);
  });

  it('is false while the one option is not chosen', () => {
    const top = settledTop();
    top.options[0]!.selected = false;

    expect(leavesNothingToDecide(top)).toBe(false);
  });

  it('is false for a one-option group the provider holds read-only', () => {
    const top = settledTop();
    top.options[0]!.readOnly = true;

    expect(leavesNothingToDecide(top)).toBe(false);
  });

  it('is false when the one option is unavailable', () => {
    const top = settledTop();
    top.options[0]!.available = false;

    expect(leavesNothingToDecide(top)).toBe(false);
  });

  it('is false when the provider made the group unavailable', () => {
    expect(leavesNothingToDecide({ ...settledTop(), available: false })).toBe(
      false,
    );
  });

  it('is false for a group with no rows of its own', () => {
    expect(leavesNothingToDecide({ ...settledTop(), options: [] })).toBe(false);
  });
});

describe('quantityIsFixed', () => {
  it('is open when neither bound is set', () => {
    expect(quantityIsFixed({})).toBe(false);
  });

  it('is open across a range', () => {
    expect(quantityIsFixed({ minQuantity: 1, maxQuantity: 5 })).toBe(false);
  });

  it('is fixed at one when both bounds are one', () => {
    expect(quantityIsFixed({ minQuantity: 1, maxQuantity: 1 })).toBe(true);
  });

  it('is fixed above one when both bounds meet there', () => {
    expect(quantityIsFixed({ minQuantity: 2, maxQuantity: 2 })).toBe(true);
  });

  it('reads a missing minimum as one, as the stepper does', () => {
    expect(quantityIsFixed({ maxQuantity: 1 })).toBe(true);
    expect(quantityIsFixed({ maxQuantity: 2 })).toBe(false);
  });

  it('reads a missing maximum as unbounded', () => {
    expect(quantityIsFixed({ minQuantity: 3 })).toBe(false);
  });

  it('calls a maximum below the minimum fixed: nothing can be stepped to', () => {
    expect(quantityIsFixed({ minQuantity: 3, maxQuantity: 2 })).toBe(true);
  });
});

describe('showsQuantityStepper', () => {
  const open = { selected: true, minQuantity: 1, maxQuantity: 2 };

  it('steps a chosen row with a range in a quantity-editable group', () => {
    expect(showsQuantityStepper(open, true)).toBe(true);
  });

  it('leaves the stepper out where the group does not edit quantities', () => {
    expect(showsQuantityStepper(open, false)).toBe(false);
  });

  it('leaves the stepper out of a row that is not chosen', () => {
    expect(showsQuantityStepper({ ...open, selected: false }, true)).toBe(
      false,
    );
  });

  it('leaves the stepper out of a fixed quantity', () => {
    expect(showsQuantityStepper({ ...open, maxQuantity: 1 }, true)).toBe(false);
  });
});

describe('quantityStepperMin', () => {
  it('reads a missing minimum as one', () => {
    expect(quantityStepperMin({})).toBe(1);
  });

  it('never steps below one, even where the row allows 0', () => {
    expect(quantityStepperMin({ minQuantity: 0 })).toBe(1);
  });

  it('keeps a minimum above one', () => {
    expect(quantityStepperMin({ minQuantity: 2 })).toBe(2);
  });
});

describe('signedOptionPrice', () => {
  it('signs a surcharge', () => {
    expect(signedOptionPrice(1400, 'SEK', 'en-US')).toBe(
      `+${formatPrice(1400, 'SEK', 'en-US')}`,
    );
  });

  it('leaves a reduction to the sign the amount carries', () => {
    expect(signedOptionPrice(-250, 'SEK', 'en-US')).toBe(
      formatPrice(-250, 'SEK', 'en-US'),
    );
  });

  it('shows nothing for a row that adds nothing', () => {
    expect(signedOptionPrice(0, 'SEK', 'en-US')).toBe('');
  });

  it('falls back to the default currency when the price names none', () => {
    expect(signedOptionPrice(150, undefined, 'en-US')).toBe(
      `+${formatPrice(150, 'SEK', 'en-US')}`,
    );
  });
});

describe('matchesOptionQuery', () => {
  it('matches every row on an empty query', () => {
    const workbench = makeInitialConfiguration();

    expect(matchesOptionQuery(findOption(workbench, 'top-wood'), '')).toBe(
      true,
    );
    expect(matchesOptionQuery(findOption(workbench, 'top-wood'), '   ')).toBe(
      true,
    );
  });

  it('matches the name whatever the case', () => {
    const workbench = makeInitialConfiguration();
    const wood = findOption(workbench, 'top-wood');

    expect(matchesOptionQuery(wood, 'BEECH')).toBe(true);
    expect(matchesOptionQuery(wood, 'steel')).toBe(false);
  });

  it('matches the article number, which is the other line the row shows', () => {
    const workbench = makeInitialConfiguration();
    const wood = findOption(workbench, 'top-wood');

    expect(wood.name).not.toContain('TOP-WOOD');
    expect(matchesOptionQuery(wood, 'top-wood')).toBe(true);
  });

  it("searches the option's own name and article number, with no product", () => {
    const workbench = makeInitialConfiguration();
    const wood = { ...findOption(workbench, 'top-wood'), product: null };
    wood.name = 'Provider name';
    wood.articleNumber = 'ERP-4711';

    expect(matchesOptionQuery(wood, 'provider')).toBe(true);
    expect(matchesOptionQuery(wood, 'erp-47')).toBe(true);
    expect(matchesOptionQuery(wood, 'beech')).toBe(false);
  });
});

describe('messagesBesides', () => {
  it('returns the list untouched when none of it was promoted', () => {
    const cascaded = makeCascadedConfiguration();
    const messages = findOption(cascaded, 'acc-castors').messages;

    expect(messagesBesides(messages, undefined)).toBe(messages);
  });

  it('drops the one message that is already shown as the reason', () => {
    const cascaded = makeCascadedConfiguration();
    const messages = findOption(cascaded, 'acc-castors').messages;

    expect(messagesBesides(messages, messages[0])).toEqual([]);
  });

  it('keeps a second message the reason line does not carry', () => {
    const cascaded = makeCascadedConfiguration();
    const option = findOption(cascaded, 'acc-castors');
    const extra = { severity: 'warning' as const, text: 'Ships in 6 weeks.' };
    option.messages.push(extra);

    expect(messagesBesides(option.messages, option.messages[0])).toEqual([
      extra,
    ]);
  });
});

describe('boundsNarrowed', () => {
  it('sees the rule that capped the width', () => {
    const workbench = makeInitialConfiguration();
    const cascaded = makeCascadedConfiguration();

    expect(
      boundsNarrowed(
        findVariable(workbench, 'width'),
        findVariable(cascaded, 'width'),
      ),
    ).toBe(true);
  });

  it('is false while the range is the one it started with', () => {
    const workbench = makeInitialConfiguration();

    expect(
      boundsNarrowed(
        findVariable(workbench, 'width'),
        findVariable(workbench, 'width'),
      ),
    ).toBe(false);
  });

  it('sees a rule that lifted the floor', () => {
    expect(
      boundsNarrowed({ min: 800, max: 2000 }, { min: 1000, max: 2000 }),
    ).toBe(true);
  });

  it('is false for a range the rules widened', () => {
    expect(
      boundsNarrowed({ min: 800, max: 2000 }, { min: 600, max: 2400 }),
    ).toBe(false);
  });

  it('counts an end the rules gave a number for the first time', () => {
    // An absent end is an open one; capping it is as much a narrowing as
    // lowering a cap that was already there.
    expect(
      boundsNarrowed(
        { min: undefined, max: undefined },
        { min: 1000, max: 1600 },
      ),
    ).toBe(true);
  });

  it('counts a floor the rules gave a number for the first time', () => {
    // On its own, so the clause for the other end cannot answer for it.
    expect(
      boundsNarrowed({ min: undefined, max: 2000 }, { min: 1000, max: 2000 }),
    ).toBe(true);
  });

  it('is false when the rules opened an end that had a number', () => {
    expect(
      boundsNarrowed(
        { min: 800, max: 2000 },
        { min: undefined, max: undefined },
      ),
    ).toBe(false);
  });
});

describe('emptyStep', () => {
  // An empty field counts as 0, and a step from there is clamped to the range.
  it('steps up from zero by one when the variable has no step', () => {
    expect(emptyStep({}, 'up')).toBe(1);
  });

  it('steps down from zero by one when negatives are allowed', () => {
    expect(emptyStep({}, 'down')).toBe(-1);
  });

  it("steps by the variable's own step", () => {
    expect(emptyStep({ step: 0.5 }, 'up')).toBe(0.5);
    expect(emptyStep({ step: 0.5 }, 'down')).toBe(-0.5);
  });

  it('clamps a step up into a floor above it', () => {
    expect(emptyStep({ min: 5 }, 'up')).toBe(5);
    expect(emptyStep({ min: 800, step: 100 }, 'up')).toBe(800);
  });

  it('clamps a step down into a ceiling below it', () => {
    expect(emptyStep({ max: -5 }, 'down')).toBe(-5);
  });

  it('leaves a step inside the range alone', () => {
    expect(emptyStep({ min: -10, max: 10 }, 'up')).toBe(1);
    expect(emptyStep({ min: -10, max: 10 }, 'down')).toBe(-1);
    expect(emptyStep({ max: 0.5 }, 'down')).toBe(-1);
  });

  it('steps up from a floor of zero to the first step', () => {
    expect(emptyStep({ min: 0 }, 'up')).toBe(1);
    expect(emptyStep({ min: 0, max: 1000, step: 10 }, 'up')).toBe(10);
  });

  it('has no step down past a floor, as a filled field has none', () => {
    expect(emptyStep({ min: 0 }, 'down')).toBeNull();
    expect(emptyStep({ min: 5 }, 'down')).toBeNull();
  });

  it('has no step up past a ceiling', () => {
    expect(emptyStep({ max: 0 }, 'up')).toBeNull();
    expect(emptyStep({ max: 0.5 }, 'up')).toBeNull();
  });

  it('steps onto a bound exactly', () => {
    expect(emptyStep({ min: -1 }, 'down')).toBe(-1);
    expect(emptyStep({ max: 1 }, 'up')).toBe(1);
  });
});

describe('refusesVariable', () => {
  const refused = {
    type: 'variable',
    variableId: 'width',
    value: 0,
  } as const;

  it('names the variable the refused change was aimed at', () => {
    expect(refusesVariable(refused, 'width')).toBe(true);
  });

  it('names no other variable', () => {
    expect(refusesVariable(refused, 'depth')).toBe(false);
  });

  it('names nothing when an option or nothing was refused', () => {
    expect(
      refusesVariable(
        {
          type: 'option',
          optionId: 'width',
          instanceId: '1',
          selected: true,
          quantity: 1,
          lock: 'none',
        },
        'width',
      ),
    ).toBe(false);
    expect(refusesVariable(null, 'width')).toBe(false);
  });
});

describe('refusesOptionIn', () => {
  const group = {
    options: [
      { id: 'oak', instanceId: '1' },
      { id: 'ash', instanceId: '1' },
    ],
  };
  const pick = (optionId: string, instanceId = '1') =>
    ({
      type: 'option',
      optionId,
      instanceId,
      selected: true,
      quantity: 1,
      lock: 'none',
    }) as const;

  it('answers for a group holding the refused option', () => {
    expect(refusesOptionIn(pick('ash'), group)).toBe(true);
  });

  it('matches the instance too, not only the option id', () => {
    expect(refusesOptionIn(pick('ash', '2'), group)).toBe(false);
  });

  it("does not answer for another group's option", () => {
    expect(refusesOptionIn(pick('steel'), group)).toBe(false);
  });

  it('does not answer for a refused variable or for nothing', () => {
    expect(
      refusesOptionIn({ type: 'variable', variableId: 'oak', value: 1 }, group),
    ).toBe(false);
    expect(refusesOptionIn(null, group)).toBe(false);
  });
});

describe('selectionLimit', () => {
  const picked = (...selected: boolean[]) =>
    selected.map((value) => ({ selected: value }));

  it('counts the picks of a bounded multi choice against its maximum', () => {
    expect(
      selectionLimit({ maxSelections: 2, options: picked(true, false, false) }),
    ).toEqual({ count: 1, max: 2 });
  });

  it('counts nothing chosen as zero', () => {
    expect(
      selectionLimit({
        maxSelections: 3,
        options: picked(false, false, false, false),
      }),
    ).toEqual({ count: 0, max: 3 });
  });

  it('has none when the maximum is as many as the group has, so it cannot be reached', () => {
    expect(
      selectionLimit({ maxSelections: 3, options: picked(true, false, false) }),
    ).toBeUndefined();
    expect(
      selectionLimit({ maxSelections: 99, options: picked(true, false) }),
    ).toBeUndefined();
  });

  it('has none for an unbounded group', () => {
    expect(selectionLimit({ options: picked(true, true) })).toBeUndefined();
  });

  it('has none for a single choice, which replaces rather than adds', () => {
    expect(
      selectionLimit({ maxSelections: 1, options: picked(true, false) }),
    ).toBeUndefined();
  });
});

describe('isAtSelectionLimit', () => {
  const group = (
    maxSelections: number | undefined,
    ...selected: boolean[]
  ) => ({
    maxSelections,
    options: selected.map((value) => ({ selected: value })),
  });

  it('is not reached below the maximum', () => {
    expect(isAtSelectionLimit(group(2, true, false, false))).toBe(false);
  });

  it('is reached at the maximum', () => {
    expect(isAtSelectionLimit(group(2, true, true, false))).toBe(true);
  });

  it('is reached over it, when the provider holds more than the group allows', () => {
    expect(isAtSelectionLimit(group(2, true, true, true))).toBe(true);
  });

  it('is never reached in an unbounded group or a single choice', () => {
    expect(isAtSelectionLimit(group(undefined, true, true, true))).toBe(false);
    expect(isAtSelectionLimit(group(3, true, true, true))).toBe(false);
    expect(isAtSelectionLimit(group(1, true, false))).toBe(false);
  });
});
