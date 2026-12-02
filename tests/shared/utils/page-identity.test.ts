import { describe, it, expect } from 'vitest';
import {
  ANONYMOUS_PAGE_IDENTITY,
  PAGE_IDENTITY_HEADER,
  isIdentityNow,
} from '../../../shared/utils/page-identity';

describe('page identity, shared', () => {
  it('names the header and the anonymous identity', () => {
    expect(PAGE_IDENTITY_HEADER).toBe('x-portal-identity');
    expect(ANONYMOUS_PAGE_IDENTITY).toBe('anon');
  });

  describe('isIdentityNow', () => {
    it.each([
      { kind: 'signed-out' },
      { kind: 'rep', name: 'rep@example.com' },
      { kind: 'rep', name: '' },
      { kind: 'customer', companyId: '3', name: 'Sonora Lab AB' },
      { kind: 'buyer', name: 'buyer@example.com' },
    ])('accepts %j', (value) => {
      expect(isIdentityNow(value)).toBe(true);
    });

    it.each([
      undefined,
      null,
      'buyer',
      {},
      { kind: 'someone' },
      { kind: 'rep' },
      { kind: 'buyer', name: 3 },
      { kind: 'customer', name: 'Sonora Lab AB' },
      { kind: 'customer', companyId: 3, name: 'Sonora Lab AB' },
      { kind: 'customer', companyId: '3' },
      Object.assign(() => undefined, { kind: 'signed-out' }),
    ])('refuses %j', (value) => {
      expect(isIdentityNow(value)).toBe(false);
    });
  });
});
