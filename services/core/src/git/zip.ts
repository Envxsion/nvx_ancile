/**
 * ------------------------------------------------------------------
 *  Title    |  A small, careful zip reader
 *  Ref      |  IN1 (memory needs git) · git/portable.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Unpack the portable git that NVX Ancile fetches when
 *           |  this computer has none. Windows has no unzip a program
 *           |  can rely on, and the package is small, so Core reads
 *           |  the zip itself.
 *  How      |  The central directory is read first and every entry is
 *           |  checked before anything is written: names that leave the
 *           |  folder, links, encrypted entries, zip64 and methods
 *           |  other than stored and deflate are refused, and so is a
 *           |  zip that would unpack to more than `maxBytes`. Each file
 *           |  is inflated with a hard output limit, its length and CRC
 *           |  checked against the directory, then written.
 *  Note     |  Only run on a file whose SHA-256 already matched the
 *           |  pin (portable.ts). The checks here are the second lock,
 *           |  not the first.
 * ------------------------------------------------------------------
 */

import { mkdir, open, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { crc32, inflateRawSync } from 'node:zlib';

export interface ZipEntry {
  /** Forward slashes, no leading slash. A folder ends with "/". */
  name: string;
  size: number;
  compressedSize: number;
  method: 0 | 8;
  crc: number;
  /** Where the entry's local header starts. */
  offset: number;
  isDir: boolean;
}

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const UNIX_LINK = 0o120000;

export class ZipRefused extends Error {
  constructor(why: string) {
    super(why);
    this.name = 'ZipRefused';
  }
}

/** A name that is a plain relative path below the folder, or an error. */
export function safeZipName(raw: string): string {
  if (raw.includes('\0') || raw.includes('\\'))
    throw new ZipRefused('The package had a file name that is not a plain path.');
  if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw) || isAbsolute(raw))
    throw new ZipRefused('The package had a path outside its folder, which is refused.');
  if (raw.split('/').includes('..'))
    throw new ZipRefused('The package had a path outside its folder, which is refused.');
  return raw;
}

/** Read the file's list of entries. Nothing is unpacked. */
export async function readZipEntries(file: string): Promise<ZipEntry[]> {
  const fh = await open(file, 'r');
  try {
    const { size } = await fh.stat();
    const tailLen = Math.min(size, 65_557);
    const tail = Buffer.alloc(tailLen);
    await fh.read(tail, 0, tailLen, size - tailLen);
    let at = -1;
    for (let i = tailLen - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === EOCD) {
        at = i;
        break;
      }
    }
    if (at < 0) throw new ZipRefused('The download is not a zip file.');
    const count = tail.readUInt16LE(at + 10);
    const dirSize = tail.readUInt32LE(at + 12);
    const dirOffset = tail.readUInt32LE(at + 16);
    if (count === 0xffff || dirSize === 0xffffffff || dirOffset === 0xffffffff)
      throw new ZipRefused('The package uses zip64, which is not supported.');
    if (dirOffset + dirSize > size) throw new ZipRefused('The zip file is cut short.');
    const dir = Buffer.alloc(dirSize);
    await fh.read(dir, 0, dirSize, dirOffset);
    const out: ZipEntry[] = [];
    let p = 0;
    for (let n = 0; n < count; n++) {
      if (p + 46 > dir.length || dir.readUInt32LE(p) !== CENTRAL)
        throw new ZipRefused('The zip file has a damaged list of files.');
      const madeBy = dir.readUInt16LE(p + 4) >> 8;
      const flags = dir.readUInt16LE(p + 8);
      const method = dir.readUInt16LE(p + 10);
      const crc = dir.readUInt32LE(p + 16);
      const compressedSize = dir.readUInt32LE(p + 20);
      const entrySize = dir.readUInt32LE(p + 24);
      const nameLen = dir.readUInt16LE(p + 28);
      const extraLen = dir.readUInt16LE(p + 30);
      const commentLen = dir.readUInt16LE(p + 32);
      const external = dir.readUInt32LE(p + 38);
      const offset = dir.readUInt32LE(p + 42);
      const name = dir.subarray(p + 46, p + 46 + nameLen).toString('utf8');
      p += 46 + nameLen + extraLen + commentLen;
      if (flags & 1) throw new ZipRefused('The package has an encrypted file, which is refused.');
      if (compressedSize === 0xffffffff || entrySize === 0xffffffff || offset === 0xffffffff)
        throw new ZipRefused('The package uses zip64, which is not supported.');
      if (method !== 0 && method !== 8)
        throw new ZipRefused('The package uses a way of packing that is not supported.');
      // A link: made on Unix (3) with the link type in the high half of the attributes.
      if (madeBy === 3 && ((external >>> 16) & 0o170000) === UNIX_LINK)
        throw new ZipRefused('The package had a link, which is refused.');
      safeZipName(name);
      out.push({
        name,
        size: entrySize,
        compressedSize,
        method: method as 0 | 8,
        crc,
        offset,
        isDir: name.endsWith('/'),
      });
    }
    return out;
  } finally {
    await fh.close();
  }
}

export interface ExtractOptions {
  /** The most the zip may unpack to; more is refused before anything is written. */
  maxBytes: number;
  signal?: AbortSignal;
}

/** Unpack a zip into `dest`, which is made if it is not there. Returns the files written, relative to it. */
export async function extractZip(file: string, dest: string, opts: ExtractOptions): Promise<string[]> {
  const entries = await readZipEntries(file);
  const total = entries.reduce((n, e) => n + e.size, 0);
  if (total > opts.maxBytes) throw new ZipRefused('The package unpacks larger than the pinned size.');
  await mkdir(dest, { recursive: true });
  const written: string[] = [];
  const fh = await open(file, 'r');
  try {
    for (const e of entries) {
      if (opts.signal?.aborted) throw new Error('The download was cancelled.');
      const target = join(dest, ...e.name.split('/').filter(Boolean));
      const back = relative(dest, target);
      if (back.startsWith('..') || isAbsolute(back))
        throw new ZipRefused('The package had a path outside its folder, which is refused.');
      if (e.isDir) {
        await mkdir(target, { recursive: true });
        continue;
      }
      const head = Buffer.alloc(30);
      await fh.read(head, 0, 30, e.offset);
      if (head.readUInt32LE(0) !== LOCAL) throw new ZipRefused('The zip file has a damaged file entry.');
      const dataAt = e.offset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
      const packed = Buffer.alloc(e.compressedSize);
      if (e.compressedSize > 0) await fh.read(packed, 0, e.compressedSize, dataAt);
      let data: Buffer;
      try {
        data = e.method === 0 ? packed : inflateRawSync(packed, { maxOutputLength: Math.max(1, e.size) });
      } catch {
        throw new ZipRefused('A file in the package would not unpack.');
      }
      if (data.length !== e.size || crc32(data) !== e.crc)
        throw new ZipRefused('A file in the package did not match its checksum.');
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, data);
      written.push(e.name.split('/').join(sep));
    }
  } finally {
    await fh.close();
  }
  return written;
}
