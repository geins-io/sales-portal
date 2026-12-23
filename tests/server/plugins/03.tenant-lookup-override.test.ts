import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { warn } = vi.hoisted(() => ({ warn: vi.fn() }));

vi.mock('../../../server/utils/logger', () => ({ logger: { warn } }));

// Nitro runs every plugin once at startup; running it on definition is the same.
vi.stubGlobal('defineNitroPlugin', (fn: () => void) => fn());

async function startWith(value: string | undefined) {
  vi.stubEnv('TENANT_LOOKUP_HOSTNAME', value);
  vi.resetModules();
  await import('../../../server/plugins/03.tenant-lookup-override');
}

describe('tenant lookup override warning at startup', () => {
  beforeEach(() => {
    warn.mockClear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('should warn once, naming the hostname, when the override is set', async () => {
    await startWith(' store.example.com ');

    expect(warn).toHaveBeenCalledExactlyOnceWith(
      'TENANT_LOOKUP_HOSTNAME is set: every hostname serves the store at "store.example.com"',
    );
  });

  it.each([
    ['unset', undefined],
    ['empty', ''],
    ['blank', '  '],
  ])('should log nothing when the override is %s', async (_label, value) => {
    await startWith(value);

    expect(warn).not.toHaveBeenCalled();
  });
});
