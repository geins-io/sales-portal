import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { describe, it, expect, vi } from 'vitest';
import * as h3 from 'h3';

vi.stubGlobal('setCookie', h3.setCookie);
vi.stubGlobal('getCookie', h3.getCookie);

const { getMarketIdCookie, setMarketIdCookie } =
  await import('../../../server/utils/cookies');

function eventFor(cookie = ''): h3.H3Event {
  const req = new IncomingMessage(new Socket());
  req.url = '/';
  req.headers.cookie = cookie;
  return h3.createEvent(req, new ServerResponse(req));
}

describe('market-id cookie', () => {
  it('is readable by the browser, site-wide, for a year', () => {
    const event = eventFor();

    setMarketIdCookie(event, 'DK|DKK');

    const header = String(event.node.res.getHeader('set-cookie'));
    expect(header).toContain('market-id=DK%7CDKK');
    expect(header).toContain('Max-Age=31536000');
    expect(header).toContain('Path=/');
    expect(header).toContain('SameSite=Lax');
    expect(header).not.toContain('HttpOnly');
  });

  it('reads the market id the request sent', () => {
    expect(getMarketIdCookie(eventFor('market-id=DK%7CDKK'))).toBe('DK|DKK');
  });
});
