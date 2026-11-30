/**
 * ------------------------------------------------------------------
 *  Title    |  Engine runtimes fetched inside NVX Ancile
 *  Ref      |  EH1f · docs/engines.md · acp/registry.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The installer ships no engine SDK runtime. Copilot's SDK
 *           |  (EH1d) needs a per-platform runtime package of about
 *           |  197 MB (`@github/copilot-sdk-<platform>`); when a person
 *           |  turns Copilot on, its card offers to fetch it, and says
 *           |  how big it is first. Until it is fetched, Copilot runs
 *           |  over ACP and the card says so.
 *  How      |  A pin per platform: the npm integrity hash recorded when
 *           |  the SDK was pinned (the same one pnpm-lock.yaml holds) and
 *           |  the unpacked size. A fetch reads the registry's own
 *           |  document for the pinned version, refuses it if the
 *           |  integrity it publishes is not the pinned one, downloads
 *           |  the tarball (through packages/resilience), hashes it while
 *           |  it unpacks into a staging folder in Ancile's data folder,
 *           |  and moves it into place only when the hash matches the
 *           |  pin and the runtime's two files are there. `path()` is the
 *           |  program the SDK is told to run (COPILOT_CLI_PATH). Remove
 *           |  deletes the folder.
 *  Note     |  Nothing runs from a download that failed its hash, and the
 *           |  SDK is never given a token. The desktop build drops these
 *           |  packages from Core's node_modules (apps/desktop/scripts/
 *           |  engine-runtimes.mjs) so the installer never carries one.
 * ------------------------------------------------------------------
 */

import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { chmod, mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, normalize, relative, sep } from 'node:path';
import { pipeline, Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import { AncileError, type EngineRuntime } from '@nvx/contracts';
import { guarded } from '@nvx/resilience';
import { logFor } from '../obs/logger';

const log = logFor('engine-runtime');

/** The platforms the SDK's runtime packages are published for. */
export const RUNTIME_PLATFORMS = [
  'darwin-arm64',
  'darwin-x64',
  'linux-arm64',
  'linux-x64',
  'linuxmusl-arm64',
  'linuxmusl-x64',
  'win32-arm64',
  'win32-x64',
] as const;
export type RuntimePlatform = (typeof RUNTIME_PLATFORMS)[number];

export interface RuntimePin {
  /** The npm package. */
  package: string;
  version: string;
  /** npm's integrity for the tarball (sha512), as recorded when the SDK was pinned. */
  integrity: string;
  /** Bytes once unpacked: shown before fetching, and the most that is ever written. */
  unpackedBytes: number;
}

export interface RuntimeSpec {
  engine: string;
  /** What the card calls it. */
  name: string;
  version: string;
  /** The program to run, below the unpacked package, by platform. */
  entry(platform: RuntimePlatform): string[];
  /** Files that must be there for the runtime to count as fetched. */
  required(platform: RuntimePlatform): string[];
  pins: Partial<Record<RuntimePlatform, RuntimePin>>;
}

/** The SDK version the pins are for. A test holds it to core's package.json and the lockfile. */
export const COPILOT_RUNTIME_VERSION = '1.0.31';

const copilotPin = (platform: string, integrity: string, unpackedBytes: number): RuntimePin => ({
  package: `@github/copilot-sdk-${platform}`,
  version: COPILOT_RUNTIME_VERSION,
  integrity,
  unpackedBytes,
});

/** Copilot's SDK runtime (MIT, per its package metadata): `@github/copilot-sdk-<platform>@1.0.31`. */
export const COPILOT_RUNTIME: RuntimeSpec = {
  engine: 'copilot',
  name: 'Copilot runtime',
  version: COPILOT_RUNTIME_VERSION,
  entry: (p) => ['prebuilds', p, p.startsWith('win32') ? 'copilot-runtime.exe' : 'copilot-runtime'],
  required: (p) => [
    join('prebuilds', p, p.startsWith('win32') ? 'copilot-runtime.exe' : 'copilot-runtime'),
    join('prebuilds', p, 'runtime.node'),
  ],
  pins: {
    'darwin-arm64': copilotPin(
      'darwin-arm64',
      'sha512-f2j/j32hBY6jmJ4raxDQqh7om+TUrMP9vWDmSPT/6RWOCuVhG9uMcNkR7M6rvBhGnyNTPa/dHvFNwb+jc9V3qg==',
      183_148_984,
    ),
    'darwin-x64': copilotPin(
      'darwin-x64',
      'sha512-LDZ2r5U33QWO+MQEQnsYADBbOfEpv/78FWzATVRKeBAb9Gj3xhvkQq3UzUf9CEiqYe1RzWhnJSXnCqAm0I58vA==',
      228_208_574,
    ),
    'linux-arm64': copilotPin(
      'linux-arm64',
      'sha512-W+IOLlx5qIY9i2Mn4TI132zZL/N3/04aORiYnrhQ5/jUqSRFOVhkDbKhSVAWQ/Q0AwtB+3gpXC0ka7s5N7TECw==',
      191_622_368,
    ),
    'linux-x64': copilotPin(
      'linux-x64',
      'sha512-VEdvff9vPcfejvewV4ZCGIC44Nyd8zH/6T7gWZB+qWfiAQxZYkluJLN7ECtnSi5w7g+UFdRmPATl3GIXXyztkw==',
      192_638_520,
    ),
    'linuxmusl-arm64': copilotPin(
      'linuxmusl-arm64',
      'sha512-ckO/I7+6f15AAl/Jcesqnx16ktXryobwlmdSYa/qwoRmA43OYO5FdtX9fbWsO0d6wQIyNZzfmTrsaAtTzFx2hA==',
      191_546_547,
    ),
    'linuxmusl-x64': copilotPin(
      'linuxmusl-x64',
      'sha512-5ikcJEbe/i06pVKvgVqpNPU9PxsyiF9U/Pwb4qBSzLMB0JTsGVur2571kIVFwEevrIXZ36qDpK6Y+7/RLNOsQQ==',
      214_377_459,
    ),
    'win32-arm64': copilotPin(
      'win32-arm64',
      'sha512-LfaSJRo3+Mlp/mLXgPJMHDXzJUKK4h3XqthQm6qZanBQp34TyVZa8+nAadJ06t0R7Po14dZl/GYOAEiIGI9xIA==',
      189_968_643,
    ),
    'win32-x64': copilotPin(
      'win32-x64',
      'sha512-IRJiXxXjtdzNIejwAKmVJDvmIIw+U1+lDMjrGCXuyPkBBNwWP+tetHJuAL/A3bLOarIa/Wt027g9tF8rU5Hw1w==',
      196_758_289,
    ),
  },
};

export const RUNTIME_SPECS: readonly RuntimeSpec[] = [COPILOT_RUNTIME];

/** The platform this computer is, in the SDK's own words. */
export function runtimePlatform(
  platform = process.platform,
  arch = process.arch,
  musl = (): boolean => {
    const header = (process.report?.getReport() as { header?: { glibcVersionRuntime?: string } } | undefined)
      ?.header;
    return header?.glibcVersionRuntime === undefined;
  },
): RuntimePlatform | null {
  if (arch !== 'x64' && arch !== 'arm64') return null;
  const p = platform === 'linux' ? `${musl() ? 'linuxmusl' : 'linux'}-${arch}` : `${platform}-${arch}`;
  return (RUNTIME_PLATFORMS as readonly string[]).includes(p) ? (p as RuntimePlatform) : null;
}

export const runtimeErrors = {
  failed: (name: string, why: string) =>
    new AncileError({
      code: 'engine.runtime_failed',
      title: `${name} did not download`,
      hint: 'Check this computer can reach the npm registry, then press Fetch again. Nothing from a download that failed its check is used.',
      status: 502,
      errorClass: 'transient',
      retryable: true,
      detail: why.slice(0, 500),
    }),
  unsupported: (name: string, where: string) =>
    new AncileError({
      code: 'engine.runtime_unavailable',
      title: `${name} is not published for ${where}`,
      hint: 'Copilot keeps running over ACP here. Nothing needs fetching.',
      status: 409,
      errorClass: 'permanent',
    }),
};

export type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;

export interface EngineRuntimesDeps {
  /** Ancile's data folder for engines: runtimes go in `<dir>/runtimes/<engine>/`. */
  dir: string;
  fetch?: FetchLike;
  /** The registry, without a trailing slash. */
  registry?: string;
  specs?: readonly RuntimeSpec[];
  platform?: RuntimePlatform | null;
  /** Told when a runtime was fetched or removed (the card changes). */
  changed?: (engine: string) => void;
  /** C2: a download can wait: this resolves when disk space and memory allow (guard/). Absent: no wait. */
  guardWait?: (engine: string) => Promise<void>;
  /** Longest a fetch may take. */
  maxMs?: number;
  now?: () => number;
}

interface Marker {
  version: string;
  platform: string;
  integrity: string;
  fetched_at: string;
}

const MB = 1024 * 1024;

export class EngineRuntimes {
  private readonly specs: readonly RuntimeSpec[];
  private readonly platform: RuntimePlatform | null;
  private readonly registry: string;
  private readonly active = new Map<
    string,
    { promise: Promise<void>; bytes: number; ctl: AbortController }
  >();
  private readonly failures = new Map<string, string>();

  constructor(private readonly deps: EngineRuntimesDeps) {
    this.specs = deps.specs ?? RUNTIME_SPECS;
    this.platform = deps.platform === undefined ? runtimePlatform() : deps.platform;
    this.registry = (deps.registry ?? 'https://registry.npmjs.org').replace(/\/+$/, '');
  }

  /** Does this engine have a runtime to fetch? */
  has(engine: string): boolean {
    return this.specs.some((s) => s.engine === engine);
  }

  private spec(engine: string): RuntimeSpec {
    const s = this.specs.find((x) => x.engine === engine);
    if (!s) throw runtimeErrors.unsupported(engine, 'this engine');
    return s;
  }

  private folder(spec: RuntimeSpec, pin: RuntimePin): string {
    return join(this.deps.dir, 'runtimes', spec.engine, `${pin.version}-${this.platform}`);
  }

  private pin(spec: RuntimeSpec): RuntimePin | null {
    return this.platform ? (spec.pins[this.platform] ?? null) : null;
  }

  /** The program the SDK runs, when the pinned runtime is fetched and whole; otherwise null. */
  async path(engine: string): Promise<string | null> {
    const spec = this.specs.find((x) => x.engine === engine);
    const pin = spec && this.pin(spec);
    if (!spec || !pin || !this.platform) return null;
    const dir = this.folder(spec, pin);
    try {
      const m = JSON.parse(await readFile(join(dir, '.fetched.json'), 'utf8')) as Marker;
      if (m.version !== pin.version || m.integrity !== pin.integrity || m.platform !== this.platform)
        return null;
      for (const f of spec.required(this.platform)) await stat(join(dir, f));
      return join(dir, ...spec.entry(this.platform));
    } catch {
      return null;
    }
  }

  /** What the card shows: the size before fetching, then where it stands. */
  async describe(engine: string): Promise<EngineRuntime | null> {
    const spec = this.specs.find((x) => x.engine === engine);
    if (!spec) return null;
    const pin = this.pin(spec);
    const base = { name: spec.name, version: spec.version };
    if (!pin)
      return {
        ...base,
        state: 'unsupported',
        size_bytes: null,
        fetched_bytes: null,
        path: null,
        detail: 'No runtime is published for this computer, so Copilot keeps running over ACP.',
      };
    const running = this.active.get(engine);
    if (running)
      return {
        ...base,
        version: pin.version,
        state: 'fetching',
        size_bytes: pin.unpackedBytes,
        fetched_bytes: running.bytes,
        path: null,
        detail: null,
      };
    const path = await this.path(engine);
    const failed = this.failures.get(engine);
    return {
      ...base,
      version: pin.version,
      state: path ? 'ready' : failed ? 'failed' : 'absent',
      size_bytes: pin.unpackedBytes,
      fetched_bytes: null,
      path: path ? dirname(dirname(dirname(path))) : null,
      detail: path ? null : (failed ?? null),
    };
  }

  /** Fetch the pinned runtime. One at a time per engine; a second call waits for the first. */
  fetch(engine: string): Promise<void> {
    const running = this.active.get(engine);
    if (running) return running.promise;
    const spec = this.spec(engine);
    const pin = this.pin(spec);
    if (!pin || !this.platform)
      return Promise.reject(runtimeErrors.unsupported(spec.name, `${process.platform} ${process.arch}`));
    const ctl = new AbortController();
    const entry = { promise: Promise.resolve(), bytes: 0, ctl };
    const timer = setTimeout(() => ctl.abort(), this.deps.maxMs ?? 30 * 60_000);
    timer.unref?.();
    const platform = this.platform;
    entry.promise = (this.deps.guardWait ? this.deps.guardWait(engine) : Promise.resolve())
      .then(() => this.run(spec, pin, platform, entry))
      .then(() => {
        this.failures.delete(engine);
        log.info({ engine, version: pin.version }, 'an engine runtime was fetched');
      })
      .catch((e: unknown) => {
        const why = (e as AncileError).detail || (e as Error).message || 'The download failed';
        this.failures.set(engine, why.slice(0, 300));
        log.warn({ engine, err: why.slice(0, 200) }, 'an engine runtime did not download');
        throw (e as AncileError).code ? e : runtimeErrors.failed(spec.name, why);
      })
      .finally(() => {
        clearTimeout(timer);
        this.active.delete(engine);
        this.deps.changed?.(engine);
      });
    this.active.set(engine, entry);
    this.deps.changed?.(engine);
    return entry.promise;
  }

  /** Cancel a fetch under way. */
  cancel(engine: string): void {
    this.active.get(engine)?.ctl.abort();
  }

  /** Delete the runtime from Ancile's data folder. */
  async remove(engine: string): Promise<void> {
    const spec = this.spec(engine);
    this.cancel(engine);
    await rm(join(this.deps.dir, 'runtimes', spec.engine), { recursive: true, force: true });
    this.failures.delete(engine);
    this.deps.changed?.(engine);
  }

  private async run(
    spec: RuntimeSpec,
    pin: RuntimePin,
    platform: RuntimePlatform,
    entry: { bytes: number; ctl: AbortController },
  ): Promise<void> {
    const doFetch: FetchLike = this.deps.fetch ?? ((url, init) => fetch(url, init));
    const signal = entry.ctl.signal;
    // The registry's own document for the pinned version: the integrity it publishes must be the one pinned.
    const docUrl = `${this.registry}/${pin.package.replace('/', '%2f')}/${pin.version}`;
    const doc = await guarded(
      { key: 'engine-runtime-registry', timeoutMs: 30_000, retry: { maxAttempts: 3 }, signal },
      async (s) => {
        const r = await doFetch(docUrl, { signal: s });
        if (!r.ok) throw new Error(`The registry answered ${r.status} for ${pin.package}@${pin.version}.`);
        return (await r.json()) as { dist?: { tarball?: unknown; integrity?: unknown } };
      },
    );
    const dist = doc.dist ?? {};
    if (dist.integrity !== pin.integrity)
      throw runtimeErrors.failed(
        spec.name,
        `The registry's hash for ${pin.package}@${pin.version} is not the one NVX Ancile recorded when it pinned this version, so nothing was downloaded.`,
      );
    const tarball = typeof dist.tarball === 'string' ? dist.tarball : '';
    if (new URL(tarball, this.registry).host !== new URL(this.registry).host)
      throw runtimeErrors.failed(spec.name, 'The registry pointed at another host for the download.');
    const res = await guarded(
      { key: 'engine-runtime-download', timeoutMs: 60_000, retry: { maxAttempts: 3 }, signal },
      async () => {
        const r = await doFetch(new URL(tarball, this.registry).href, { signal });
        if (!r.ok || !r.body) throw new Error(`The registry answered ${r.status} for the download.`);
        return r;
      },
    );

    const final = this.folder(spec, pin);
    const staging = join(this.deps.dir, 'runtimes', spec.engine, `.fetch-${randomBytes(4).toString('hex')}`);
    await mkdir(staging, { recursive: true });
    try {
      const hash = createHash('sha512');
      const body = Readable.fromWeb(res.body as never);
      // Hash the compressed bytes as they pass, then unpack them: nothing is held whole in memory.
      const counted = (async function* () {
        for await (const chunk of body) {
          const b = chunk as Buffer;
          hash.update(b);
          entry.bytes += b.length;
          if (entry.bytes > pin.unpackedBytes)
            throw new Error('The download was larger than the pinned file.');
          yield b;
        }
      })();
      // `pipeline` passes an error from the download on to the unpacking, so neither is left waiting.
      const unpacked = pipeline(Readable.from(counted), createGunzip(), () => undefined);
      await extractTar(unpacked, staging, pin.unpackedBytes + MB, signal);
      if (`sha512-${hash.digest('base64')}` !== pin.integrity)
        throw runtimeErrors.failed(
          spec.name,
          "The downloaded files did not match the maker's published hash, so they were not used.",
        );
      for (const f of spec.required(platform)) {
        if (!existsSync(join(staging, f)))
          throw runtimeErrors.failed(spec.name, `The package did not contain ${f.split(sep).join('/')}.`);
      }
      const wrapper = join(staging, ...spec.entry(platform));
      if (process.platform !== 'win32') await chmod(wrapper, 0o755);
      const marker: Marker = {
        version: pin.version,
        platform,
        integrity: pin.integrity,
        fetched_at: new Date((this.deps.now ?? Date.now)()).toISOString(),
      };
      await writeFile(join(staging, '.fetched.json'), JSON.stringify(marker));
      await rm(final, { recursive: true, force: true });
      await rename(staging, final);
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }
}

/* ---- a streaming tar reader ------------------------------------------------------------------- */

/** Pulls exact byte counts from a stream of chunks. */
class Pull {
  private buf: Buffer = Buffer.alloc(0);
  private done = false;
  private readonly it: AsyncIterator<unknown>;
  constructor(src: AsyncIterable<unknown>) {
    this.it = src[Symbol.asyncIterator]();
  }
  /** Up to `max` bytes (at least one), or null at the end. */
  async some(max: number): Promise<Buffer | null> {
    if (!this.buf.length && !(await this.fill())) return null;
    const out = this.buf.subarray(0, max);
    this.buf = this.buf.subarray(out.length);
    return out;
  }
  /** Exactly `n` bytes, or fewer at the end of the stream. */
  async exact(n: number): Promise<Buffer> {
    while (this.buf.length < n && (await this.fill())) {
      /* keep reading */
    }
    const out = this.buf.subarray(0, n);
    this.buf = this.buf.subarray(out.length);
    return out;
  }
  private async fill(): Promise<boolean> {
    if (this.done) return false;
    const r = await this.it.next();
    if (r.done) {
      this.done = true;
      return false;
    }
    const c = r.value as Buffer;
    this.buf = this.buf.length ? Buffer.concat([this.buf, c]) : c;
    return true;
  }
}

const cstr = (b: Buffer, start: number, len: number): string => {
  const s = b.subarray(start, start + len);
  const nul = s.indexOf(0);
  return s.subarray(0, nul < 0 ? s.length : nul).toString('utf8');
};
const octal = (b: Buffer, start: number, len: number): number => {
  const s = cstr(b, start, len).trim();
  return s ? Number.parseInt(s, 8) : 0;
};
function paxPath(data: Buffer): string | undefined {
  const text = data.toString('utf8');
  let i = 0;
  while (i < text.length) {
    const sp = text.indexOf(' ', i);
    if (sp < 0) break;
    const len = Number.parseInt(text.slice(i, sp), 10);
    if (!Number.isFinite(len) || len <= 0) break;
    const rec = text.slice(sp + 1, i + len - 1);
    const eq = rec.indexOf('=');
    if (eq > 0 && rec.slice(0, eq) === 'path') return rec.slice(eq + 1);
    i += len;
  }
  return undefined;
}

/**
 * Unpack a tar stream into a folder, dropping the first path segment (npm puts everything under "package/").
 * Files and folders only; a link, a device, a path that leaves the folder, or more than `maxBytes` is refused.
 */
export async function extractTar(
  src: AsyncIterable<unknown>,
  dest: string,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<void> {
  const pull = new Pull(src);
  let total = 0;
  let longName: string | undefined;
  for (;;) {
    if (signal?.aborted) throw new Error('The download was cancelled.');
    const header = await pull.exact(512);
    if (header.length < 512 || header.every((b) => b === 0)) return;
    const size = octal(header, 124, 12);
    const flag = String.fromCharCode(header[156] ?? 0);
    const mode = octal(header, 100, 8);
    const prefix = cstr(header, 345, 155);
    let name = cstr(header, 0, 100);
    if (prefix) name = `${prefix}/${name}`;
    const pad = (512 - (size % 512)) % 512;
    if (flag === 'x' || flag === 'L') {
      if (size > 64 * 1024) throw new Error('The package had an oversized header.');
      const data = await pull.exact(size);
      await pull.exact(pad);
      longName = flag === 'x' ? (paxPath(data) ?? longName) : cstr(data, 0, data.length);
      continue;
    }
    if (flag === 'g') {
      await pull.exact(size + pad);
      continue;
    }
    const full = longName ?? name;
    longName = undefined;
    const parts = normalize(full).split(sep).filter(Boolean).slice(1);
    const rel = parts.join(sep);
    if (flag === '5') {
      if (rel) await mkdir(safe(dest, rel), { recursive: true });
      continue;
    }
    if (flag !== '0' && flag !== '\0')
      throw new Error('The package had a link or device file, which is refused.');
    total += size;
    if (total > maxBytes) throw new Error('The package unpacked larger than the pinned size.');
    if (!rel) {
      await pull.exact(size + pad);
      continue;
    }
    const target = safe(dest, rel);
    await mkdir(dirname(target), { recursive: true });
    const fh = await open(target, 'w', process.platform === 'win32' ? undefined : mode & 0o777 || 0o644);
    try {
      let left = size;
      while (left > 0) {
        const part = await pull.some(Math.min(left, 1024 * 1024));
        if (!part) throw new Error('The download ended early.');
        await fh.write(part);
        left -= part.length;
      }
    } finally {
      await fh.close();
    }
    await pull.exact(pad);
  }
}

/** A path below the folder, or an error. */
function safe(dest: string, rel: string): string {
  if (isAbsolute(rel) || rel.split(sep).includes('..'))
    throw new Error('The package had a path outside its folder, which is refused.');
  const target = join(dest, rel);
  const back = relative(dest, target);
  if (back.startsWith('..') || isAbsolute(back))
    throw new Error('The package had a path outside its folder, which is refused.');
  return target;
}

/** Read a file's sha512 as npm writes it (tests use it to build a pin). */
export async function sha512Of(path: string): Promise<string> {
  const h = createHash('sha512');
  for await (const c of createReadStream(path)) h.update(c as Buffer);
  return `sha512-${h.digest('base64')}`;
}
