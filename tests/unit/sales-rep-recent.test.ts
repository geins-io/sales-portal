import { describe, it, expect } from 'vitest';
import {
  RECENT_LIMIT,
  recentKey,
  withRecent,
} from '../../app/utils/sales-rep-recent';

describe('withRecent', () => {
  it('puts the newest company first', () => {
    expect(withRecent(['2', '3'], '4')).toEqual(['4', '2', '3']);
  });

  it('moves a company used again to the top, once', () => {
    expect(withRecent(['2', '3', '4'], '4')).toEqual(['4', '2', '3']);
    expect(withRecent(['2', '4'], '4')).toEqual(['4', '2']);
  });

  it(`keeps at most ${RECENT_LIMIT}`, () => {
    expect(RECENT_LIMIT).toBe(3);
    expect(withRecent(['2', '3', '4'], '5')).toEqual(['5', '2', '3']);
  });

  it('starts from nothing', () => {
    expect(withRecent([], '2')).toEqual(['2']);
  });

  it('leaves the stored list untouched', () => {
    const stored = ['2', '3'];

    withRecent(stored, '4');

    expect(stored).toEqual(['2', '3']);
  });
});

describe('recentKey', () => {
  it('is one key per rep', () => {
    expect(recentKey('2')).toBe('sales-rep-recent:2');
    expect(recentKey('3')).not.toBe(recentKey('2'));
  });
});
