/**
 * ------------------------------------------------------------------
 *  Title    |  Export folder: writing files, hashes and open formats
 *  Ref      |  0.2.0 row EX1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The mechanics shared by the exporter and the importer:
 *           |  a hashing file writer that streams to disk, the
 *           |  files.jsonl index, Markdown with front matter, mbox
 *           |  (mboxrd) and the rule for what is never exported.
 *  How      |  HashedFile writes chunks and waits for the disk, so a
 *           |  huge file never sits in memory. Every file written is
 *           |  appended to the index with its size and sha256. A path
 *           |  from an export is checked before it is read (no ..).
 *  Note     |  Secrets are matched by name, deeply: a setting whose key
 *           |  or any nested key looks like a secret is left out whole
 *           |  and named in the manifest.
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream, createWriteStream, type WriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, isAbsolute, join, normalize, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
import { AncileError, type ManifestFile } from '@nvx/contracts';
import { holdsSecret as textHoldsSecret } from '../obs/redact';

/* ---- files --------------------------------------------------------------------- */

export class HashedFile {
  private readonly hash = createHash('sha256');
  private bytes = 0;
  private failed: Error | null = null;
  private constructor(private readonly ws: WriteStream) {
    // A write still in flight when the file is dropped reports here, not as an uncaught error.
    ws.on('error', (e) => {
      this.failed = e;
    });
  }

  static async open(abs: string): Promise<HashedFile> {
    await mkdir(dirname(abs), { recursive: true });
    const ws = createWriteStream(abs, { flags: 'w' });
    await once(ws, 'open');
    return new HashedFile(ws);
  }

  async write(chunk: string | Buffer): Promise<void> {
    if (this.failed) throw this.failed;
    const b = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
    this.hash.update(b);
    this.bytes += b.length;
    if (!this.ws.write(b)) await once(this.ws, 'drain');
  }

  async close(): Promise<{ bytes: number; sha256: string }> {
    if (this.failed) throw this.failed;
    this.ws.end();
    await once(this.ws, 'finish');
    return { bytes: this.bytes, sha256: this.hash.digest('hex') };
  }

  /** Stop without keeping the file (the folder is removed by the caller). */
  abort(): void {
    this.ws.destroy();
  }
}

/** sha256 of a file on disk, read as a stream. */
export async function hashFile(abs: string): Promise<{ bytes: number; sha256: string }> {
  const h = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(abs) as AsyncIterable<Buffer>) {
    h.update(chunk);
    bytes += chunk.length;
  }
  return { bytes, sha256: h.digest('hex') };
}

/** Write a readable stream to a file, hashing as it goes. */
export async function writeStream(abs: string, body: Readable): Promise<{ bytes: number; sha256: string }> {
  const f = await HashedFile.open(abs);
  try {
    for await (const chunk of body as AsyncIterable<Buffer | string>) await f.write(chunk);
  } catch (err) {
    f.abort();
    throw err;
  }
  return f.close();
}

/** The folder being written. Every file goes through it, so every file is indexed. */
export class ExportFolder {
  private index: HashedFile | null = null;
  files = 0;
  bytes = 0;
  constructor(readonly root: string) {}

  abs(rel: string): string {
    return join(this.root, ...rel.split('/'));
  }

  private async record(rel: string, r: { bytes: number; sha256: string }): Promise<ManifestFile> {
    this.index ??= await HashedFile.open(this.abs('files.jsonl'));
    const line: ManifestFile = { path: rel, bytes: r.bytes, sha256: r.sha256 };
    await this.index.write(`${JSON.stringify(line)}\n`);
    this.files += 1;
    this.bytes += r.bytes;
    return line;
  }

  async text(rel: string, content: string): Promise<ManifestFile> {
    const f = await HashedFile.open(this.abs(rel));
    await f.write(content);
    return this.record(rel, await f.close());
  }

  /** A file written in pieces (a thread's messages, the mailbox). Call `done()` to index it. */
  async open(rel: string): Promise<{
    write: (c: string | Buffer) => Promise<void>;
    done: () => Promise<ManifestFile>;
    abort: () => void;
  }> {
    const f = await HashedFile.open(this.abs(rel));
    return {
      write: (c) => f.write(c),
      done: async () => this.record(rel, await f.close()),
      abort: () => f.abort(),
    };
  }

  async stream(rel: string, body: Readable): Promise<ManifestFile> {
    return this.record(rel, await writeStream(this.abs(rel), body));
  }

  /** Close the index; its hash goes in the manifest. */
  async finish(): Promise<{ sha256: string }> {
    this.index ??= await HashedFile.open(this.abs('files.jsonl'));
    const r = await this.index.close();
    this.index = null;
    return { sha256: r.sha256 };
  }

  abort(): void {
    this.index?.abort();
  }
}

/** A path inside an export, refused if it climbs out or is absolute. */
export function inside(root: string, rel: string): string {
  const bad = () =>
    new AncileError({
      code: 'portability.unsafe_path',
      title: 'This export names a file outside its own folder',
      hint: 'It was not made by NVX Ancile, or it was changed. Nothing was imported from it.',
      status: 422,
      errorClass: 'permanent',
    });
  if (isAbsolute(rel) || rel.includes('\0')) throw bad();
  const full = resolve(root, normalize(rel));
  if (full !== resolve(root) && !full.startsWith(resolve(root) + sep)) throw bad();
  return full;
}

/* ---- names --------------------------------------------------------------------- */

/** A file name that is safe on Windows, macOS and Linux. */
export function safeName(name: string, fallback = 'file'): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*]/g, '_')
    // Control characters, by code so no pattern has to hold them.
    .replace(/./gs, (c) => (c.charCodeAt(0) < 32 ? '_' : c))
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 120);
  const reserved = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(cleaned);
  return !cleaned || reserved ? fallback : cleaned;
}

const IMAGE_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};
export const imageExt = (mime: string): string => IMAGE_EXT[mime] ?? 'bin';

/* ---- what is never exported ---------------------------------------------------- */

const SECRETISH =
  /(secret|token|passw|passphrase|credential|api[_-]?key|private[_-]?key|licen[cs]e|bearer|cookie|authoriz)/i;

/** A setting key or nested key that looks like a secret. */
export function looksSecret(key: string): boolean {
  return SECRETISH.test(key);
}

/**
 * True when the value, anywhere inside, has a property or a string that looks like a secret. Strings are
 * judged by the one detector (obs/redact.ts, GH1b): vendor shapes, URL passwords and labelled values alike.
 */
export function holdsSecret(value: unknown, depth = 0): boolean {
  if (typeof value === 'string') return textHoldsSecret(value);
  if (depth > 12 || value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((v) => holdsSecret(v, depth + 1));
  return Object.entries(value as Record<string, unknown>).some(
    ([k, v]) => looksSecret(k) || holdsSecret(v, depth + 1),
  );
}

/** Settings that decide what may run or leave this computer: an import never changes them. */
export const PROTECTED_SETTING = /^(permissions|privacy|safety|autonomy|guard|scopes?)(\.|$)/;

/* ---- Markdown ------------------------------------------------------------------ */

const yamlStr = (s: string) => JSON.stringify(s);

/** Front matter, then the body. Values are JSON-quoted so any title is safe. */
export function frontMatter(fields: Record<string, string | number | boolean | null | string[]>): string {
  const lines = ['---'];
  for (const [k, v] of Object.entries(fields)) {
    if (v === null) lines.push(`${k}: null`);
    else if (Array.isArray(v)) lines.push(`${k}: [${v.map(yamlStr).join(', ')}]`);
    else if (typeof v === 'string') lines.push(`${k}: ${yamlStr(v)}`);
    else lines.push(`${k}: ${v}`);
  }
  lines.push('---', '');
  return lines.join('\n');
}

/** Read the front matter back as plain strings and numbers (what frontMatter wrote). */
export function readFrontMatter(md: string): { fields: Record<string, unknown>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(md);
  if (!m) return { fields: {}, body: md };
  const fields: Record<string, unknown> = {};
  for (const line of (m[1] ?? '').split(/\r?\n/)) {
    const i = line.indexOf(': ');
    if (i < 0) continue;
    try {
      fields[line.slice(0, i)] = JSON.parse(line.slice(i + 2));
    } catch {
      fields[line.slice(0, i)] = line.slice(i + 2);
    }
  }
  return { fields, body: md.slice(m[0].length) };
}

/* ---- mbox (mboxrd) ------------------------------------------------------------- */

/** Escape "From " lines so a message body never starts a new message. */
export function mboxEscape(raw: string): string {
  return raw.replace(/^(>*From )/gm, '>$1');
}
export function mboxUnescape(raw: string): string {
  return raw.replace(/^>(>*From )/gm, '$1');
}

/** One message in the mailbox: the From_ line, the escaped message, a closing blank line. */
export function mboxEntry(eml: string, date: string): { text: string; sha256: string } {
  const body = eml.endsWith('\n') ? eml : `${eml}\n`;
  return {
    text: `From ancile@export ${date}\n${mboxEscape(body)}\n`,
    sha256: createHash('sha256').update(Buffer.from(body, 'latin1')).digest('hex'),
  };
}

const FROM_LINE = /(?:^|\n)From ancile@export [^\n]*\n/g;

/** Where a message's own text starts, and where the line that begins the next one starts. */
const startOf = (h: RegExpMatchArray) => (h.index ?? 0) + h[0].length;
const lineStart = (h: RegExpMatchArray) => (h.index ?? 0) + (h[0].startsWith('\n') ? 1 : 0);

/**
 * The messages of a mailbox, one at a time, read as latin1 in chunks so a big mailbox never sits
 * in memory. Each is exactly what mboxEntry wrote (trailing newline kept) with its sha256.
 */
export async function* mboxMessages(abs: string): AsyncGenerator<{ eml: string; sha256: string }> {
  let acc = '';
  const emit = (p: string) => {
    const eml = mboxUnescape(p.endsWith('\n\n') ? p.slice(0, -1) : p);
    return { eml, sha256: createHash('sha256').update(Buffer.from(eml, 'latin1')).digest('hex') };
  };
  for await (const chunk of createReadStream(abs, { encoding: 'latin1' }) as AsyncIterable<string>) {
    acc += chunk;
    const heads = [...acc.matchAll(FROM_LINE)];
    // Every message but the last is whole once a later From_ line has been seen.
    for (let i = 0; i + 1 < heads.length; i++)
      yield emit(
        acc.slice(startOf(heads[i] as RegExpMatchArray), lineStart(heads[i + 1] as RegExpMatchArray)),
      );
    if (heads.length > 1) acc = acc.slice(lineStart(heads[heads.length - 1] as RegExpMatchArray));
  }
  const heads = [...acc.matchAll(FROM_LINE)];
  const last = heads[heads.length - 1];
  if (last) yield emit(acc.slice(startOf(last)));
}
