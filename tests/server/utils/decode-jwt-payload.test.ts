import { describe, it, expect } from 'vitest';
import { decodeJwtPayload } from '../../../server/utils/auth';

const NAME_CLAIM = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name';

/** A JWT as Geins issues it: base64url without padding. */
function tokenWith(payload: Record<string, unknown>): string {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'HS256' })}.${part(payload)}.sig`;
}

describe('decodeJwtPayload', () => {
  it('reads a name with å, ä and ö as written', () => {
    const payload = decodeJwtPayload(
      tokenWith({ [NAME_CLAIM]: 'åsa.ärlig@företag.se' }),
    );

    expect(payload?.[NAME_CLAIM]).toBe('åsa.ärlig@företag.se');
  });

  it('reads a payload written in standard base64 with padding', () => {
    // '?>' and '~~' give a + and a / in standard base64 and need padding.
    const json = JSON.stringify({ a: '?>', b: '~~~' });
    const body = Buffer.from(json).toString('base64');
    expect(body).toMatch(/[+/]/);
    expect(body).toMatch(/=$/);

    expect(decodeJwtPayload(`h.${body}.sig`)).toEqual({ a: '?>', b: '~~~' });
  });

  it.each([
    ['has no payload part', 'not-a-jwt'],
    ['has an empty payload part', 'h..sig'],
    ['has a payload that is not JSON', 'h.bm90IGpzb24.sig'],
  ])('answers null, never throws, for a token that %s', (_case, token) => {
    expect(decodeJwtPayload(token)).toBeNull();
  });
});
