import { describe, it, expect } from 'vitest';
import type { H3Event } from 'h3';
import type { GeinsUserType } from '@geins/types';
import { listBuyerMarkets } from '../../../server/utils/buyer-market';

function makeEvent(channel?: string, tld?: string): H3Event {
  return {
    context: {
      tenant: {
        config: {
          channelSettings: { channelId: `${channel ?? ''}|${tld ?? ''}` },
        },
      },
    },
  } as unknown as H3Event;
}

function makeUser(
  channels: Array<{
    channelId: string;
    availableMarkets: Array<{ alias?: string; id?: string }>;
  }>,
): GeinsUserType {
  return { availableChannels: channels } as unknown as GeinsUserType;
}

describe('listBuyerMarkets', () => {
  it.each([
    ['a tenant', {}],
    ['a config', { tenant: {} }],
    ['channelSettings', { tenant: { config: {} } }],
  ])('returns null on an event without %s', (_, context) => {
    const user = makeUser([
      { channelId: '1|se', availableMarkets: [{ id: 'SE|SEK', alias: 'se' }] },
    ]);
    expect(
      listBuyerMarkets({ context } as unknown as H3Event, user),
    ).toBeNull();
  });

  it('returns null when user is null', () => {
    expect(listBuyerMarkets(makeEvent('1', 'se'), null)).toBeNull();
  });

  it('returns null when tenant has no channel', () => {
    const user = makeUser([
      { channelId: '1|se', availableMarkets: [{ id: 'SE|SEK', alias: 'se' }] },
    ]);
    expect(listBuyerMarkets(makeEvent(undefined, 'se'), user)).toBeNull();
  });

  it('returns null when tenant has no tld', () => {
    const user = makeUser([
      { channelId: '1|se', availableMarkets: [{ id: 'SE|SEK', alias: 'se' }] },
    ]);
    expect(listBuyerMarkets(makeEvent('1', undefined), user)).toBeNull();
  });

  it('returns null when availableChannels is empty', () => {
    const user = makeUser([]);
    expect(listBuyerMarkets(makeEvent('1', 'se'), user)).toBeNull();
  });

  it('returns null when no channel matches', () => {
    const user = makeUser([
      { channelId: '2|no', availableMarkets: [{ id: 'NO|NOK', alias: 'no' }] },
    ]);
    expect(listBuyerMarkets(makeEvent('1', 'se'), user)).toBeNull();
  });

  it('returns null when matching channel has empty availableMarkets', () => {
    const user = makeUser([{ channelId: '1|se', availableMarkets: [] }]);
    expect(listBuyerMarkets(makeEvent('1', 'se'), user)).toBeNull();
  });

  it('returns each market by id and alias, in the order Geins lists them', () => {
    const user = makeUser([
      {
        channelId: '1|se',
        availableMarkets: [
          { id: 'DK|DKK', alias: 'dk' },
          { id: 'DK|EUR', alias: 'dk' },
        ],
      },
    ]);
    expect(listBuyerMarkets(makeEvent('1', 'se'), user)).toEqual([
      { id: 'DK|DKK', alias: 'dk' },
      { id: 'DK|EUR', alias: 'dk' },
    ]);
  });

  it('lowercases the alias, as the URL carries it', () => {
    const user = makeUser([
      { channelId: '1|se', availableMarkets: [{ id: 'SE|SEK', alias: 'SE' }] },
    ]);
    expect(listBuyerMarkets(makeEvent('1', 'se'), user)).toEqual([
      { id: 'SE|SEK', alias: 'se' },
    ]);
  });

  it('drops a market without an id or an alias', () => {
    const user = makeUser([
      {
        channelId: '1|se',
        availableMarkets: [{ id: 'm1' }, { alias: 'no' }],
      },
    ]);
    expect(listBuyerMarkets(makeEvent('1', 'se'), user)).toBeNull();
  });

  it('returns null when the user has no availableChannels', () => {
    expect(
      listBuyerMarkets(makeEvent('1', 'se'), { availableChannels: null }),
    ).toBeNull();
  });

  it('skips null channel and market entries', () => {
    expect(
      listBuyerMarkets(makeEvent('1', 'se'), {
        availableChannels: [
          null,
          {
            channelId: '1|se',
            availableMarkets: [null, { id: 'SE|SEK', alias: 'se' }],
          },
        ],
      }),
    ).toEqual([{ id: 'SE|SEK', alias: 'se' }]);
  });
});
