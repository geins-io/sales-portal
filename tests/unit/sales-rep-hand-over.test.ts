import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockNavigateTo = vi.fn();
vi.mock('#app/composables/router', () => ({
  navigateTo: (...args: unknown[]) => mockNavigateTo(...args),
}));
const mockFetch = vi.fn();
vi.stubGlobal('$fetch', mockFetch);
vi.stubGlobal('window', {
  location: { pathname: '/se/sv/sales-rep/choose-customer' },
});

const { handOverTarget, handOverToCustomer, handOverToOwnCompany } =
  await import('../../app/utils/sales-rep-hand-over');

const COMPANY = {
  id: '3',
  name: 'Example Industri AB',
  customerNumber: '777777',
  district: { id: '1', name: 'Test district' },
  access: 'BOTH' as const,
};

describe('handOverTarget', () => {
  it("goes to the customer portal in the page's own market and language", () => {
    expect(
      handOverTarget('/se/sv/sales-rep/choose-customer', undefined, null),
    ).toBe('/se/sv/portal');
  });

  it('goes to the link target when there is one', () => {
    expect(
      handOverTarget(
        '/se/sv/sales-rep/open',
        '/se/sv/portal/quotations?id=7',
        null,
      ),
    ).toBe('/se/sv/portal/quotations?id=7');
  });

  it("moves to the company's market", () => {
    expect(
      handOverTarget('/se/sv/sales-rep/choose-customer', undefined, 'fi'),
    ).toBe('/fi/sv/portal');
    expect(handOverTarget('/se/en/x', '/se/en/portal', 'fi')).toBe(
      '/fi/en/portal',
    );
  });

  it('goes to the portal from a page without a prefix, and leaves its market alone', () => {
    expect(handOverTarget('/sales-rep/choose-customer', undefined, 'fi')).toBe(
      '/portal',
    );
    expect(handOverTarget('/sales-rep/open', '/portal', 'fi')).toBe('/portal');
  });
});

describe('handOverToCustomer', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    mockNavigateTo.mockReset();
  });

  it('starts the session for the company and opens its portal, in a full load', async () => {
    mockFetch.mockResolvedValue({
      company: {
        id: '3',
        name: 'Example Industri AB',
        customerNumber: '777777',
      },
      market: null,
    });

    expect(await handOverToCustomer(COMPANY)).toBe('handed-over');
    expect(mockFetch).toHaveBeenCalledWith('/api/sales-rep/session', {
      method: 'POST',
      body: { companyId: '3' },
    });
    expect(mockNavigateTo).toHaveBeenCalledWith('/se/sv/portal', {
      external: true,
    });
  });

  it('opens the link target in the market the session answered', async () => {
    mockFetch.mockResolvedValue({ company: {}, market: 'fi' });

    await handOverToCustomer(COMPANY, '/se/sv/portal/quotations');

    expect(mockNavigateTo).toHaveBeenCalledWith('/fi/sv/portal/quotations', {
      external: true,
    });
  });

  it("answers not-yours for a company that is no longer the rep's, and stays", async () => {
    mockFetch.mockRejectedValue(
      Object.assign(new Error('404'), { statusCode: 404 }),
    );

    expect(await handOverToCustomer(COMPANY)).toBe('not-yours');
    expect(mockNavigateTo).not.toHaveBeenCalled();
  });

  it('answers failed for any other refusal, and stays', async () => {
    mockFetch.mockRejectedValue(
      Object.assign(new Error('502'), { statusCode: 502 }),
    );

    expect(await handOverToCustomer(COMPANY)).toBe('failed');
    expect(mockNavigateTo).not.toHaveBeenCalled();
  });

  it('answers failed when the network is down', async () => {
    mockFetch.mockRejectedValue(new TypeError('fetch failed'));

    expect(await handOverToCustomer(COMPANY)).toBe('failed');
  });
});

describe('handOverToOwnCompany', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    mockNavigateTo.mockReset();
  });

  it('goes to work at the own company and opens its portal, in a full load', async () => {
    mockFetch.mockResolvedValue({ market: null });

    expect(await handOverToOwnCompany()).toBe('handed-over');
    expect(mockFetch).toHaveBeenCalledWith('/api/sales-rep/own-company', {
      method: 'POST',
    });
    expect(mockNavigateTo).toHaveBeenCalledWith('/se/sv/portal', {
      external: true,
    });
  });

  it("opens the portal in the own company's market", async () => {
    mockFetch.mockResolvedValue({ market: 'fi' });

    await handOverToOwnCompany();

    expect(mockNavigateTo).toHaveBeenCalledWith('/fi/sv/portal', {
      external: true,
    });
  });

  it('answers failed when the server refuses, and stays', async () => {
    mockFetch.mockRejectedValue(
      Object.assign(new Error('403'), { statusCode: 403 }),
    );

    expect(await handOverToOwnCompany()).toBe('failed');
    expect(mockNavigateTo).not.toHaveBeenCalled();
  });
});
