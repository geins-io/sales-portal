import { describe, it, expect } from 'vitest';
import { maskQuery, maskUrl } from '../../server/utils/telemetry-url';

describe('maskQuery', () => {
  it('masks every value outside the readable keys', () => {
    expect(maskQuery('q=jane%40example.com&page=2&loginToken=abc')).toBe(
      'q=***&page=2&loginToken=***',
    );
  });

  it('keeps a leading ? and an empty query', () => {
    expect(maskQuery('?sort=price&resetKey=k')).toBe(
      '?sort=price&resetKey=***',
    );
    expect(maskQuery('')).toBe('');
    expect(maskQuery('?')).toBe('?');
  });

  it('masks a bare value but keeps a bare readable key', () => {
    expect(maskQuery('jane@example.com&page')).toBe('***&page');
  });

  it('matches keys by their decoded name', () => {
    expect(maskQuery('%70age=3&s%6Frt=name')).toBe('%70age=3&s%6Frt=name');
  });
});

describe('maskUrl', () => {
  it('masks the query and user info', () => {
    expect(maskUrl('https://user:pw@api.example.com/v1/x?q=a&take=10')).toBe(
      'https://***@api.example.com/v1/x?q=***&take=10',
    );
  });

  it('leaves a URL without query or user info alone', () => {
    expect(maskUrl('https://api.example.com/v1/x')).toBe(
      'https://api.example.com/v1/x',
    );
  });
});
