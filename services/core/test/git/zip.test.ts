import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { extractZip, readZipEntries, safeZipName, ZipRefused } from '../../src/git/zip';
import { makeZip } from './zipfile';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ancile-zip-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

const write = async (entries: Parameters<typeof makeZip>[0]) => {
  const file = join(dir, 'in.zip');
  await writeFile(file, makeZip(entries));
  return file;
};

describe('the zip reader the portable git is unpacked with (IN1)', () => {
  it('unpacks stored and deflated files and folders, byte for byte', async () => {
    const big = 'line of text\n'.repeat(5_000);
    const file = await write([
      { name: 'cmd/' },
      { name: 'cmd/git.exe', data: 'exe bytes' },
      { name: 'etc/notes.txt', data: big },
      { name: 'raw.bin', data: Buffer.from([0, 1, 2, 255]), stored: true },
    ]);
    const out = join(dir, 'out');
    const written = await extractZip(file, out, { maxBytes: 10_000_000 });
    expect(written.length).toBe(3);
    expect(await readFile(join(out, 'cmd', 'git.exe'), 'utf8')).toBe('exe bytes');
    expect(await readFile(join(out, 'etc', 'notes.txt'), 'utf8')).toBe(big);
    expect([...(await readFile(join(out, 'raw.bin')))]).toEqual([0, 1, 2, 255]);
  });

  it('lists entries without writing anything', async () => {
    const file = await write([{ name: 'a/b.txt', data: 'x' }]);
    const entries = await readZipEntries(file);
    expect(entries).toMatchObject([{ name: 'a/b.txt', size: 1, isDir: false }]);
  });

  it.each([
    ['a path that climbs out', '../evil.txt'],
    ['a path that climbs out from inside', 'a/../../evil.txt'],
    ['an absolute path', '/etc/evil.txt'],
    ['a drive path', 'C:/evil.txt'],
    ['a backslash path', 'a\\..\\evil.txt'],
  ])('refuses %s before writing anything', async (_why, name) => {
    const file = await write([
      { name: 'ok.txt', data: 'fine' },
      { name, data: 'bad' },
    ]);
    const out = join(dir, 'out');
    await expect(extractZip(file, out, { maxBytes: 10_000_000 })).rejects.toBeInstanceOf(ZipRefused);
    await expect(stat(join(out, 'ok.txt'))).rejects.toThrow();
    await expect(stat(join(dir, 'evil.txt'))).rejects.toThrow();
  });

  it('refuses a link', async () => {
    const file = await write([{ name: 'cmd/git', data: '/etc/passwd', link: true }]);
    await expect(extractZip(file, join(dir, 'out'), { maxBytes: 1_000 })).rejects.toThrow(/link/);
  });

  it('refuses a zip that would unpack larger than the pinned size, before writing', async () => {
    const file = await write([{ name: 'big.txt', data: 'x'.repeat(5_000) }]);
    const out = join(dir, 'out');
    await expect(extractZip(file, out, { maxBytes: 1_000 })).rejects.toThrow(/larger than the pinned size/);
    await expect(stat(join(out, 'big.txt'))).rejects.toThrow();
  });

  it('refuses a file whose checksum is wrong', async () => {
    const file = await write([{ name: 'a.txt', data: 'hello', badCrc: true }]);
    await expect(extractZip(file, join(dir, 'out'), { maxBytes: 1_000 })).rejects.toThrow(/checksum/);
  });

  it('refuses something that is not a zip, and a zip cut short', async () => {
    const junk = join(dir, 'junk.zip');
    await writeFile(junk, 'this is not a zip file at all, just words');
    await expect(readZipEntries(junk)).rejects.toThrow(/not a zip/);
    const whole = makeZip([{ name: 'a.txt', data: 'hello world' }]);
    const cut = join(dir, 'cut.zip');
    await writeFile(cut, whole.subarray(0, whole.length - 30));
    await expect(readZipEntries(cut)).rejects.toBeInstanceOf(ZipRefused);
  });

  it('names are checked on their own too', () => {
    expect(safeZipName('cmd/git.exe')).toBe('cmd/git.exe');
    expect(() => safeZipName('a/../b')).toThrow(ZipRefused);
    expect(() => safeZipName('a\0b')).toThrow(ZipRefused);
  });
});
