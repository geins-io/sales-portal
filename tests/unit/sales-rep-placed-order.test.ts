import { describe, it, expect } from 'vitest';
import type { CompanyBuyer } from '#shared/types/company';
import { buyerName, placedOrder } from '../../app/utils/sales-rep-placed-order';

function buyer(
  id: string,
  firstName: string | null = null,
  lastName: string | null = null,
): CompanyBuyer {
  return {
    id,
    internalId: null,
    firstName,
    lastName,
    phone: null,
    companyId: null,
    active: true,
    restrictToDedicatedPriceLists: false,
  };
}

describe('buyerName', () => {
  it('joins first and last name', () => {
    expect(buyerName(buyer('anna@acme.example', 'Anna', 'Berg'))).toBe(
      'Anna Berg',
    );
  });

  it('uses the one name there is', () => {
    expect(buyerName(buyer('anna@acme.example', 'Anna'))).toBe('Anna');
    expect(buyerName(buyer('anna@acme.example', null, 'Berg'))).toBe('Berg');
  });

  it('falls back to the id with no name', () => {
    expect(buyerName(buyer('anna@acme.example', '', ''))).toBe(
      'anna@acme.example',
    );
  });
});

describe('placedOrder', () => {
  const BUYERS = [
    buyer('anna@acme.example', 'Anna', 'Berg'),
    buyer('bo@acme.example', 'Bo', 'Ek'),
  ];

  it('names the customer and no contact when none was chosen', () => {
    expect(placedOrder('Acme AB', BUYERS, '')).toEqual({
      customer: 'Acme AB',
      contact: null,
    });
  });

  it("names the chosen contact by the buyer's name", () => {
    expect(placedOrder('Acme AB', BUYERS, 'bo@acme.example')).toEqual({
      customer: 'Acme AB',
      contact: 'Bo Ek',
    });
  });

  it('keeps the id of a contact missing from the buyers', () => {
    expect(placedOrder('Acme AB', [], 'bo@acme.example')).toEqual({
      customer: 'Acme AB',
      contact: 'bo@acme.example',
    });
  });
});
