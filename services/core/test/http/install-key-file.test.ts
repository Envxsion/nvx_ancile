/**
 * The install key file (docs/api.md, Calling the API): made once, 32 random bytes, owner-only, the same on the next
 * start, and one key when several starts race to make it. Split from local-auth.test.ts, which keeps who may call.
 */
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ensureLocalKey, LocalAuth } from '../../src/http/localAuth';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
describe('the install key file', () => {
  const tmp = () => {
    const d = mkdtempSync(join(tmpdir(), 'ancile-key-'));
    dirs.push(d);
    return d;
  };

  it('is made once, is 32 random bytes, and is the same on the next start', async () => {
    const dir = tmp();
    const first = await ensureLocalKey(dir);
    expect(first.created).toBe(true);
    expect(first.key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(first.key, 'base64url')).toHaveLength(32);
    const again = await ensureLocalKey(dir);
    expect(again).toMatchObject({ key: first.key, created: false });
    // No half-written file is left beside it.
    expect(readdirSync(dir)).toEqual(['local-api.key']);
  });

  // Skipped on Windows: it has no POSIX mode bits to read back (a file there is guarded by its
  // folder's ACL), so there is nothing to assert. macOS and Linux run both of these.
  it.skipIf(process.platform === 'win32')('is readable by its owner only', async () => {
    const dir = tmp();
    const { path } = await ensureLocalKey(dir);
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  it.skipIf(process.platform === 'win32')('is made owner-only again if its mode was loosened', async () => {
    const dir = tmp();
    const { path } = await ensureLocalKey(dir);
    const { chmodSync } = await import('node:fs');
    chmodSync(path, 0o644);
    await ensureLocalKey(dir);
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  it('replaces a file that is not a key', async () => {
    const dir = tmp();
    writeFileSync(join(dir, 'local-api.key'), 'not a key');
    const made = await ensureLocalKey(dir);
    expect(made).toMatchObject({ created: true });
    expect(made.key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await ensureLocalKey(dir)).toMatchObject({ key: made.key, created: false });
    expect(readdirSync(dir)).toEqual(['local-api.key']);
  });

  it('is one key when several starts race to make it', async () => {
    const dir = tmp();
    const all = await Promise.all(Array.from({ length: 5 }, () => ensureLocalKey(dir)));
    expect(new Set(all.map((b) => b.key)).size).toBe(1);
    expect(all.filter((b) => b.created)).toHaveLength(1);
    expect(existsSync(join(dir, 'local-api.key'))).toBe(true);
    expect(readdirSync(dir)).toEqual(['local-api.key']);
  });

  it('is refused by LocalAuth when it is the wrong shape', () => {
    expect(() => new LocalAuth({ key: 'short', port: 7700 })).toThrow();
  });
});
