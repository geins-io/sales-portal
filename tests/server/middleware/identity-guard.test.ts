import { describe, it, expect, vi } from 'vitest';
import type { H3Event } from 'h3';

type AnyFn = (...args: unknown[]) => unknown;
vi.stubGlobal('defineEventHandler', (fn: AnyFn) => fn);
vi.stubGlobal('getCookie', () => undefined);

const middleware = (
  await import('../../../server/middleware/02.identity-guard')
).default as AnyFn;

describe('02.identity-guard', () => {
  it('runs the guard on every request', () => {
    const event = {
      path: '/api/cart/items',
      method: 'POST',
      context: { session: { status: 'anonymous' } },
      node: {
        req: {
          headers: {
            'x-portal-identity': 'a'.repeat(16) + '.' + 'b'.repeat(16),
          },
        },
      },
    } as unknown as H3Event;

    expect(() => middleware(event)).toThrow(
      expect.objectContaining({ statusCode: 409 }),
    );
  });
});
