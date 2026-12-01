import { describe, it, expect } from 'vitest';
import { handOverToCustomer } from '../../app/utils/sales-rep-hand-over';

const COMPANY = {
  id: '3',
  name: 'Example Industri AB',
  customerNumber: '777777',
  district: { id: '1', name: 'Test district' },
  access: 'BOTH' as const,
};

describe('handOverToCustomer', () => {
  it('hands over nothing yet, so the caller shows the placeholder', async () => {
    expect(await handOverToCustomer(COMPANY)).toBe(false);
    expect(await handOverToCustomer(COMPANY, '/se/sv/portal')).toBe(false);
  });
});
