/**
 * ------------------------------------------------------------------
 *  Title    |  A zip writer for tests
 *  Ref      |  IN1 · git/zip.ts, git/portable.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Build the small zips the git fetch tests serve, so the
 *           |  reader is tested on bytes it did not write itself.
 *  How      |  Stored or deflated entries, a central directory, an end
 *           |  record. Options let a test make a bad one: a hostile
 *           |  name, a link, a wrong CRC.
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import { crc32, deflateRawSync } from 'node:zlib';

export interface TestEntry {
  name: string;
  data?: string | Buffer;
  /** Store without compressing. */
  stored?: boolean;
  /** Mark as a Unix symbolic link. */
  link?: boolean;
  /** Write a CRC that is not the data's. */
  badCrc?: boolean;
}

export function makeZip(entries: TestEntry[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const raw = Buffer.from(e.data ?? '');
    const isDir = e.name.endsWith('/');
    const method = e.stored || isDir ? 0 : 8;
    const packed = method === 0 ? raw : deflateRawSync(raw);
    const crc = e.badCrc ? (crc32(raw) ^ 0xdeadbeef) >>> 0 : crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    parts.push(local, name, packed);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(((e.link ? 3 : 0) << 8) | 20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(method, 10);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(packed.length, 20);
    c.writeUInt32LE(raw.length, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(e.link ? (0o120777 << 16) >>> 0 : 0, 38);
    c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += 30 + name.length + packed.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, dir, end]);
}

export const sha256Hex = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex');

/** What a promise was rejected with, as the error Core raises (an AncileError), or a failure when it did not reject. */
export async function rejection(p: Promise<unknown>): Promise<{ code: string; title: string; hint: string }> {
  try {
    await p;
  } catch (e) {
    return e as { code: string; title: string; hint: string };
  }
  throw new Error('It was expected to be rejected, and it was not.');
}

/** The files a portable git must have, as a small zip. */
export function fakeGitZip(arch: 'ucrt64' | 'clangarm64' = 'ucrt64'): Buffer {
  return makeZip([
    { name: 'cmd/' },
    { name: 'cmd/git.exe', data: 'not a real program' },
    { name: `${arch}/bin/git.exe`, data: 'not a real program either' },
    { name: 'LICENSE.txt', data: 'GNU GENERAL PUBLIC LICENSE Version 2' },
    { name: 'etc/gitconfig', data: '[core]\n\tautocrlf = true\n' },
  ]);
}
