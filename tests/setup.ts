/**
 * Global Test Setup
 *
 * Console suppression — keeps test output clean.
 * Tests that need to assert on console calls can use mockConsole() from tests/utils.
 */

import { vi } from 'vitest';

// The auto-imported useI18n comes from @nuxtjs/i18n's runtime, whose generated
// options lazy-import locale files through a resolver this tier does not run.
// Tests mock vue-i18n for the composable itself.
vi.mock('#build/i18n-options.mjs', () => ({
  localeCodes: [],
  localeLoaders: {},
  normalizedLocales: [],
  vueI18nConfigs: [],
}));

vi.spyOn(console, 'log').mockImplementation(() => {});
vi.spyOn(console, 'warn').mockImplementation(() => {});
vi.spyOn(console, 'error').mockImplementation(() => {});
vi.spyOn(console, 'debug').mockImplementation(() => {});
