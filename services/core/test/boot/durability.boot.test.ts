import postgres from 'postgres';
import { afterAll, describe, expect } from 'vitest';
import { checkDurability } from '../../src/db/durability';
import { atRealBoot, bootCheck } from './check';

const url = process.env.DATABASE_URL;

// DR1: a power cut must not lose a write Core was told had succeeded. At real boot the database is mandatory.
describe.skipIf(!url && !atRealBoot)('database durability', () => {
  const sql = postgres(url ?? 'postgres://missing', { max: 1, connect_timeout: 3, onnotice: () => {} });
  afterAll(() => sql.end({ timeout: 2 }));

  bootCheck(
    'Postgres writes are durable (synchronous_commit, fsync and full_page_writes are on)',
    'Run pnpm stop, which also stops the Postgres that NVX Ancile started (pnpm start leaves a running one as it is), then pnpm start: it starts Postgres with these on. On your own server set synchronous_commit = on, fsync = on and full_page_writes = on in postgresql.conf and reload it.',
    async () => {
      const d = await checkDurability(sql);
      expect(d.settings.filter((s) => !s.ok)).toEqual([]);
    },
  );
});
