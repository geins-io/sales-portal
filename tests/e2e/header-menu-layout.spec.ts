import {
  test,
  expect,
  isVideoPlayerUrl,
  type Locator,
  type Page,
} from './fixtures';
import { noteOutOfScope, outOfScope, waitForHydration } from './helpers';
import { apiGet } from './api-call';

/**
 * The header menu opens in the layout the store settings name (Menu layout:
 * mega menu, mega menu with collapsible categories, or catalogue).
 *
 * Each test reads `layout.menu` from `/api/config` and runs only for the
 * layout the target has saved; switching the setting in Studio switches which
 * test runs. Every value is covered at unit level.
 */

type MenuLayout = 'mega' | 'collapsible' | 'catalogue';

// The outer <nav>; the menu root inside it is a <nav> too.
const BAR = 'nav.bg-nav-bar-background';
const PANEL = '[data-slot="navigation-menu-content"]';

async function savedLayout(page: Page): Promise<MenuLayout> {
  const response = await apiGet(page.request, '/api/config');
  expect(response.ok(), '/api/config did not answer 200').toBe(true);
  const menu = (await response.json())?.layout?.menu as
    | { type?: string | null; collapsibleCategories?: boolean | null }
    | null
    | undefined;
  if (menu?.type === 'catalogue') return 'catalogue';
  return menu?.collapsibleCategories === true ? 'collapsible' : 'mega';
}

async function onlyFor(page: Page, layout: MenuLayout) {
  const saved = await savedLayout(page);
  outOfScope(
    saved !== layout,
    'tenant-config',
    `the store's menu layout is ${saved}`,
  );
}

const TRIGGER = '[data-slot="navigation-menu-trigger"]';
const OPEN_PANEL = `${PANEL}[data-state="open"]`;

async function loadBar(
  page: Page,
  path = '/',
): Promise<{ bar: Locator; triggers: Locator }> {
  await page.goto(path);
  await waitForHydration(page);
  const bar = page.locator(BAR);
  await expect(bar).toBeVisible();
  const triggers = bar.locator(TRIGGER);
  outOfScope(
    (await triggers.count()) === 0,
    'tenant-config',
    'the header menu has no item with children',
  );
  return { bar, triggers };
}

/**
 * The top item whose panel holds the most of `selector`, so a menu with
 * several categories is the one tested whatever order the tenant keeps.
 */
async function richestMenu(page: Page, selector: string): Promise<number> {
  const { bar, triggers } = await loadBar(page);
  let best = 0;
  let most = -1;
  const count = await triggers.count();
  for (let i = 0; i < count; i++) {
    await triggers.nth(i).hover();
    await expect(triggers.nth(i)).toHaveAttribute('data-state', 'open');
    const found = await bar.locator(OPEN_PANEL).locator(selector).count();
    if (found > most) [best, most] = [i, found];
  }
  return best;
}

/** Opens a top item with children as a buyer does: by hovering. */
async function openMenu(
  page: Page,
  index = 0,
): Promise<{ bar: Locator; panel: Locator }> {
  const { bar, triggers } = await loadBar(page);
  const trigger = triggers.nth(index);
  await trigger.hover();
  await expect(trigger).toHaveAttribute('data-state', 'open');
  const panel = bar.locator(OPEN_PANEL);
  await expect(panel).toBeVisible();
  return { bar, panel };
}

/**
 * Opens a top item from the keyboard and tabs into its panel. A menu opened
 * by hover keeps its panel out of the tab order until focus enters it so.
 */
async function openMenuByKeyboard(page: Page, index: number): Promise<Locator> {
  const { bar, triggers } = await loadBar(page);
  const trigger = triggers.nth(index);
  await trigger.focus();
  await page.keyboard.press('Enter');
  await expect(trigger).toHaveAttribute('data-state', 'open');
  const panel = bar.locator(OPEN_PANEL);
  await page.keyboard.press('Tab');
  await expect
    .poll(() => panel.evaluate((el) => el.contains(document.activeElement)))
    .toBe(true);
  return panel;
}

/**
 * The position of the focused element among the panel's reachable controls
 * (in the tab order and not folded), -1 when focus is elsewhere, and how
 * many there are.
 */
function focusInPanel(panel: Locator) {
  return panel.evaluate((root) => {
    const reachable = Array.from(
      root.querySelectorAll<HTMLElement>('a, button'),
    ).filter((el) => el.tabIndex >= 0 && !el.closest('[inert]'));
    return {
      at: reachable.indexOf(document.activeElement as HTMLElement),
      of: reachable.length,
    };
  });
}

/**
 * How a row reads: text size and weight, padding, corners and height. A
 * category link must read the same as a category button beside it.
 */
function rowLook(row: Locator) {
  return row.evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
      padding: style.padding,
      radius: style.borderTopLeftRadius,
      // Layout height: the panel opens with a zoom, and a rendered height
      // read mid-animation is scaled by it.
      height: (el as HTMLElement).offsetHeight,
    };
  });
}

/**
 * The links and buttons under `root`, as named (text or aria-label) and
 * unnamed. Decoration hidden from assistive tech, such as the bar's scroll
 * arrows, is left out. Text, not visible text: a folded row is still named.
 */
function rowNames(root: Locator) {
  return root.locator('a, button').evaluateAll((rows) => {
    const shown = rows.filter((row) => !row.closest('[aria-hidden="true"]'));
    const named = (row: Element) =>
      !!row.textContent?.trim() || !!row.getAttribute('aria-label')?.trim();
    return {
      named: shown.filter(named).length,
      unnamed: shown
        .filter((row) => !named(row))
        .map((row) => row.outerHTML.slice(0, 200)),
    };
  });
}

async function expectNamedRows(root: Locator, where: string) {
  const { named, unnamed } = await rowNames(root);
  expect(unnamed, `rows without a name in ${where}`).toEqual([]);
  expect(named, `named rows in ${where}`).toBeGreaterThan(0);
}

/** Whether focus sits in a folded (inert) part of the menu. */
function focusIsInert(page: Page) {
  return page.evaluate(() => !!document.activeElement?.closest('[inert]'));
}

test.describe('Header menu layout from the store settings', () => {
  test.beforeEach(({ isMobile }) => {
    outOfScope(isMobile, 'mobile-project', 'the header menu is desktop only');
  });

  test('the mega menu lists every second-level heading with its third level under it', async ({
    page,
  }) => {
    await onlyFor(page, 'mega');
    const { panel } = await openMenu(page);

    await expect(panel.locator('.grid.grid-cols-5')).toBeVisible();
    await expect(panel.locator('a').first()).toBeVisible();
    await expect(panel.locator('button[aria-expanded]')).toHaveCount(0);
    await expect(panel.locator('[data-testid="menu-collapsible"]')).toHaveCount(
      0,
    );
    await expect(panel.locator('[data-testid="menu-catalogue"]')).toHaveCount(
      0,
    );
    await expect(
      page.locator('[data-testid="menu-catalogue-backdrop"]'),
    ).toHaveCount(0);
  });

  test('names every row in a non-default locale, whatever the layout', async ({
    page,
  }) => {
    // A CMS item has no name in a language nobody translated it into.
    const response = await apiGet(page.request, '/api/config');
    expect(response.ok(), '/api/config did not answer 200').toBe(true);
    const config = await response.json();
    const short = (tag: string) => tag.split('-')[0]!;
    const fallback = short(String(config?.locale ?? ''));
    const others = ((config?.availableLocales ?? []) as string[])
      .map(short)
      .filter((code) => code !== fallback);
    outOfScope(
      others.length === 0,
      'tenant-config',
      'the store offers a single locale',
    );
    const code = others.includes('en') ? 'en' : others[0]!;

    const { bar, triggers } = await loadBar(
      page,
      `/${config?.market}/${code}/`,
    );
    await expectNamedRows(bar, `the bar in ${code}`);
    const count = await triggers.count();
    for (let i = 0; i < count; i++) {
      await triggers.nth(i).hover();
      await expect(triggers.nth(i)).toHaveAttribute('data-state', 'open');
      const panel = bar.locator(OPEN_PANEL);
      await expect(panel).toBeVisible();
      await expectNamedRows(panel, `menu ${i + 1} in ${code}`);
    }
  });

  test.describe('collapsible categories', () => {
    const TOGGLE = 'button[aria-expanded]';

    async function openCollapsible(page: Page) {
      const { panel } = await openMenu(page, await richestMenu(page, TOGGLE));
      await expect(
        panel.locator('[data-testid="menu-collapsible"]'),
      ).toBeVisible();
      const toggles = panel.locator(TOGGLE);
      outOfScope(
        (await toggles.count()) === 0,
        'tenant-config',
        'no second-level category in the header menu has children',
      );
      return { panel, toggles };
    }

    test('show a heading without children like a folded toggle heading', async ({
      page,
    }) => {
      await onlyFor(page, 'collapsible');
      const { panel, toggles } = await openCollapsible(page);
      const plain = panel.locator(
        '[data-testid="menu-collapsible"] > ul > li > a',
      );
      outOfScope(
        (await plain.count()) === 0,
        'tenant-config',
        'every second-level category in the menu has children',
      );
      expect(await rowLook(plain.first())).toEqual(
        await rowLook(toggles.first()),
      );
    });

    test('fold the third level behind whole-row toggles, several open at once', async ({
      page,
    }) => {
      await onlyFor(page, 'collapsible');
      const { panel, toggles } = await openCollapsible(page);

      const count = await toggles.count();
      for (let i = 0; i < count; i++) {
        await expect(toggles.nth(i)).toHaveAttribute('aria-expanded', 'false');
      }
      const first = toggles.first();
      const region = panel.locator(
        `#${await first.getAttribute('aria-controls')}`,
      );
      await expect(region.locator('a').first()).not.toBeInViewport();
      expect((await region.boundingBox())?.height ?? 0).toBeLessThan(1);

      // The chevron end of the row toggles as well as the label.
      const box = await first.boundingBox();
      expect(box).not.toBeNull();
      await first.click({
        position: { x: box!.width - 6, y: box!.height / 2 },
      });
      await expect(first).toHaveAttribute('aria-expanded', 'true');
      await expect(region.locator('a').first()).toBeVisible();
      await expect(first).toHaveCSS('font-weight', '600');
      expect(await region.locator('a').count()).toBeGreaterThanOrEqual(2);

      if (count > 1) {
        await toggles.nth(1).click();
        await expect(toggles.nth(1)).toHaveAttribute('aria-expanded', 'true');
        await expect(first).toHaveAttribute('aria-expanded', 'true');
      }

      await first.click();
      await expect(first).toHaveAttribute('aria-expanded', 'false');
      await expect(panel).toBeVisible();
    });

    test('keep folded links out of Tab and the arrow keys', async ({
      page,
    }) => {
      await onlyFor(page, 'collapsible');
      const index = await richestMenu(page, TOGGLE);

      // Each key from a freshly entered panel: once focus leaves it, the
      // menu takes its controls out of the tab order again.
      async function enter() {
        const panel = await openMenuByKeyboard(page, index);
        const toggles = panel.locator(TOGGLE);
        outOfScope(
          (await toggles.count()) === 0,
          'tenant-config',
          'no second-level category in the header menu has children',
        );
        const first = toggles.first();
        await first.focus();
        return { panel, first };
      }

      // Folded, the next stop is the next heading, or out of the panel.
      for (const key of ['Tab', 'ArrowDown']) {
        const { panel } = await enter();
        const from = await focusInPanel(panel);
        expect(from.at).toBeGreaterThanOrEqual(0);
        await page.keyboard.press(key);
        expect(await focusIsInert(page), `${key} landed on a folded link`).toBe(
          false,
        );
        const to = await focusInPanel(panel);
        if (from.at + 1 < from.of) {
          expect(to.at, `${key} did not reach the next heading`).toBe(
            from.at + 1,
          );
        } else if (key === 'Tab') {
          expect(to.at, 'Tab stayed in the panel').toBe(-1);
        } else {
          expect(to.at, 'ArrowDown moved off the last heading').toBe(from.at);
        }
      }

      // Open, its first link is next in line, for Tab and ArrowDown alike.
      for (const key of ['Tab', 'ArrowDown']) {
        const { panel, first } = await enter();
        await page.keyboard.press('Enter');
        await expect(first).toHaveAttribute('aria-expanded', 'true');
        await expect(first).toBeFocused();
        const region = panel.locator(
          `#${await first.getAttribute('aria-controls')}`,
        );
        await page.keyboard.press(key);
        await expect(region.locator('a').first()).toBeFocused();
      }
    });

    test('slide open, and not when the buyer prefers reduced motion', async ({
      page,
    }) => {
      await onlyFor(page, 'collapsible');
      const { panel, toggles } = await openCollapsible(page);
      const region = panel.locator(
        `#${await toggles.first().getAttribute('aria-controls')}`,
      );
      await expect(region).toHaveCSS(
        'transition-property',
        'grid-template-rows',
      );

      await page.emulateMedia({ reducedMotion: 'reduce' });
      await expect(region).toHaveCSS('transition-property', 'none');
    });
  });

  test.describe('catalogue', () => {
    async function openCatalogue(page: Page) {
      const { bar, panel } = await openMenu(
        page,
        await richestMenu(page, 'button[aria-expanded]'),
      );
      const catalogue = panel.locator('[data-testid="menu-catalogue"]');
      await expect(catalogue).toBeVisible();
      const columns = catalogue.locator('[data-menu-column]');
      return {
        bar,
        catalogue,
        box: page.locator('[data-testid="menu-catalogue-panel"]'),
        dim: page.locator('[data-testid="menu-catalogue-backdrop"]'),
        columns,
        // The second level only: an open column holds toggles too.
        categories: columns.first().locator('button[aria-expanded]'),
      };
    }

    type MenuNode = {
      label?: string | null;
      title?: string | null;
      hidden?: boolean | null;
      children?: MenuNode[] | null;
    };

    /**
     * Whether the header menu's data holds a visible fourth level, read as
     * the catalogue reads it, four levels deep. The test is out of scope only
     * when the data has none; a menu that holds one must show it.
     */
    async function menuHasFourthLevel(page: Page): Promise<boolean> {
      const config = await (await apiGet(page.request, '/api/config')).json();
      const location =
        config?.cms?.menus?.header_main?.menuLocationId ?? 'main';
      const response = await apiGet(
        page.request,
        `/api/cms/menu?menuLocationId=${encodeURIComponent(location)}&depth=4`,
      );
      expect(response.ok(), '/api/cms/menu did not answer 200').toBe(true);
      const visible = (items?: MenuNode[] | null) =>
        (items ?? []).filter(
          (item) =>
            item.hidden !== true &&
            !!(item.label?.trim() || item.title?.trim()),
        );
      const deeper = (
        items: MenuNode[] | null | undefined,
        levels: number,
      ): boolean =>
        levels === 0 ||
        visible(items).some((item) => deeper(item.children, levels - 1));
      return deeper((await response.json())?.menuItems, 4);
    }

    /**
     * Opens the first second-level category whose column holds a toggle, a
     * third-level item with children, in whichever top item has one.
     */
    async function openThirdLevelToggle(page: Page) {
      outOfScope(
        !(await menuHasFourthLevel(page)),
        'tenant-config',
        'the header menu holds no fourth level',
      );
      const { bar, triggers } = await loadBar(page);
      const count = await triggers.count();
      for (let i = 0; i < count; i++) {
        await triggers.nth(i).hover();
        await expect(triggers.nth(i)).toHaveAttribute('data-state', 'open');
        const columns = bar
          .locator(OPEN_PANEL)
          .locator('[data-testid="menu-catalogue"] [data-menu-column]');
        const categories = columns.first().locator('button[aria-expanded]');
        const n = await categories.count();
        for (let j = 0; j < n; j++) {
          await categories.nth(j).click();
          await expect(columns).toHaveCount(2);
          const toggles = columns.nth(1).locator('button[aria-expanded]');
          if ((await toggles.count()) > 0) {
            return { columns, category: categories.nth(j), toggles };
          }
        }
      }
      throw new Error(
        'the menu holds a fourth level, but no third-level item opens it',
      );
    }

    test('shows a category without children like the category buttons', async ({
      page,
    }) => {
      await onlyFor(page, 'catalogue');
      const { columns, categories } = await openCatalogue(page);
      const link = columns.first().locator(':scope > a');
      outOfScope(
        (await link.count()) === 0 || (await categories.count()) === 0,
        'tenant-config',
        'the menu has no second-level category both with and without children',
      );
      expect(await rowLook(link.first())).toEqual(
        await rowLook(categories.first()),
      );
    });

    test('opens on the list alone, and a category opens one column beside it', async ({
      page,
    }) => {
      await onlyFor(page, 'catalogue');
      const { columns, categories } = await openCatalogue(page);
      await expect(columns).toHaveCount(1);
      const count = await categories.count();
      for (let i = 0; i < count; i++) {
        await expect(categories.nth(i)).toHaveAttribute(
          'aria-expanded',
          'false',
        );
      }
      outOfScope(
        count === 0,
        'tenant-config',
        'no second-level category in the first menu has children',
      );

      const first = categories.first();
      await first.click();
      await expect(first).toHaveAttribute('aria-expanded', 'true');
      await expect(columns).toHaveCount(2);
      await expect(columns.nth(1)).toHaveAttribute(
        'id',
        (await first.getAttribute('aria-controls'))!,
      );
      // The column opens headed by a link, with every third level folded.
      await expect(columns.nth(1).locator('a').first()).toBeVisible();
      const toggles = columns.nth(1).locator('button');
      for (let i = 0; i < (await toggles.count()); i++) {
        await expect(toggles.nth(i)).toHaveAttribute('aria-expanded', 'false');
      }

      if (count > 1) {
        await categories.nth(1).click();
        await expect(first).toHaveAttribute('aria-expanded', 'false');
        await expect(columns).toHaveCount(2);
      }
      await categories.nth(count > 1 ? 1 : 0).click();
      await expect(columns).toHaveCount(1);
    });

    test('a third-level category with children opens a fourth level beside it', async ({
      page,
    }) => {
      await onlyFor(page, 'catalogue');
      const { columns, category, toggles } = await openThirdLevelToggle(page);
      const toggle = toggles.first();
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');

      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(columns).toHaveCount(3);
      await expect(columns.nth(2)).toHaveAttribute(
        'id',
        (await toggle.getAttribute('aria-controls'))!,
      );
      // Four levels at most: the fourth holds links only, headed by the item.
      const fourth = columns.nth(2);
      await expect(fourth.locator('button')).toHaveCount(0);
      await expect(fourth.locator('a').first()).toHaveAttribute(
        'aria-label',
        /.+/,
      );
      expect(await fourth.locator('a').count()).toBeGreaterThan(1);
      await expect(fourth.locator('a').nth(1)).toBeVisible();

      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(columns).toHaveCount(2);

      // Closing its second-level category closes the fourth level with it.
      await toggle.click();
      await expect(columns).toHaveCount(3);
      await category.click();
      await expect(columns).toHaveCount(1);
    });

    test('opens the fourth level from the keyboard, and keeps it out of Tab while closed', async ({
      page,
    }) => {
      await onlyFor(page, 'catalogue');
      const { columns, toggles } = await openThirdLevelToggle(page);
      const toggle = toggles.first();
      const panel = page.locator(OPEN_PANEL);

      await toggle.focus();
      await page.keyboard.press('Enter');
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(toggle).toBeFocused();
      const fourth = columns.nth(2);
      // As from the second level to the third: the open column comes after
      // the rest of its parent's column in the Tab order.
      const { of } = await focusInPanel(panel);
      let reached = false;
      for (let i = 0; i < of && !reached; i++) {
        await page.keyboard.press('Tab');
        reached = await fourth.evaluate((el) =>
          el.contains(document.activeElement),
        );
      }
      expect(reached, 'Tab never reached the fourth level').toBe(true);

      await toggle.focus();
      await page.keyboard.press('Enter');
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(columns).toHaveCount(2);
    });

    test('sits at the content edge below the bar, only as wide as its columns, over a dimmed page', async ({
      page,
    }) => {
      await onlyFor(page, 'catalogue');
      const { bar, box, dim } = await openCatalogue(page);
      const viewport = page.viewportSize()!;
      const barBox = (await bar.boundingBox())!;
      // Where an absolutely placed `top-full` child starts: the bar's padding
      // box, over its bottom border, as the mega menu's panel does.
      const barBottom = await bar.evaluate(
        (el) => el.getBoundingClientRect().top + el.clientTop + el.clientHeight,
      );
      const gutter = (await bar
        .locator('[data-nav-gutter="start"]')
        .boundingBox())!;
      // Measured where it lands, after the drop.
      await box.evaluate((el) =>
        Promise.all(el.getAnimations().map((a) => a.finished)),
      );
      const panelBox = (await box.boundingBox())!;
      const dimBox = (await dim.boundingBox())!;

      expect(Math.abs(panelBox.x - (gutter.x + gutter.width))).toBeLessThan(1);
      expect(Math.abs(panelBox.y - barBottom)).toBeLessThan(1);
      expect(panelBox.width).toBeLessThan(barBox.width / 2);
      await expect(box).not.toHaveCSS('box-shadow', 'none');

      expect(Math.abs(dimBox.y - barBottom)).toBeLessThan(1);
      expect(Math.abs(dimBox.y + dimBox.height - viewport.height)).toBeLessThan(
        1,
      );
      expect(dimBox.width).toBeGreaterThanOrEqual(viewport.width - 20);
    });

    test('stays open when the mouse leaves the panel and closes on a click on the dimmed page', async ({
      page,
    }) => {
      await onlyFor(page, 'catalogue');
      const { bar, box } = await openCatalogue(page);
      const viewport = page.viewportSize()!;
      const spot = { x: viewport.width - 40, y: viewport.height - 40 };

      await page.mouse.move(spot.x, spot.y, { steps: 5 });
      // Longer than the menu's close delay on leave.
      await page.waitForTimeout(1000);
      await expect(box).toBeVisible();

      await page.mouse.click(spot.x, spot.y);
      await expect(box).toBeHidden();
      await expect(
        bar.locator('[data-slot="navigation-menu-trigger"]').first(),
      ).toHaveAttribute('data-state', 'closed');
    });

    test('drops down, and not when the buyer prefers reduced motion', async ({
      page,
    }) => {
      await onlyFor(page, 'catalogue');
      const { box } = await openCatalogue(page);
      await expect(box).not.toHaveCSS('animation-name', 'none');

      await page.emulateMedia({ reducedMotion: 'reduce' });
      await expect(box).toHaveCSS('animation-name', 'none');
    });

    test.describe('in a list taller than the panel', () => {
      /** The panel's height inside its border and padding. */
      function contentHeight(box: Locator) {
        return box.evaluate((el) => {
          const style = getComputedStyle(el);
          return (
            el.clientHeight -
            parseFloat(style.paddingTop) -
            parseFloat(style.paddingBottom)
          );
        });
      }

      /**
       * Whether a column's rows span more than `than`: measured on the rows,
       * not the column, which stretches to the row and carries an inset.
       */
      const taller = (el: Locator, than: number) =>
        el.evaluate((node, h) => {
          const rows = Array.from(node.children, (row) =>
            row.getBoundingClientRect(),
          );
          if (rows.length === 0) return false;
          const top = Math.min(...rows.map((r) => r.top));
          const bottom = Math.max(...rows.map((r) => r.bottom));
          return bottom - top > h + 1;
        }, than);

      /** Opens the first top item whose list of categories outgrows its panel. */
      async function openScrollingCatalogue(page: Page) {
        const { bar, triggers } = await loadBar(page);
        const box = page.locator('[data-testid="menu-catalogue-panel"]');
        const count = await triggers.count();
        for (let i = 0; i < count; i++) {
          await triggers.nth(i).hover();
          await expect(triggers.nth(i)).toHaveAttribute('data-state', 'open');
          const columns = bar
            .locator(OPEN_PANEL)
            .locator('[data-testid="menu-catalogue"] [data-menu-column]');
          if (await taller(columns.first(), await contentHeight(box))) {
            // Measured where it lands, after the drop.
            await box.evaluate((el) =>
              Promise.all(el.getAnimations().map((a) => a.finished)),
            );
            return {
              box,
              columns,
              categories: columns.first().locator('button[aria-expanded]'),
            };
          }
        }
        outOfScope(
          true,
          'tenant-config',
          'no catalogue list is taller than its panel',
        );
        throw new Error('unreachable');
      }

      /** Where `el` sits against the panel: its top and bottom, from the panel's top. */
      async function against(box: Locator, el: Locator) {
        const panel = (await box.boundingBox())!;
        const own = (await el.boundingBox())!;
        return {
          top: own.y - panel.y,
          bottom: own.y + own.height - panel.y,
          height: panel.height,
        };
      }

      async function expectInPanel(box: Locator, el: Locator, what: string) {
        const at = await against(box, el);
        expect(at.top, `${what} above the panel`).toBeGreaterThanOrEqual(-1);
        expect(at.bottom, `${what} below the panel`).toBeLessThanOrEqual(
          at.height + 1,
        );
      }

      /** A column's heading link, in view at the top of the panel. */
      async function expectHeadingAtTop(box: Locator, column: Locator) {
        const heading = column.locator('a').first();
        await expectInPanel(box, heading, 'the column heading');
        // Within the panel's border, padding and the column's own inset.
        expect((await against(box, heading)).top).toBeLessThanOrEqual(32);
      }

      for (const height of [720, 560]) {
        test(`shows the column of a category low in the list, ${height}px high`, async ({
          page,
        }) => {
          await page.setViewportSize({
            width: page.viewportSize()!.width,
            height,
          });
          await onlyFor(page, 'catalogue');
          const { box, columns, categories } =
            await openScrollingCatalogue(page);
          const count = await categories.count();
          outOfScope(
            count === 0,
            'tenant-config',
            'no category in the long list has children',
          );
          let third = false;
          for (let i = count - 1; i >= 0; i--) {
            const category = categories.nth(i);
            await category.click();
            await expect(columns).toHaveCount(2);
            await expectInPanel(box, category, 'the opened category');
            await expectHeadingAtTop(box, columns.nth(1));

            const toggle = columns.nth(1).locator('button[aria-expanded]');
            if (!third && (await toggle.count()) > 0) {
              third = true;
              await toggle.first().click();
              await expect(columns).toHaveCount(3);
              await expectHeadingAtTop(box, columns.nth(2));
              await toggle.first().click();
            }
          }
        });
      }

      /** The first category, from the bottom, whose column outgrows the panel. */
      async function openLongColumn(page: Page) {
        const opened = await openScrollingCatalogue(page);
        const { box, columns, categories } = opened;
        const visible = await contentHeight(box);
        // Every category whose column outgrows the panel, from the bottom.
        const long: number[] = [];
        for (let i = (await categories.count()) - 1; i >= 0; i--) {
          await categories.nth(i).click();
          await expect(columns).toHaveCount(2);
          if (await taller(columns.nth(1), visible)) long.push(i);
        }
        outOfScope(
          long.length === 0,
          'tenant-config',
          'no column in the long list is taller than the panel',
        );
        const index = long[0]!;
        const category = categories.nth(index);
        if ((await category.getAttribute('aria-expanded')) !== 'true') {
          await category.click();
        }
        await expect(category).toHaveAttribute('aria-expanded', 'true');
        return { ...opened, index, long };
      }

      test('a column taller than the panel scrolls to its last link, and the divider runs its height', async ({
        page,
      }) => {
        await onlyFor(page, 'catalogue');
        const { box, columns, categories, index } = await openLongColumn(page);
        const last = columns.nth(1).locator('a').last();
        // It opens at its top, so the last link starts out of view.
        await expectHeadingAtTop(box, columns.nth(1));
        expect((await against(box, last)).bottom).toBeGreaterThan(
          (await against(box, last)).height,
        );
        await last.scrollIntoViewIfNeeded();
        await expectInPanel(box, last, 'the last link');
        await expectInPanel(box, categories.nth(index), 'the opened category');

        const column = await columns.nth(1).boundingBox();
        expect(column!.height).toBeGreaterThanOrEqual(
          (await contentHeight(box)) - 1,
        );
        await expect(columns.nth(1)).not.toHaveCSS('border-left-width', '0px');
      });

      test('opening another category keeps the list where it is, and the new column starts at its top', async ({
        page,
      }) => {
        await onlyFor(page, 'catalogue');
        const { box, columns, categories, index, long } =
          await openLongColumn(page);
        outOfScope(
          (await categories.count()) < 2,
          'tenant-config',
          'the long list has one category with children',
        );
        // From one long column to another is where a reused column would
        // keep the scroll position; a short one resets it by itself.
        if (long.length < 2) {
          noteOutOfScope(
            'tenant-config',
            'one column taller than the panel: the switch goes to a short one',
          );
        }
        await columns.nth(1).locator('a').last().scrollIntoViewIfNeeded();
        const other = categories.nth(
          long[1] ?? (index > 0 ? index - 1 : index + 1),
        );
        await other.scrollIntoViewIfNeeded();
        const before = (await against(box, other)).top;

        await other.click();
        await expect(other).toHaveAttribute('aria-expanded', 'true');
        expect(Math.abs((await against(box, other)).top - before)).toBeLessThan(
          1,
        );
        await expectHeadingAtTop(box, columns.nth(1));
      });

      test('keeps the focus ring of the first and last category inside what clips it', async ({
        page,
      }) => {
        await onlyFor(page, 'catalogue');
        const { columns } = await openScrollingCatalogue(page);
        const rows = columns.first().locator(':scope > a, :scope > button');
        for (const row of [rows.first(), rows.last()]) {
          await row.focus();
          const outside = await row.evaluate((el) => {
            const ring = 3;
            let clip = el.parentElement;
            while (clip && getComputedStyle(clip).overflowY === 'visible') {
              clip = clip.parentElement;
            }
            const r = el.getBoundingClientRect();
            const c = clip!.getBoundingClientRect();
            const left = c.left + clip!.clientLeft;
            const top = c.top + clip!.clientTop;
            return {
              left: left - (r.left - ring),
              top: top - (r.top - ring),
              bottom: r.bottom + ring - (top + clip!.clientHeight),
            };
          });
          expect(outside.left, 'ring cut on the left').toBeLessThanOrEqual(0.5);
          expect(outside.top, 'ring cut at the top').toBeLessThanOrEqual(0.5);
          expect(outside.bottom, 'ring cut at the bottom').toBeLessThanOrEqual(
            0.5,
          );
        }
      });
    });
  });

  test('an open menu keeps the page within the viewport when scrollbars take room', async ({
    browserName,
    playwright,
  }, testInfo) => {
    outOfScope(
      browserName !== 'chromium',
      'browser-engine',
      'only Chromium can be given classic scrollbars, by dropping the --hide-scrollbars Playwright starts it with; WebKit on macOS draws overlay scrollbars, which take no room, and ::-webkit-scrollbar styles do not change its root scrollbar',
    );
    // Its own browser, so the classic scrollbars reach no other test.
    const use = testInfo.project.use;
    const browser = await playwright.chromium.launch({
      ...use.launchOptions,
      ignoreDefaultArgs: ['--hide-scrollbars'],
    });
    try {
      const context = await browser.newContext({
        baseURL: use.baseURL,
        storageState: use.storageState,
        ignoreHTTPSErrors: use.ignoreHTTPSErrors,
        extraHTTPHeaders: use.extraHTTPHeaders,
      });
      await context.route(
        (url) => isVideoPlayerUrl(url.href),
        (route) => route.abort('blockedbyclient'),
      );
      const page = await context.newPage();
      for (const width of [1024, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        const { panel } = await openMenu(page);
        await panel.evaluate((el) =>
          Promise.all(
            el.getAnimations({ subtree: true }).map((a) => a.finished),
          ),
        );
        const sizes = await panel.evaluate((el) => ({
          viewport: window.innerWidth,
          page: document.documentElement.clientWidth,
          scroll: document.documentElement.scrollWidth,
          dropdown: el.getBoundingClientRect().width,
        }));

        expect(sizes.page, 'a classic scrollbar takes room').toBeLessThan(
          sizes.viewport,
        );
        expect(sizes.scroll, `scrollWidth at ${width}px`).toBe(sizes.page);
        expect(sizes.dropdown, `dropdown width at ${width}px`).toBe(sizes.page);
      }
    } finally {
      await browser.close();
    }
  });
});
