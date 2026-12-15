import { expect, type Page } from './fixtures';

/** What more than one spec adds to a quotation request draft with. */

/**
 * Opens the product's add-to-quote menu and waits for its drafts. While they
 * load the menu shows one line; once they land the list grows and every item
 * below it moves, so a pick made before then can land on a draft.
 */
export async function openQuoteMenu(page: Page) {
  await page.getByTestId('add-to-quote-button').click();
  const settled = page
    .getByTestId('add-to-quote-draft')
    .or(page.getByTestId('add-to-quote-empty'))
    .or(page.getByTestId('add-to-quote-load-failed'));
  await expect(settled.first()).toBeVisible({ timeout: 20_000 });
}
