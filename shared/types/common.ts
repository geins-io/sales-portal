/**
 * Common Types
 *
 * Shared type definitions used throughout the application.
 */

/**
 * Environment type
 */
export type Environment = 'development' | 'production' | 'staging';

/**
 * Breadcrumb item
 */
export interface BreadcrumbItem {
  /** Display label */
  label: string;
  /** Navigation path */
  href?: string;
  /** Lucide icon name */
  icon?: string;
  /** Whether this is the current page */
  current?: boolean;
}

/**
 * One channel market as `/api/markets` answers it. `id` is unique
 * (`DK|DKK`); `alias` is the URL segment and can be shared (`dk`).
 */
export interface StoreMarket {
  id: string;
  alias: string;
  country: string | null;
  currency: string | null;
}
