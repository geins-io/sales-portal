import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { H3Event } from 'h3';

const mockRequireSalesRep = vi.fn();
vi.mock('../../../../server/utils/sales-rep', () => ({
  requireSalesRep: (...args: unknown[]) => mockRequireSalesRep(...args),
}));

const mockList = vi.fn();
const mockGetOne = vi.fn();
vi.mock('../../../../server/services/sales-rep', () => ({
  listSalesRepCompanies: (...args: unknown[]) => mockList(...args),
  getSalesRepCompany: (...args: unknown[]) => mockGetOne(...args),
}));

vi.stubGlobal('defineEventHandler', (fn: (event: H3Event) => unknown) => fn);
vi.stubGlobal(
  'getValidatedQuery',
  vi.fn(
    async (event: { query: unknown }, validate: (raw: unknown) => unknown) =>
      validate(event.query),
  ),
);
vi.stubGlobal(
  'getRouterParam',
  vi.fn(
    (event: { params: Record<string, string> }, name: string) =>
      event.params?.[name],
  ),
);
vi.stubGlobal('setResponseHeader', vi.fn());
vi.stubGlobal(
  'withErrorHandling',
  vi.fn(async (fn: () => Promise<unknown>) => fn()),
);
vi.stubGlobal(
  'createAppError',
  vi.fn((code: string, message: string) =>
    Object.assign(new Error(message), { code }),
  ),
);
vi.stubGlobal('ErrorCode', { NOT_FOUND: 'NOT_FOUND' });

const list = (await import('../../../../server/api/sales-rep/companies.get'))
  .default as unknown as (event: H3Event) => Promise<unknown>;
const byIds = (
  await import('../../../../server/api/sales-rep/companies/by-ids.get')
).default as unknown as (event: H3Event) => Promise<unknown>;
const one = (
  await import('../../../../server/api/sales-rep/companies/[id].get')
).default as unknown as (event: H3Event) => Promise<unknown>;

const TOKEN = 'rep-token';

function eventWith(
  query: Record<string, string> = {},
  params: Record<string, string> = {},
): H3Event {
  return { query, params, context: {} } as unknown as H3Event;
}

function company(id: string) {
  return {
    id,
    name: `Company ${id}`,
    customerNumber: `${id}00`,
    district: null,
    access: 'DIRECT',
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireSalesRep.mockResolvedValue(TOKEN);
  mockList.mockResolvedValue({ count: 0, companies: [] });
});

describe('GET /api/sales-rep/companies', () => {
  it('asks the first page of 25 with the rep token', async () => {
    const event = eventWith();

    await list(event);

    expect(mockList).toHaveBeenCalledWith(event, TOKEN, {
      search: undefined,
      skip: 0,
      take: 25,
    });
  });

  it('turns a page into a skip that is a multiple of 25', async () => {
    await list(eventWith({ page: '2' }));

    expect(mockList.mock.calls[0]![2]).toMatchObject({ skip: 50, take: 25 });
  });

  it('trims the search and sends none for blanks', async () => {
    await list(eventWith({ search: '  8888 ' }));
    await list(eventWith({ search: '   ' }));

    expect(mockList.mock.calls[0]![2].search).toBe('8888');
    expect(mockList.mock.calls[1]![2].search).toBeUndefined();
  });

  it('answers what the service answers, never cached', async () => {
    const answer = { count: 1, companies: [company('3')] };
    mockList.mockResolvedValue(answer);
    const event = eventWith();

    expect(await list(event)).toEqual(answer);
    expect(setResponseHeader).toHaveBeenCalledWith(
      event,
      'Cache-Control',
      'private, no-cache',
    );
  });

  it('refuses a negative, broken or too long input', async () => {
    await expect(list(eventWith({ page: '-1' }))).rejects.toThrow();
    await expect(list(eventWith({ page: 'x' }))).rejects.toThrow();
    await expect(list(eventWith({ page: '1.5' }))).rejects.toThrow();
    await expect(
      list(eventWith({ search: 'a'.repeat(101) })),
    ).rejects.toThrow();
    expect(mockList).not.toHaveBeenCalled();
  });

  it('asks nothing for someone who is not a rep', async () => {
    mockRequireSalesRep.mockRejectedValue(new Error('Forbidden'));

    await expect(list(eventWith())).rejects.toThrow('Forbidden');
    expect(mockList).not.toHaveBeenCalled();
  });

  it('runs the call through the error handling', async () => {
    await list(eventWith());

    expect(withErrorHandling).toHaveBeenCalledWith(expect.any(Function), {
      operation: 'sales-rep.companies',
    });
  });
});

describe('GET /api/sales-rep/companies/by-ids', () => {
  it('answers the companies in the asked order and the ones Geins does not know', async () => {
    mockGetOne.mockImplementation(async (_e, _t, id: string) =>
      id === '9' ? null : company(id),
    );
    const event = eventWith({ ids: '4, 9 ,3' });

    expect(await byIds(event)).toEqual({
      companies: [company('4'), company('3')],
      missing: ['9'],
    });
    expect(mockGetOne).toHaveBeenCalledWith(event, TOKEN, '4');
  });

  it('refuses no ids and more than three', async () => {
    await expect(byIds(eventWith({ ids: '' }))).rejects.toThrow();
    await expect(byIds(eventWith({ ids: ' , ' }))).rejects.toThrow();
    await expect(byIds(eventWith({ ids: '1,2,3,4' }))).rejects.toThrow();
    expect(mockGetOne).not.toHaveBeenCalled();
  });

  it('fails whole when one read fails, so nothing is taken for missing', async () => {
    mockGetOne.mockRejectedValue(new Error('Geins down'));

    await expect(byIds(eventWith({ ids: '3' }))).rejects.toThrow('Geins down');
  });

  it('asks nothing for someone who is not a rep', async () => {
    mockRequireSalesRep.mockRejectedValue(new Error('Forbidden'));

    await expect(byIds(eventWith({ ids: '3' }))).rejects.toThrow('Forbidden');
    expect(mockGetOne).not.toHaveBeenCalled();
  });

  it('is never cached and runs through the error handling', async () => {
    mockGetOne.mockResolvedValue(company('3'));
    const event = eventWith({ ids: '3' });

    await byIds(event);

    expect(setResponseHeader).toHaveBeenCalledWith(
      event,
      'Cache-Control',
      'private, no-cache',
    );
    expect(withErrorHandling).toHaveBeenCalledWith(expect.any(Function), {
      operation: 'sales-rep.companies.by-ids',
    });
  });
});

describe('GET /api/sales-rep/companies/[id]', () => {
  it('answers the company the rep reaches', async () => {
    mockGetOne.mockResolvedValue(company('3'));
    const event = eventWith({}, { id: '3' });

    expect(await one(event)).toEqual({ company: company('3') });
    expect(mockGetOne).toHaveBeenCalledWith(event, TOKEN, '3');
    expect(setResponseHeader).toHaveBeenCalledWith(
      event,
      'Cache-Control',
      'private, no-cache',
    );
  });

  it("answers 404 for a company that is not the rep's", async () => {
    mockGetOne.mockResolvedValue(null);

    await expect(one(eventWith({}, { id: '999999' }))).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('refuses a missing or too long id', async () => {
    await expect(one(eventWith())).rejects.toThrow();
    await expect(one(eventWith({}, { id: 'x'.repeat(51) }))).rejects.toThrow();
    expect(mockGetOne).not.toHaveBeenCalled();
  });

  it('asks nothing for someone who is not a rep', async () => {
    mockRequireSalesRep.mockRejectedValue(new Error('Forbidden'));

    await expect(one(eventWith({}, { id: '3' }))).rejects.toThrow('Forbidden');
    expect(mockGetOne).not.toHaveBeenCalled();
  });

  it('runs the call through the error handling', async () => {
    mockGetOne.mockResolvedValue(company('3'));

    await one(eventWith({}, { id: '3' }));

    expect(withErrorHandling).toHaveBeenCalledWith(expect.any(Function), {
      operation: 'sales-rep.company',
    });
  });
});
