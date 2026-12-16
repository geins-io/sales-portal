import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const FRAGMENTS = join(__dirname, '../../../server/services/graphql/fragments');

/** A fragment's text, comments and spacing removed. */
function fragment(name: string): string {
  return readFileSync(join(FRAGMENTS, name), 'utf8')
    .replace(/#.*$/gm, '')
    .replace(/\s+/g, ' ');
}

describe('the quotation documents ask for our reference', () => {
  it('the list row reads its name', () => {
    expect(fragment('quotation-list-row.graphql')).toContain(
      'ourReference { firstName lastName }',
    );
  });

  it('the quotation reads its name and phone', () => {
    expect(fragment('quotation-core.graphql')).toContain(
      'ourReference { firstName lastName phone }',
    );
  });
});
