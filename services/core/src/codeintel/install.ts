/**
 * ------------------------------------------------------------------
 *  Title    |  Language servers fetched inside NVX Ancile
 *  Ref      |  CD1a · item 2 · the
 *           |  engines' pinned fetch (engines/runtime-fetch.ts, EH1f)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The installer ships no language server. When a person
 *           |  turns one on, it is fetched here, pinned and hashed, the
 *           |  way an engine's runtime is: the card says how big it is
 *           |  first, and nothing runs from a download that failed its
 *           |  check. A server already on this computer's PATH is
 *           |  offered as "Found on this computer" and used as it is.
 *  How      |  npm servers (TypeScript, Python): the registry's own
 *           |  document for the pinned version must publish the pinned
 *           |  sha512, the tarball is hashed while it unpacks (reusing
 *           |  extractTar), and only then is it moved into place.
 *           |  Rust: the release asset is downloaded to a file, its
 *           |  sha256 must be the pinned one, and only then is it
 *           |  unpacked (gzip, or the one file of a zip). Go: gopls is
 *           |  built by this computer's Go toolchain from its pinned
 *           |  module version (go install, into our folder). Every
 *           |  fetch goes through packages/resilience. State (which
 *           |  servers are on, and whether each uses the fetched copy
 *           |  or the one found) is one small file beside them.
 *  Note     |  Nothing here runs during the build or in tests: the
 *           |  fetch takes a `fetch` and a Go runner, which tests
 *           |  replace with fakes. The real downloads are never made
 *           |  by a test.
 * ------------------------------------------------------------------
 */

import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { access, chmod, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { pipeline, Readable } from 'node:stream';
import { pipeline as pipelineAsync } from 'node:stream/promises';
import { createGunzip, inflateRawSync } from 'node:zlib';
import type { CodeServerId, CodeServerSource } from '@nvx/contracts';
import { guarded } from '@nvx/resilience';
import { extractTar, type FetchLike } from '../engines/runtime-fetch';
import { logFor } from '../obs/logger';
import { childEnv } from '../permissions/childEnv';
import { type InstallSpec, PROGRAMS, type ServerDef, type ServerPlatform, serverPlatform } from './catalogue';
import type { Launch } from './client';
import { codeErrors } from './errors';

const log = logFor('codeintel');

export type GoRunner = (
  args: string[],
  opts: { env: Record<string, string>; cwd: string; signal: AbortSignal },
) => Promise<{ code: number; stderr: string }>;

export interface InstallerDeps {
  /** Ancile's data folder for code intelligence: servers go in `<dir>/servers/<id>/`, state in `<dir>/state.json`. */
  dir: string;
  fetch?: FetchLike;
  /** The servers known (default: the catalogue; tests give ones with their own pins). */
  servers?: readonly ServerDef[];
  /** The npm registry, without a trailing slash. */
  registry?: string;
  platform?: ServerPlatform | null;
  /** The directories searched for a program (default: the PATH). */
  pathDirs?: () => string[];
  /** Extensions a program may have on Windows (default: PATHEXT). */
  pathExt?: () => string[];
  /** Tests only: a `.cmd` launcher may stand in for ast-grep (on Windows it is otherwise not offered). */
  allowScripts?: boolean;
  /** Runs `go`; replaced in tests. */
  runGo?: GoRunner;
  /** C2: a download can wait for disk and memory (guard/). */
  guardWait?: (id: CodeServerId) => Promise<void>;
  /** Told when a server was fetched, removed, turned on or off (the card changes). */
  changed?: (id: CodeServerId) => void;
  maxMs?: number;
  now?: () => number;
}

interface ServerState {
  enabled: boolean;
  source: Exclude<CodeServerSource, 'none'>;
}
type StateFile = Partial<Record<CodeServerId, ServerState>>;

interface Marker {
  id: CodeServerId;
  label: string;
  pins: string[];
  installed_at: string;
}

const MB = 1024 * 1024;

const exists = (p: string) =>
  access(p).then(
    () => true,
    () => false,
  );

const pinsOf = (spec: InstallSpec, platform: ServerPlatform | null): string[] => {
  if (spec.kind === 'npm') return spec.packages.map((p) => `${p.package}@${p.version}:${p.integrity}`);
  if (spec.kind === 'release') {
    const a = platform ? spec.assets[platform] : undefined;
    return a ? [`${a.url}:${a.sha256}`] : [];
  }
  return [`${spec.module}@${spec.version}`];
};

export class LspInstaller {
  private readonly platform: ServerPlatform | null;
  private readonly registry: string;
  private readonly servers: readonly ServerDef[];
  private state: StateFile = {};
  private loaded = false;
  private readonly active = new Map<
    CodeServerId,
    { promise: Promise<void>; bytes: number; ctl: AbortController }
  >();
  private readonly failures = new Map<CodeServerId, string>();
  private readonly turning = new Set<CodeServerId>();

  constructor(private readonly deps: InstallerDeps) {
    this.servers = deps.servers ?? PROGRAMS;
    this.platform = deps.platform === undefined ? serverPlatform() : deps.platform;
    this.registry = (deps.registry ?? 'https://registry.npmjs.org').replace(/\/+$/, '');
  }

  private def(id: string): ServerDef | undefined {
    return this.servers.find((s) => s.id === id);
  }

  /* ---- state: which servers are on ---------------------------------------------------------------- */

  private get stateFile(): string {
    return join(this.deps.dir, 'state.json');
  }

  /** Read the state file once (a missing or damaged one means everything is off). */
  async load(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const raw = JSON.parse(await readFile(this.stateFile, 'utf8')) as Record<string, unknown>;
      for (const def of this.servers) {
        const s = raw[def.id] as Partial<ServerState> | undefined;
        if (s && typeof s.enabled === 'boolean')
          this.state[def.id] = { enabled: s.enabled, source: s.source === 'found' ? 'found' : 'fetched' };
      }
    } catch {
      this.state = {};
    }
  }

  private async save(): Promise<void> {
    await mkdir(this.deps.dir, { recursive: true });
    const tmp = `${this.stateFile}.${randomBytes(3).toString('hex')}`;
    await writeFile(tmp, JSON.stringify(this.state, null, 2));
    await rename(tmp, this.stateFile);
  }

  /** Is it on? (Sync: the state was read by load().) */
  enabled(id: CodeServerId): boolean {
    return this.state[id]?.enabled === true;
  }

  sourceOf(id: CodeServerId): Exclude<CodeServerSource, 'none'> | null {
    return this.state[id]?.enabled ? (this.state[id]?.source ?? 'fetched') : null;
  }

  installing(id: CodeServerId): boolean {
    return this.active.has(id) || this.turning.has(id);
  }

  fetchedBytes(id: CodeServerId): number | null {
    return this.active.get(id)?.bytes ?? null;
  }

  failure(id: CodeServerId): string | null {
    return this.failures.get(id) ?? null;
  }

  /* ---- what is on this computer ------------------------------------------------------------------- */

  /** A program on the PATH by name, or null. */
  async which(name: string): Promise<string | null> {
    const dirs = (this.deps.pathDirs ?? (() => (process.env.PATH ?? '').split(delimiter).filter(Boolean)))();
    const exts =
      process.platform === 'win32'
        ? (this.deps.pathExt ?? (() => (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';')))()
        : [''];
    for (const d of dirs)
      for (const e of exts) {
        const p = join(d, `${name}${e.toLowerCase()}`);
        if (await exists(p)) return p;
        if (e && (await exists(join(d, `${name}${e}`)))) return join(d, `${name}${e}`);
      }
    return null;
  }

  /** The launch for a program found on this computer, or null. */
  async found(def: ServerDef): Promise<Launch | null> {
    for (const n of def.onPath.names) {
      const p = await this.which(n);
      if (p && def.onPath.exeOnly && !this.deps.allowScripts && /\.(cmd|bat)$/i.test(p)) continue;
      if (p && (await this.works(p, def.onPath.probe, def.onPath.probeSays)))
        return { command: p, args: def.onPath.args };
    }
    return null;
  }

  private readonly probed = new Map<string, { ok: boolean; at: number }>();

  /**
   * Does the program run at all? It is asked its version: one that exits with an error (a stand-in that is not the
   * real thing) is not offered; one that is still running after a few seconds, or has no probe, is. The answer is
   * remembered for a minute, so the card reading again does not start a program each time. `says`: what a program
   * that is the real thing prints (ast-grep's short name `sg` is also a Linux program for groups, which does not).
   */
  private async works(program: string, probe: string[] | undefined, says?: RegExp): Promise<boolean> {
    if (!probe) return true;
    const now = (this.deps.now ?? Date.now)();
    const seen = this.probed.get(program);
    if (seen && now - seen.at < 60_000) return seen.ok;
    const ok = await new Promise<boolean>((resolve) => {
      const shim = process.platform === 'win32' && /\.(cmd|bat)$/i.test(program);
      execFile(
        shim && /\s/.test(program) ? `"${program}"` : program,
        probe,
        { timeout: 4000, windowsHide: true, shell: shim, env: childEnv(process.env) },
        (err, out) => {
          const e = err as (NodeJS.ErrnoException & { killed?: boolean }) | null;
          // No error, or still running when the time ran out (killed): it starts. Anything else: it does not.
          if (e) return resolve(e.killed === true);
          resolve(!says || says.test(String(out).slice(0, 400)));
        },
      );
    });
    this.probed.set(program, { ok, at: now });
    return ok;
  }

  private folder(def: ServerDef): string {
    return join(this.deps.dir, 'servers', def.id, def.install.label.replace(/[^\w.-]+/g, '_'));
  }

  private async fetchedFolder(def: ServerDef): Promise<string | null> {
    const dir = this.folder(def);
    try {
      const m = JSON.parse(await readFile(join(dir, '.installed.json'), 'utf8')) as Marker;
      const want = pinsOf(def.install, this.platform);
      if (m.id !== def.id || m.pins.length !== want.length || m.pins.some((p, i) => p !== want[i]))
        return null;
      return dir;
    } catch {
      return null;
    }
  }

  /** The launch for the fetched copy, or null when it is not there whole. */
  async fetchedLaunch(def: ServerDef): Promise<Launch | null> {
    const dir = await this.fetchedFolder(def);
    if (!dir) return null;
    const exe = (this.platform ?? process.platform).startsWith('win32') ? '.exe' : '';
    switch (def.id) {
      case 'typescript': {
        const cli = join(dir, 'typescript-language-server', 'lib', 'cli.mjs');
        const tsserver = join(dir, 'typescript', 'lib', 'tsserver.js');
        if (!(await exists(cli)) || !(await exists(tsserver))) return null;
        return {
          command: process.execPath,
          args: [cli, '--stdio'],
          initialization: { tsserver: { path: tsserver } },
        };
      }
      case 'python': {
        const entry = join(dir, 'pyright', 'langserver.index.js');
        return (await exists(entry)) ? { command: process.execPath, args: [entry, '--stdio'] } : null;
      }
      case 'rust': {
        const bin = join(dir, `rust-analyzer${exe}`);
        return (await exists(bin)) ? { command: bin, args: [] } : null;
      }
      case 'go': {
        const bin = join(dir, 'bin', `gopls${exe}`);
        return (await exists(bin)) ? { command: bin, args: [] } : null;
      }
      case 'ast-grep': {
        // CD1b: a program a tool runs for one question; there is no server to start.
        const bin = join(dir, `ast-grep${exe}`);
        return (await exists(bin)) ? { command: bin, args: [] } : null;
      }
    }
  }

  /** The launch to use for a server that is turned on: the fetched copy or the one found, as chosen. */
  async program(id: CodeServerId): Promise<Launch | null> {
    const def = this.def(id);
    const s = this.state[id];
    if (!def || !s?.enabled) return null;
    return s.source === 'found' ? this.found(def) : this.fetchedLaunch(def);
  }

  /** What the card needs that the installer knows. */
  async describe(id: CodeServerId): Promise<{
    foundOnPath: boolean;
    fetched: boolean;
    sizeBytes: number | null;
    version: string;
    canFetch: boolean;
    why: string | null;
  }> {
    const def = this.def(id);
    if (!def) throw codeErrors.unknownServer(id);
    const spec = def.install;
    let sizeBytes: number | null = null;
    let canFetch = true;
    let why: string | null = null;
    if (spec.kind === 'npm') sizeBytes = spec.packages.reduce((n, p) => n + p.unpackedBytes, 0);
    else if (spec.kind === 'release') {
      const a = this.platform ? spec.assets[this.platform] : undefined;
      sizeBytes = a?.bytes ?? null;
      if (!a) {
        canFetch = false;
        why = `${def.name} is not published for this computer.`;
      }
    } else if (!(await this.which('go'))) {
      canFetch = false;
      why =
        'Building this server needs Go on this computer. Install Go, or install gopls yourself and use it from the PATH.';
    }
    return {
      foundOnPath: (await this.found(def)) !== null,
      fetched: (await this.fetchedFolder(def)) !== null,
      sizeBytes,
      version: spec.label,
      canFetch,
      why,
    };
  }

  /* ---- turning on and off ------------------------------------------------------------------------- */

  /**
   * Turn a server on. With `source` unset, a program already on the PATH is used as it is; otherwise the pinned
   * copy is fetched first. Turning on is the paired browser's act (the route); nothing here asks anyone.
   */
  async turnOn(id: CodeServerId, source?: 'found' | 'fetched'): Promise<void> {
    // The card says "installing" from the moment Turn on is pressed until it is saved as on (not "off" in between).
    this.turning.add(id);
    try {
      await this.load();
      const def = this.def(id);
      if (!def) throw codeErrors.unknownServer(id);
      const foundIt = await this.found(def);
      const use = source ?? (foundIt ? 'found' : 'fetched');
      if (use === 'found' && !foundIt)
        throw codeErrors.installFailed(def.name, 'No program for it was found on this computer.');
      if (use === 'fetched' && !(await this.fetchedFolder(def))) await this.fetch(id);
      this.state[id] = { enabled: true, source: use };
      await this.save();
    } finally {
      this.turning.delete(id);
      this.deps.changed?.(id);
    }
  }

  async turnOff(id: CodeServerId): Promise<void> {
    await this.load();
    const s = this.state[id];
    this.state[id] = { enabled: false, source: s?.source ?? 'fetched' };
    await this.save();
    this.deps.changed?.(id);
  }

  /* ---- fetching ----------------------------------------------------------------------------------- */

  /** Fetch the pinned copy. One at a time per server; a second call waits for the first. */
  fetch(id: CodeServerId): Promise<void> {
    const running = this.active.get(id);
    if (running) return running.promise;
    const def = this.def(id);
    if (!def) return Promise.reject(codeErrors.unknownServer(id));
    const ctl = new AbortController();
    const entry = { promise: Promise.resolve(), bytes: 0, ctl };
    const timer = setTimeout(() => ctl.abort(), this.deps.maxMs ?? 30 * 60_000);
    timer.unref?.();
    entry.promise = (this.deps.guardWait ? this.deps.guardWait(id) : Promise.resolve())
      .then(() => this.run(def, entry))
      .then(() => {
        this.failures.delete(id);
        log.info({ server: id, version: def.install.label }, 'a language server was fetched');
      })
      .catch((e: unknown) => {
        const why = (e as { detail?: string }).detail || (e as Error).message || 'The download failed';
        this.failures.set(id, why.slice(0, 300));
        log.warn({ server: id, err: why.slice(0, 200) }, 'a language server did not install');
        throw (e as { code?: string }).code ? e : codeErrors.installFailed(def.name, why);
      })
      .finally(() => {
        clearTimeout(timer);
        this.active.delete(id);
        this.deps.changed?.(id);
      });
    this.active.set(id, entry);
    this.deps.changed?.(id);
    return entry.promise;
  }

  cancel(id: CodeServerId): void {
    this.active.get(id)?.ctl.abort();
  }

  /** Delete the fetched copy (and turn the server off). */
  async remove(id: CodeServerId): Promise<void> {
    const def = this.def(id);
    if (!def) throw codeErrors.unknownServer(id);
    this.cancel(id);
    await rm(join(this.deps.dir, 'servers', id), { recursive: true, force: true });
    await this.turnOff(id);
    this.failures.delete(id);
  }

  private async run(def: ServerDef, entry: { bytes: number; ctl: AbortController }): Promise<void> {
    const spec = def.install;
    const staging = join(this.deps.dir, 'servers', def.id, `.fetch-${randomBytes(4).toString('hex')}`);
    await mkdir(staging, { recursive: true });
    try {
      if (spec.kind === 'npm') await this.fetchNpm(def, spec, staging, entry);
      else if (spec.kind === 'release') await this.fetchRelease(def, spec, staging, entry);
      else await this.buildGo(def, spec, staging, entry.ctl.signal);
      const marker: Marker = {
        id: def.id,
        label: spec.label,
        pins: pinsOf(spec, this.platform),
        installed_at: new Date((this.deps.now ?? Date.now)()).toISOString(),
      };
      await writeFile(join(staging, '.installed.json'), JSON.stringify(marker));
      const final = this.folder(def);
      await rm(final, { recursive: true, force: true });
      await rename(staging, final);
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }

  private async fetchNpm(
    def: ServerDef,
    spec: Extract<InstallSpec, { kind: 'npm' }>,
    staging: string,
    entry: { bytes: number; ctl: AbortController },
  ): Promise<void> {
    const doFetch: FetchLike = this.deps.fetch ?? ((url, init) => fetch(url, init));
    const signal = entry.ctl.signal;
    for (const pin of spec.packages) {
      const docUrl = `${this.registry}/${pin.package.replace('/', '%2f')}/${pin.version}`;
      const doc = await guarded(
        { key: 'code-intel-registry', timeoutMs: 30_000, retry: { maxAttempts: 3 }, signal },
        async (s) => {
          const r = await doFetch(docUrl, { signal: s });
          if (!r.ok) throw new Error(`The registry answered ${r.status} for ${pin.package}@${pin.version}.`);
          return (await r.json()) as { dist?: { tarball?: unknown; integrity?: unknown } };
        },
      );
      const dist = doc.dist ?? {};
      if (dist.integrity !== pin.integrity)
        throw codeErrors.installFailed(
          def.name,
          `The registry's hash for ${pin.package}@${pin.version} is not the one NVX Ancile recorded when it pinned this version, so nothing was downloaded.`,
        );
      const tarball = typeof dist.tarball === 'string' ? dist.tarball : '';
      if (new URL(tarball, this.registry).host !== new URL(this.registry).host)
        throw codeErrors.installFailed(def.name, 'The registry pointed at another host for the download.');
      const res = await guarded(
        { key: 'code-intel-download', timeoutMs: 60_000, retry: { maxAttempts: 3 }, signal },
        async () => {
          const r = await doFetch(new URL(tarball, this.registry).href, { signal });
          if (!r.ok || !r.body) throw new Error(`The registry answered ${r.status} for the download.`);
          return r;
        },
      );
      const dest = join(staging, pin.package.replace(/^@[^/]+\//, ''));
      await mkdir(dest, { recursive: true });
      const hash = createHash('sha512');
      const body = Readable.fromWeb(res.body as never);
      let got = 0;
      const counted = (async function* () {
        for await (const chunk of body) {
          const b = chunk as Buffer;
          hash.update(b);
          got += b.length;
          entry.bytes += b.length;
          if (got > pin.unpackedBytes) throw new Error('The download was larger than the pinned file.');
          yield b;
        }
      })();
      const unpacked = pipeline(Readable.from(counted), createGunzip(), () => undefined);
      await extractTar(unpacked, dest, pin.unpackedBytes + MB, signal);
      if (`sha512-${hash.digest('base64')}` !== pin.integrity)
        throw codeErrors.installFailed(
          def.name,
          "The downloaded files did not match the maker's published hash, so they were not used.",
        );
    }
    if (process.platform !== 'win32' && def.id === 'typescript')
      await chmod(join(staging, 'typescript-language-server', 'lib', 'cli.mjs'), 0o755).catch(
        () => undefined,
      );
  }

  private async fetchRelease(
    def: ServerDef,
    spec: Extract<InstallSpec, { kind: 'release' }>,
    staging: string,
    entry: { bytes: number; ctl: AbortController },
  ): Promise<void> {
    const asset = this.platform ? spec.assets[this.platform] : undefined;
    if (!asset) throw codeErrors.installFailed(def.name, `${def.name} is not published for this computer.`);
    if (new URL(asset.url).protocol !== 'https:')
      throw codeErrors.installFailed(def.name, 'The download is not on https.');
    const doFetch: FetchLike = this.deps.fetch ?? ((url, init) => fetch(url, init));
    const signal = entry.ctl.signal;
    const res = await guarded(
      { key: 'code-intel-download', timeoutMs: 120_000, retry: { maxAttempts: 3 }, signal },
      async () => {
        const r = await doFetch(asset.url, { signal });
        if (!r.ok || !r.body) throw new Error(`The download answered ${r.status}.`);
        return r;
      },
    );
    const part = join(staging, 'asset.part');
    const hash = createHash('sha256');
    const body = Readable.fromWeb(res.body as never);
    const counted = (async function* () {
      let got = 0;
      for await (const chunk of body) {
        const b = chunk as Buffer;
        hash.update(b);
        got += b.length;
        entry.bytes += b.length;
        if (got > asset.bytes + MB) throw new Error('The download was larger than the pinned file.');
        yield b;
      }
    })();
    await pipelineAsync(Readable.from(counted), createWriteStream(part), { signal });
    if (hash.digest('hex') !== asset.sha256)
      throw codeErrors.installFailed(
        def.name,
        "The downloaded file did not match the maker's published hash, so it was not used.",
      );
    const out = join(
      staging,
      `${spec.binary}${(this.platform ?? process.platform).startsWith('win32') ? '.exe' : ''}`,
    );
    if (asset.format === 'gz') {
      await pipelineAsync(createReadStream(part), createGunzip(), createWriteStream(out), { signal });
    } else {
      // The Windows archives hold `<name>.exe`; the macOS and Linux ones hold the bare name (ast-grep's do).
      const inner = this.platform?.startsWith('win32') ? `${spec.binary}.exe` : spec.binary;
      await writeFile(out, unzipOne(await readFile(part), inner, 400 * MB));
    }
    await rm(part, { force: true });
    if (process.platform !== 'win32') await chmod(out, 0o755);
    if ((await stat(out)).size === 0) throw codeErrors.installFailed(def.name, 'The program was empty.');
  }

  private async buildGo(
    def: ServerDef,
    spec: Extract<InstallSpec, { kind: 'go' }>,
    staging: string,
    signal: AbortSignal,
  ): Promise<void> {
    const runner = this.deps.runGo ?? defaultGoRunner;
    const bin = join(staging, 'bin');
    await mkdir(bin, { recursive: true });
    // Built outside any module or workspace of the person's (GOWORK off, no GOFLAGS of theirs), into our folder only.
    const r = await runner(['install', `${spec.module}@${spec.version}`], {
      env: { GOBIN: bin, GOWORK: 'off', GOFLAGS: '' },
      cwd: staging,
      signal,
    }).catch((e: Error) => {
      throw codeErrors.installFailed(def.name, `Go could not be run: ${e.message}`);
    });
    if (r.code !== 0)
      throw codeErrors.installFailed(
        def.name,
        `go install failed: ${r.stderr.trim().split('\n').slice(-3).join(' ')}`,
      );
  }
}

async function defaultGoRunner(
  args: string[],
  opts: { env: Record<string, string>; cwd: string; signal: AbortSignal },
): ReturnType<GoRunner> {
  return new Promise((resolve, reject) => {
    execFile(
      'go',
      args,
      {
        cwd: opts.cwd,
        env: childEnv(process.env, { extra: opts.env }),
        timeout: 15 * 60_000,
        windowsHide: true,
        signal: opts.signal,
      },
      (err, _out, stderr) => {
        if (err && (err as NodeJS.ErrnoException).code === 'ENOENT')
          return reject(new Error('go is not installed'));
        resolve({ code: err ? ((err as { code?: number }).code ?? 1) : 0, stderr: String(stderr) });
      },
    );
  });
}

/**
 * The one file called `name` in a zip (stored or deflated), or an error. Reads the central directory, so the
 * sizes are known before anything is inflated, and nothing larger than `max` is.
 */
export function unzipOne(zip: Buffer, name: string, max: number): Buffer {
  const fail = (why: string) => new Error(`The archive was not readable: ${why}.`);
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65_557); i--)
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) throw fail('no directory');
  const count = zip.readUInt16LE(eocd + 10);
  let p = zip.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (zip.readUInt32LE(p) !== 0x02014b50) throw fail('bad directory');
    const method = zip.readUInt16LE(p + 10);
    const csize = zip.readUInt32LE(p + 20);
    const usize = zip.readUInt32LE(p + 24);
    const nlen = zip.readUInt16LE(p + 28);
    const elen = zip.readUInt16LE(p + 30);
    const clen = zip.readUInt16LE(p + 32);
    const local = zip.readUInt32LE(p + 42);
    const entryName = zip.subarray(p + 46, p + 46 + nlen).toString('utf8');
    p += 46 + nlen + elen + clen;
    if (entryName.split('/').pop() !== name) continue;
    if (usize > max) throw fail('the file is larger than expected');
    if (zip.readUInt32LE(local) !== 0x04034b50) throw fail('bad entry');
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + csize);
    if (method === 0) return Buffer.from(data);
    if (method === 8) return inflateRawSync(data, { maxOutputLength: max });
    throw fail('an unsupported way of packing');
  }
  throw fail(`${name} is not in it`);
}
