/**
 * The Cockpit's own host name, made once per install (http/cockpitHost.ts): 16 characters of a 32-letter alphabet,
 * kept in the data folder, the same on every start, one name when several starters race to make it, and the same
 * arithmetic as the launcher scripts and the desktop app (which make it too, when they are first).
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { COCKPIT_HOST_FILE, parseCockpitLabel } from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { cockpitHostPath, ensureCockpitHost, newCockpitLabel } from '../../src/http/cockpitHost';

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'ancile-host-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('the label', () => {
  it('is 80 bits as 16 characters, by the same arithmetic the launcher and the desktop app use', () => {
    // The same three vectors are asserted in scripts/test/cockpit-host.test.mjs and in the desktop's layout.rs.
    expect(newCockpitLabel(Buffer.alloc(10))).toBe('aaaaaaaaaaaaaaaa');
    expect(newCockpitLabel(Buffer.alloc(10, 0xff))).toBe('7777777777777777');
    expect(newCockpitLabel(Buffer.from([0x00, 0x44, 0x32, 0x14, 0xc7, 0x42, 0x54, 0xb6, 0x35, 0xcf]))).toBe(
      'abcdefghijklmnop',
    );
    const made = newCockpitLabel();
    expect(made).toMatch(/^[a-z2-7]{16}$/);
    expect(parseCockpitLabel(made)).toBe(made);
    expect(newCockpitLabel()).not.toBe(made);
  });
});

describe('the host name file', () => {
  it('is made once, is the same on the next start, and names <label>.ancile.localhost', async () => {
    const dir = tmp();
    const first = await ensureCockpitHost(dir);
    expect(first.created).toBe(true);
    expect(first.host).toBe(`${first.label}.ancile.localhost`);
    expect(first.path).toBe(cockpitHostPath(dir));
    expect(readFileSync(first.path, 'utf8')).toBe(`${first.label}\n`);
    expect(await ensureCockpitHost(dir)).toMatchObject({ label: first.label, created: false });
    // No half-written file is left beside it.
    expect(readdirSync(dir)).toEqual([COCKPIT_HOST_FILE]);
  });

  it('replaces a file that is not a label', async () => {
    const dir = tmp();
    writeFileSync(join(dir, COCKPIT_HOST_FILE), 'localhost');
    const made = await ensureCockpitHost(dir);
    expect(made.created).toBe(true);
    expect(made.label).toMatch(/^[a-z2-7]{16}$/);
    expect((await ensureCockpitHost(dir)).label).toBe(made.label);
    expect(readdirSync(dir)).toEqual([COCKPIT_HOST_FILE]);
  });

  it('is one name when several starts race to make it', async () => {
    const dir = tmp();
    const all = await Promise.all(Array.from({ length: 6 }, () => ensureCockpitHost(dir)));
    expect(new Set(all.map((b) => b.label)).size).toBe(1);
    expect(all.filter((b) => b.created)).toHaveLength(1);
    expect(existsSync(join(dir, COCKPIT_HOST_FILE))).toBe(true);
    expect(readdirSync(dir)).toEqual([COCKPIT_HOST_FILE]);
  });

  it('makes the data folder when there is none yet', async () => {
    const dir = join(tmp(), 'not', 'yet');
    expect((await ensureCockpitHost(dir)).created).toBe(true);
    expect(existsSync(join(dir, COCKPIT_HOST_FILE))).toBe(true);
  });
});
