import { test, expect } from './fixtures';
import { login, outOfScopeWithoutRep, repCredentials } from './helpers';
import type { TestRep } from './target';
import { apiGet } from './api-call';

/**
 * A sales rep signs in through the ordinary login form. `H` has no buyer
 * behind its login, so the rep-only token must not break sign-in; `I` is
 * also a buyer.
 */
const REPS: { rep: TestRep; title: string }[] = [
  { rep: 'H', title: 'a rep-only login signs in' },
  { rep: 'I', title: 'a rep who is also a buyer signs in' },
];

test.describe('Sales rep sign-in', () => {
  for (const { rep, title } of REPS) {
    test(title, async ({ page }) => {
      outOfScopeWithoutRep(rep);

      await login(page, repCredentials[rep]);

      const response = await apiGet(page.request, '/api/auth/me');
      expect(response.ok(), '/api/auth/me did not answer 200').toBe(true);
      expect(
        (await response.json())?.user,
        'signed in, but /api/auth/me returned no user',
      ).toBeTruthy();
    });
  }
});
