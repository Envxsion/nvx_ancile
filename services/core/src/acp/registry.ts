/**
 * ------------------------------------------------------------------
 *  Title    |  Engine registry: cards, checks and install
 *  Ref      |  docs/engines.md · spec EH1a
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Everything about an engine that is not a running
 *           |  session: is it installed, at which version, is that the
 *           |  version Ancile has tested, what do its maker's terms
 *           |  say and has the person accepted them, is it signed in as
 *           |  the engine reports it. It builds the cards Settings
 *           |  shows, and it is the one place that decides whether an
 *           |  engine may start (usable()).
 *  How      |  Order of the verdict: terms (against or unclear and not
 *           |  accepted), no pinned version, not installed, a version
 *           |  other than the pin, signed out, paused by a protocol
 *           |  fault, then ready. A failed check is always a plain
 *           |  AncileError from errors.ts.
 *           |  Install uses the maker's own method (npm for DeepSeek
 *           |  Harness) into a folder Ancile owns, never global, with
 *           |  install scripts off, at exactly the pinned version. npm
 *           |  checks the tarball against the registry's integrity
 *           |  hash; Ancile then compares that hash with the one it
 *           |  read from the registry before installing.
 *           |  EH1b: a pin carries the integrity hash npm published
 *           |  when it was read, and install refuses a registry that
 *           |  now publishes another. A maker that allows some sign-ins
 *           |  and not others (Gemini CLI) is against its terms until
 *           |  an allowed one is set up or the person chooses Use
 *           |  anyway. The card also carries the sign-in running in a
 *           |  terminal tab, the engine's own allowance report where
 *           |  one exists, and Ancile's own count of its turns.
 *  Note     |  Ancile never reads, stores or forwards a sign-in. The
 *           |  sign-in state comes from what the engine said when asked
 *           |  to open a session, and lives in memory only. For an
 *           |  allowed login only whether its variable is set is read,
 *           |  never its value.
 * ------------------------------------------------------------------
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type {
  AncileError,
  CredentialId,
  EngineAllowance,
  EngineCard,
  EngineGuards,
  EngineInstallResult,
  EngineModel,
  EngineRuntime,
  EngineSignIn,
  EngineSignInSession,
  EngineUsageCount,
} from '@nvx/contracts';
import { type Located, type ProcResult, type Spawner, spawnProcess } from '../claudecode/cli';
import { logFor } from '../obs/logger';
import { childEnv, childEnvPass } from '../permissions/childEnv';
import { type AllowedLogin, allowedLoginOf, CATALOGUE, type EngineDefinition } from './catalog';
import {
  checkKeyChoice,
  type EngineKeySource,
  keyEnvFor,
  keysEnvFor,
  storedKeysView,
  storedKeyView,
} from './engine-key';
import { engineErrors } from './errors';

const log = logFor('engines');

/** What the person decided, kept in core.engine_state. */
export interface EngineStateStore {
  get(engineId: string): Promise<{
    terms_accepted_at: string | null;
    terms_words: string | null;
    /** GH1d: the saved key the person chose for this engine (a credential id); null: none, the default. */
    stored_key?: string | null;
    /** GH1f: the saved keys the person chose for an engine that uses several providers, in order (credential ids). */
    stored_keys?: string[];
  } | null>;
  acceptTerms(engineId: string, words: string | null): Promise<void>;
  setInstalled(engineId: string, version: string): Promise<void>;
  /** GH1d: choose a saved key for this engine, or null to hand it none. */
  setKey(engineId: string, key: string | null): Promise<void>;
  /** GH1f: choose saved keys (credential ids, in order) for an engine that uses several providers; empty: none. */
  setKeys(engineId: string, keys: string[]): Promise<void>;
}

interface MemoryRow {
  terms_accepted_at: string | null;
  terms_words: string | null;
  stored_key: string | null;
  stored_keys: string[];
}

/** An in-memory store (tests, and Core without a database). */
export class MemoryEngineState implements EngineStateStore {
  private readonly m = new Map<string, MemoryRow>();
  private put(id: string, patch: Partial<MemoryRow>) {
    const blank: MemoryRow = {
      terms_accepted_at: null,
      terms_words: null,
      stored_key: null,
      stored_keys: [],
    };
    this.m.set(id, { ...blank, ...this.m.get(id), ...patch });
  }
  async get(id: string) {
    return this.m.get(id) ?? null;
  }
  async acceptTerms(id: string, words: string | null) {
    this.put(id, { terms_accepted_at: new Date().toISOString(), terms_words: words });
  }
  async setInstalled() {}
  async setKey(id: string, key: string | null) {
    this.put(id, { stored_key: key });
  }
  async setKeys(id: string, keys: string[]) {
    this.put(id, { stored_keys: [...keys] });
  }
}

export interface RegistryDeps {
  state: EngineStateStore;
  /** The folder Ancile installs engines into (`<data>/engines`). */
  dir: string;
  catalogue?: readonly EngineDefinition[];
  spawn?: Spawner;
  exists?: (p: string) => boolean;
  readText?: (p: string) => string;
  env?: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  /** Tests: the program that stands in for an engine, by id. */
  overrides?: Record<string, Located>;
  /** Turned off by ANCILE_ENGINES=off (the test profile): no engine is probed or started. */
  off?: string | null;
  now?: () => number;
  ttlMs?: number;
  /** Ancile's own Node: its program and version (tests). */
  execPath?: string;
  nodeVersion?: string;
  /** EH1b: turns each engine answered through Ancile, by engine id, from the run ledger (Ancile's own count). */
  usage?: () => Promise<Record<string, EngineUsageCount>>;
  /**
   * EH1b: the plan allowance an engine reports through its own documented channel, when one exists. No engine
   * over ACP reports one; EH1c's native Codex adapter does (app-server rate limits, through PV2a's plan reports).
   */
  allowance?: (engineId: string) => EngineAllowance | null;
  /** EH1f: the runtime an engine's SDK needs, fetched inside NVX Ancile (engines/runtime-fetch.ts); null: none. */
  runtime?: (engineId: string) => Promise<EngineRuntime | null>;
  /** GH1d: the saved keys, for "Use my stored key for this tool" (acp/engine-key.ts). Absent: no engine can be given one. */
  keys?: EngineKeySource;
}

/** "dsh 0.2.2-rc.1" or "0.2.2-rc.1 (build)" becomes "0.2.2-rc.1". */
export function parseEngineVersion(text: string): string | null {
  return /(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)/.exec(text)?.[1] ?? null;
}

interface Probe {
  at: number;
  located: Located | null;
  version: string | null;
  /** The Node the package says it needs, when it runs on Node. */
  need: string | null;
  /** The engine runs on Node and none that fits was found. */
  nodeProblem: { need: string; have: string | null } | null;
}

/** a >= b over dotted numbers (a prerelease tag is ignored). */
function atLeast(a: string, b: string): boolean {
  const pa = a.split('-')[0]?.split('.').map(Number) ?? [];
  const pb = b.split('-')[0]?.split('.').map(Number) ?? [];
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x > y;
  }
  return true;
}

/** Does a version satisfy an `engines.node` range? Reads `>=x.y.z`, `^x.y.z` and `||`; a range it cannot read is met. */
export function nodeSatisfies(version: string, range: string): boolean {
  let readable = false;
  for (const alt of range.split('||')) {
    const m = /^\s*(?:>=|\^|~)?\s*v?(\d+(?:\.\d+){0,2})/.exec(alt);
    if (!m?.[1]) continue;
    readable = true;
    if (atLeast(version, m[1])) return true;
  }
  return !readable;
}

/** "24.9" for ">=24.9.0". */
export function nodeWords(range: string): string {
  const m = /(\d+(?:\.\d+){0,2})/.exec(range);
  return (m?.[1] ?? range).replace(/(\.0)+$/, '');
}

export class EngineRegistry {
  private readonly cat: readonly EngineDefinition[];
  private readonly spawner: Spawner;
  private readonly exists: (p: string) => boolean;
  private readonly readText: (p: string) => string;
  private readonly probes = new Map<string, Probe>();
  /** What each engine said about signing in, this run of Core. */
  private readonly signIns = new Map<string, EngineSignIn>();
  /** An engine paused by a protocol fault, with the words to show. */
  private readonly paused = new Map<string, string>();
  /** EH1d: what each engine said about its own rules, its models and the fallback it runs on. */
  private readonly guards = new Map<string, EngineGuards>();
  private readonly models = new Map<string, EngineModel[]>();
  private readonly fallbacks = new Map<string, string>();
  /** EH1f: MCP servers an engine still has on, and what it does with the offer, as the live layer found out. */
  private readonly leftOn = new Map<string, string[]>();
  private readonly mcpNotes = new Map<string, string>();
  private readonly installing = new Set<string>();
  private readonly keyListeners: ((engineId: string) => void)[] = [];
  /** What an installed npm package says its Node must be. */
  private readonly needs = new WeakMap<Located, string | null>();
  /** EH1b: a sign-in running in a terminal tab now, and how the last one ended, by engine. */
  private readonly terminalSignIns = new Map<
    string,
    { current: EngineSignInSession | null; last: EngineSignInSession | null }
  >();

  constructor(private readonly deps: RegistryDeps) {
    this.cat = deps.catalogue ?? CATALOGUE;
    this.spawner = deps.spawn ?? spawnProcess;
    this.exists = deps.exists ?? existsSync;
    this.readText = deps.readText ?? ((p) => readFileSync(p, 'utf8'));
  }

  definitions(): readonly EngineDefinition[] {
    return this.cat;
  }

  definition(id: string): EngineDefinition {
    const d = this.cat.find((x) => x.id === id);
    if (!d) throw engineErrors.unknown(id);
    return d;
  }

  /* ---- finding the program --------------------------------------------------------- */

  /** Ancile's own install folder for an engine. */
  installDir(def: EngineDefinition): string {
    return join(this.deps.dir, def.id);
  }

  /** The program an npm package installs, run with Node: a `.cmd` shim cannot be started without a shell. */
  private fromPackage(pkgDir: string, bin: string): Located | null {
    try {
      const j = JSON.parse(this.readText(join(pkgDir, 'package.json'))) as {
        bin?: string | Record<string, string>;
        engines?: { node?: string };
      };
      const rel = typeof j.bin === 'string' ? j.bin : (j.bin?.[bin] ?? Object.values(j.bin ?? {})[0]);
      if (!rel) return null;
      const entry = join(pkgDir, rel);
      if (!this.exists(entry)) return null;
      // EH1b: a package whose bin is a program of its own (opencode-ai ships an .exe) is started as it is.
      if (!this.isNodeScript(entry)) return { path: entry, cmd: entry, prefix: [] };
      const found: Located = { path: entry, cmd: 'node', prefix: [entry] };
      this.needs.set(found, j.engines?.node ?? null);
      return found;
    } catch {
      return null;
    }
  }

  /** A `.js` (or `.mjs`, `.cjs`) entry, or one whose first line names node. Anything else is a program of its own. */
  private isNodeScript(entry: string): boolean {
    if (/\.(c|m)?js$/i.test(entry)) return true;
    if (/\.(exe|com|bat|cmd)$/i.test(entry)) return false;
    try {
      const head = this.readText(entry).slice(0, 200);
      return !head.startsWith('#!') || /\bnode\b/.test(head.split('\n', 1)[0] ?? '');
    } catch {
      return true;
    }
  }

  locate(def: EngineDefinition): Located | null {
    const over = this.deps.overrides?.[def.id];
    if (over) return over;
    const platform = this.deps.platform ?? process.platform;
    const win = platform === 'win32';
    if (def.install.package) {
      const own = this.fromPackage(
        join(this.installDir(def), 'node_modules', ...def.install.package.split('/')),
        def.install.bin,
      );
      if (own) return own;
    }
    const env = this.deps.env ?? process.env;
    const dirs = (env.PATH ?? env.Path ?? '').split(win ? ';' : ':').filter(Boolean);
    const sep = win ? '\\' : '/';
    for (const d of dirs) {
      const base = `${d.replace(/[\\/]+$/, '')}${sep}${def.install.bin}`;
      if (win) {
        if (this.exists(`${base}.exe`)) return { path: `${base}.exe`, cmd: `${base}.exe`, prefix: [] };
        if (this.exists(`${base}.cmd`) && def.install.package) {
          const via = this.fromPackage(
            join(d, 'node_modules', ...def.install.package.split('/')),
            def.install.bin,
          );
          if (via) return via;
        }
      } else if (this.exists(base)) return { path: base, cmd: base, prefix: [] };
    }
    return null;
  }

  /** How to start the engine's ACP server. Throws the plain error when it may not start. */
  async usable(
    id: string,
    opts: { ignoreSignIn?: boolean } = {},
  ): Promise<{
    def: EngineDefinition;
    cmd: string;
    args: string[];
    /** Variables the engine starts with (its catalogue entry's). */
    env: Record<string, string>;
    /**
     * GH1d: the one variable from the stored key the person chose (empty: none, the default). Kept apart from `env` on
     * purpose: a spawn site of the engine's own process merges it; a terminal tab or a tool command never does.
     */
    keyEnv: Record<string, string>;
    /** EH1b: the allowed login to start a session with, when its maker allows only some; null otherwise. */
    login: AllowedLogin | null;
  }> {
    const def = this.definition(id);
    const card = (await this.cards()).find((c) => c.id === id);
    if (!card) throw engineErrors.unknown(id);
    switch (card.state) {
      case 'against_terms':
        throw engineErrors.againstTerms(def.name, def.maker);
      case 'needs_confirmation':
        throw engineErrors.needsConfirmation(def.name, def.maker);
      case 'not_pinned':
        throw engineErrors.notPinned(def.name);
      case 'not_installed':
        throw engineErrors.notInstalled(def.name, def.command.join(' '));
      case 'needs_node':
        throw engineErrors.needsNode(
          def.name,
          nodeWords(card.requires_node ?? ''),
          this.probes.get(id)?.nodeProblem?.have ?? null,
        );
      case 'wrong_version':
        throw engineErrors.wrongVersion(def.name, card.installed_version, def.pin ?? '');
      case 'signed_out':
        if (opts.ignoreSignIn) break;
        throw engineErrors.signedOut(def.name);
      case 'paused':
        throw engineErrors.protocol(def.name, card.reason ?? 'paused');
      default:
        break;
    }
    const located = this.probes.get(id)?.located ?? this.locate(def);
    if (!located) throw engineErrors.notInstalled(def.name, def.command.join(' '));
    // A maker that allows only some sign-ins: a session starts with an allowed one, unless the person chose Use anyway.
    // GH1d: judged on the environment the engine will really get, which holds no key from Core's shell.
    const keyEnv = await this.keyEnv(id);
    const login = def.terms.login && !card.terms.accepted ? allowedLoginOf(def, this.seenBy(keyEnv)) : null;
    return {
      def,
      cmd: located.cmd,
      args: [...located.prefix, ...def.command.slice(1)],
      env: { ...(def.env ?? {}) },
      keyEnv,
      login,
    };
  }

  /* ---- GH1d: "Use my stored key for this tool" ------------------------------------------- */

  /**
   * The one variable a start of this engine's own process is handed, from the key the person chose; empty when none is
   * (the default). Read now, never cached, and returned only to a spawn site, which passes it as the child's `extra`.
   */
  async keyEnv(
    id: string,
    as?: Pick<EngineDefinition, 'stored_key' | 'stored_keys'>,
  ): Promise<Record<string, string>> {
    // `as`: the engine's fallback program (Codex's codex-acp bridge), which reads the same choice under its own entry.
    const def = as ?? this.definition(id);
    if (!def.stored_key && !def.stored_keys) return {};
    const saved = await this.deps.state.get(id).catch(() => null);
    // GH1f: an engine that uses several providers takes each key chosen, under that provider's own variable.
    if (def.stored_keys) return keysEnvFor(def, saved?.stored_keys, this.deps.keys);
    return keyEnvFor(def, saved?.stored_key ?? null, this.deps.keys);
  }

  /** The environment the engine will get, as far as "is a login set up" is asked: the allow-list, plus its key. */
  private seenBy(keyEnv: Record<string, string>): Record<string, string | undefined> {
    return childEnv(this.env(), { pass: childEnvPass(), extra: keyEnv });
  }

  /** Told when the choice for an engine changes, so an idle engine process that holds the old key is closed. */
  onKeyChange(f: (engineId: string) => void): void {
    this.keyListeners.push(f);
  }

  /**
   * Choose a saved key for this engine, or null to hand it none. Only a key its catalogue entry says fits, and only one
   * that is saved now. The value is not read here: it is read when a process starts.
   */
  async setStoredKey(id: string, key: CredentialId | null): Promise<void> {
    const def = this.definition(id);
    // GH1f: an engine that uses several providers takes a list: one key is a list of one, and null an empty list.
    if (def.stored_keys) return this.setStoredKeys(id, key ? [key] : []);
    if (!def.stored_key) throw engineErrors.keyUnsupported(def.name);
    await checkKeyChoice(def, key ? [key] : [], this.deps.keys);
    await this.deps.state.setKey(id, key);
    // The credential's id ("google"), never its value.
    log.info({ engine: id, key }, 'the person chose a stored key for an engine');
    for (const f of this.keyListeners) f(id);
  }

  /**
   * GH1f: choose saved keys for this engine. An engine that uses several providers (goose, OpenCode) takes any saved key
   * it has a variable for, in the order given; one with a single provider takes one or none. All or nothing: a key that
   * cannot be handed over refuses the whole choice. The values are not read here: they are read when a process starts.
   */
  async setStoredKeys(id: string, keys: readonly CredentialId[]): Promise<void> {
    const def = this.definition(id);
    const list = await checkKeyChoice(def, keys, this.deps.keys);
    if (def.stored_keys) await this.deps.state.setKeys(id, list);
    else await this.deps.state.setKey(id, list[0] ?? null);
    // The credentials' ids ("openrouter"), never their values.
    log.info({ engine: id, keys: list }, 'the person chose stored keys for an engine');
    for (const f of this.keyListeners) f(id);
  }

  private env(): Record<string, string | undefined> {
    return this.deps.env ?? process.env;
  }

  /* ---- the checks ---------------------------------------------------------------- */

  private async probe(def: EngineDefinition, fresh = false): Promise<Probe> {
    const now = (this.deps.now ?? Date.now)();
    const cached = this.probes.get(def.id);
    if (!fresh && cached && now - cached.at < (this.deps.ttlMs ?? 10_000)) return cached;
    let located = this.locate(def);
    let version: string | null = null;
    let need: string | null = null;
    let nodeProblem: Probe['nodeProblem'] = null;
    // An npm package runs on Node: use Ancile's own if it is new enough, else the one on PATH, else say so.
    if (located && this.needs.has(located)) {
      need = this.needs.get(located) ?? def.nodeRange ?? null;
      if (need && !this.deps.off) {
        const chosen = await this.chooseNode(need);
        if (chosen.path) located = { ...located, cmd: chosen.path };
        else nodeProblem = { need, have: chosen.have };
      }
    }
    if (located && !nodeProblem && !this.deps.off) {
      const r: ProcResult = await this.spawner(located.cmd, [...located.prefix, ...def.versionArgs], {
        timeoutMs: 8_000,
      }).catch(() => ({ code: 127, stdout: '', stderr: '', timedOut: false }));
      if (r.code === 0) version = parseEngineVersion(`${r.stdout}\n${r.stderr}`);
    }
    const p = { at: now, located, version, need, nodeProblem };
    this.probes.set(def.id, p);
    return p;
  }

  /** The Node to run an engine on: Ancile's own when it fits, else `node` on PATH, else none. */
  private async chooseNode(need: string): Promise<{ path: string | null; have: string | null }> {
    const own = this.deps.nodeVersion ?? process.versions.node;
    if (nodeSatisfies(own, need)) return { path: this.deps.execPath ?? process.execPath, have: own };
    const env = this.deps.env ?? process.env;
    const win = (this.deps.platform ?? process.platform) === 'win32';
    for (const d of (env.PATH ?? env.Path ?? '').split(win ? ';' : ':').filter(Boolean)) {
      const p = `${d.replace(/[\\/]+$/, '')}${win ? '\\node.exe' : '/node'}`;
      if (!this.exists(p)) continue;
      const r = await this.spawner(p, ['--version'], { timeoutMs: 5_000 }).catch(() => null);
      const v = r && r.code === 0 ? parseEngineVersion(r.stdout) : null;
      if (v && nodeSatisfies(v, need)) return { path: p, have: v };
    }
    return { path: null, have: own };
  }

  /** Forget what was checked, so the next card list looks again (the card's "Check again"). */
  recheck(): void {
    this.probes.clear();
  }

  private async card(
    def: EngineDefinition,
    fresh: boolean,
    usage: Record<string, EngineUsageCount> | null = null,
  ): Promise<EngineCard> {
    const saved = await this.deps.state.get(def.id).catch(() => null);
    const accepted = !!saved?.terms_accepted_at;
    const p = await this.probe(def, fresh);
    const installed = !!p.located && (!!p.version || !!this.deps.off || !!p.nodeProblem);
    const sign_in: EngineSignIn = this.signIns.get(def.id) ?? 'unknown';
    const pause = this.paused.get(def.id) ?? null;

    // A maker that allows some sign-ins and not others: without an allowed one set up, it is against its terms.
    // GH1d: asked of the environment the engine will really get (no key from Core's shell) plus a stored key if chosen.
    const chosenKey = saved?.stored_key ?? null;
    const loginAgainst =
      !!def.terms.login &&
      !accepted &&
      !allowedLoginOf(def, this.seenBy(await keyEnvFor(def, chosenKey, this.deps.keys)));
    const verdict = loginAgainst ? 'against' : def.terms.verdict;
    let state: EngineCard['state'] = 'ready';
    let reason: string | null = null;
    if (loginAgainst) {
      state = 'against_terms';
      reason = `Without a key set up that ${def.maker} allows, ${def.name} signs in with a ${def.maker} login, which ${def.maker}'s terms do not allow other apps to use. It is off.${def.stored_key ? ' Choose a stored key on this card to use it with a key.' : ''}`;
    } else if (verdict === 'against' && !accepted) {
      state = 'against_terms';
      reason = `${def.maker}'s terms do not allow other apps to use ${def.name}. It is off.`;
    } else if (def.terms.verdict === 'unclear' && !accepted) {
      state = 'needs_confirmation';
      reason = `${def.maker}'s terms for ${def.name} are unclear. Confirm once to use it.`;
    } else if (!def.pin) {
      state = 'not_pinned';
      reason = `No pinned version yet. NVX Ancile could not read a version of ${def.name} to pin from its maker, so it does not run.`;
    } else if (!installed) {
      state = 'not_installed';
      reason = this.deps.off ? this.deps.off : `${def.name} is not installed on this computer.`;
    } else if (p.nodeProblem) {
      state = 'needs_node';
      reason = `${def.name} needs Node ${nodeWords(p.nodeProblem.need)} or newer. This computer has ${p.nodeProblem.have ?? 'none that NVX Ancile can find'}. Install a newer Node, then press Check again.`;
    } else if (p.version && p.version !== def.pin) {
      state = 'wrong_version';
      reason = `This computer has ${def.name} ${p.version}. NVX Ancile has tested ${def.pin}.`;
    } else if (sign_in === 'signed_out') {
      state = 'signed_out';
      reason = `${def.name} says it is not signed in.`;
    } else if (pause) {
      state = 'paused';
      reason = pause;
    }
    return {
      id: def.id,
      name: def.name,
      maker: def.maker,
      transport: def.native ? 'native' : 'acp',
      version_pin: def.pin,
      installed,
      installed_version: p.version,
      requires_node: p.need,
      install: {
        method: def.install.method,
        package: def.install.package,
        command: def.command,
        docs_url: def.install.docs_url,
        integrity_checked: def.install.method === 'npm',
      },
      sign_in,
      terms: {
        verdict,
        words: loginAgainst ? (def.terms.login?.against_words ?? def.terms.words) : def.terms.words,
        source_url: loginAgainst
          ? (def.terms.login?.against_url ?? def.terms.source_url)
          : def.terms.source_url,
        accepted,
        checked_on: def.terms.checked_on,
        condition: def.terms.condition ?? null,
        note: def.terms.note ?? null,
        ...(def.terms.interactive_only && { interactive_only: true }),
      },
      capabilities: def.capabilities,
      state,
      reason,
      model_id: `acp/${def.id}`,
      signing_in: this.terminalSignIns.get(def.id)?.current ?? null,
      last_sign_in: this.terminalSignIns.get(def.id)?.last ?? null,
      usage: usage?.[def.id] ?? null,
      allowance: this.deps.allowance?.(def.id) ?? null,
      guards: this.guards.get(def.id) ?? null,
      models: this.models.get(def.id) ?? [],
      fallback: this.fallbacks.get(def.id) ?? null,
      left_on: this.leftOn.get(def.id) ?? [],
      mcp_note: this.mcpNotes.get(def.id) ?? null,
      runtime: (await this.deps.runtime?.(def.id).catch(() => null)) ?? null,
      stored_key: await storedKeyView(def, chosenKey, this.deps.keys),
      stored_keys: await storedKeysView(def, saved?.stored_keys, this.deps.keys),
    };
  }

  /* ---- EH1b: a sign-in running in a terminal tab ------------------------------------------ */

  /** The sign-in running in a terminal tab for this engine, if one is. */
  signInSession(id: string): EngineSignInSession | null {
    return this.terminalSignIns.get(id)?.current ?? null;
  }

  lastSignInSession(id: string): EngineSignInSession | null {
    return this.terminalSignIns.get(id)?.last ?? null;
  }

  /** Note where a sign-in in a terminal tab stands: running, or how it ended. */
  trackSignIn(id: string, s: EngineSignInSession): void {
    const was = this.terminalSignIns.get(id) ?? { current: null, last: null };
    if (s.state === 'running') this.terminalSignIns.set(id, { current: s, last: was.last });
    else this.terminalSignIns.set(id, { current: null, last: s });
  }

  /** Every card. `usage` adds Ancile's own count of each engine's turns (one ledger read): only the views ask. */
  async cards(fresh = false, opts: { usage?: boolean } = {}): Promise<EngineCard[]> {
    const usage = opts.usage && this.deps.usage ? await this.deps.usage().catch(() => null) : null;
    return Promise.all(this.cat.map((d) => this.card(d, fresh, usage)));
  }

  /* ---- what the engine told us ---------------------------------------------------- */

  noteSignIn(id: string, v: EngineSignIn): void {
    this.signIns.set(id, v);
  }

  /** An engine whose protocol did not match is paused until it is rechecked. */
  pause(id: string, why: string): void {
    this.paused.set(id, why);
  }

  resume(id: string): void {
    this.paused.delete(id);
  }

  /** EH1d: who decides the engine's actions and its own rules and hooks, as the engine reported them. */
  noteGuards(id: string, g: EngineGuards): void {
    this.guards.set(id, g);
  }

  /** EH1d (MD3): the models the engine itself lists, billed as it is signed in; replaces the earlier list. */
  noteModels(id: string, models: EngineModel[]): void {
    this.models.set(id, models.slice(0, 60));
  }

  /** EH1f: the MCP servers an engine still has on in any thread, by name (empty: none). */
  noteLeftOn(id: string, servers: string[]): void {
    if (servers.length) this.leftOn.set(id, servers.slice(0, 50));
    else this.leftOn.delete(id);
  }

  /** EH1f: what the engine does with NVX Ancile's MCP offer, when it is not the whole story; null: nothing to say. */
  noteMcp(id: string, note: string | null): void {
    if (note) this.mcpNotes.set(id, note);
    else this.mcpNotes.delete(id);
  }

  /** EH1d: the engine runs on its fallback (a plain note), or null when it is back on its own adapter. */
  noteFallback(id: string, note: string | null): void {
    if (note) this.fallbacks.set(id, note);
    else this.fallbacks.delete(id);
  }

  /**
   * EH1d: how to start the engine's fallback (Codex's codex-acp bridge), when it has one and it is on this computer;
   * null otherwise. Its own pin is not probed: the bridge only runs when the native adapter cannot.
   */
  fallbackUsable(
    id: string,
  ): { def: EngineDefinition; cmd: string; args: string[]; env: Record<string, string> } | null {
    const fb = this.definition(id).fallback;
    if (!fb) return null;
    const located = this.locate(fb);
    if (!located) return null;
    return {
      def: fb,
      cmd: located.cmd,
      args: [...located.prefix, ...fb.command.slice(1)],
      env: { ...(fb.env ?? {}) },
    };
  }

  /** EH1d: the fallback note in force, if any. */
  fallbackOf(id: string): string | null {
    return this.fallbacks.get(id) ?? null;
  }

  /* ---- the person's choices -------------------------------------------------------- */

  /** "Use anyway" (against) or the one-time confirmation (unclear). The vendor's words are kept with the choice. */
  async acceptTerms(id: string): Promise<void> {
    const def = this.definition(id);
    // EH1b: a maker that allows only some sign-ins: Use anyway is for the one its terms do not allow.
    if (def.terms.login) {
      await this.deps.state.acceptTerms(id, def.terms.login.against_words);
      log.info({ engine: id, verdict: 'against' }, 'the person accepted an engine terms warning');
      return;
    }
    if (def.terms.verdict === 'allowed' || def.terms.verdict === 'conditions') return;
    await this.deps.state.acceptTerms(id, def.terms.words);
    log.info({ engine: id, verdict: def.terms.verdict }, 'the person accepted an engine terms warning');
  }

  /* ---- install ------------------------------------------------------------------------ */

  private npm(): { cmd: string; prefix: string[] } {
    const dir = dirname(process.execPath);
    for (const p of [
      join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
      join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    ])
      if (this.exists(p)) return { cmd: process.execPath, prefix: [p] };
    return { cmd: 'npm', prefix: [] };
  }

  /** Install at the pinned version by the maker's own method. */
  async install(id: string): Promise<EngineInstallResult> {
    const def = this.definition(id);
    if (!def.pin) throw engineErrors.notPinned(def.name);
    if (def.install.method !== 'npm' || !def.install.package)
      throw engineErrors.installFailed(
        def.name,
        `${def.name} is installed by its maker: see ${def.install.docs_url}`,
      );
    if (this.installing.has(id))
      return { installed_version: null, note: `${def.name} is already installing.` };
    this.installing.add(id);
    try {
      const spec = `${def.install.package}@${def.pin}`;
      const { cmd, prefix } = this.npm();
      // What the registry publishes for this exact version: the hash the download must match.
      const want = await this.spawner(cmd, [...prefix, 'view', spec, 'dist.integrity'], {
        timeoutMs: 60_000,
      });
      const integrity = want.code === 0 ? want.stdout.trim().split(/\s+/).pop() : null;
      if (!integrity || !/^sha\d+-/.test(integrity))
        throw engineErrors.installFailed(def.name, `The registry did not publish a hash for ${spec}.`);
      // EH1b: the hash recorded with the pin. A registry that now publishes another is refused before anything downloads.
      if (def.integrity && integrity !== def.integrity)
        throw engineErrors.installFailed(
          def.name,
          `The registry's hash for ${spec} is not the one NVX Ancile recorded when it pinned this version, so nothing was installed.`,
        );
      const dir = this.installDir(def);
      const r = await this.spawner(
        cmd,
        [
          ...prefix,
          'install',
          '--prefix',
          dir,
          '--ignore-scripts',
          '--no-audit',
          '--no-fund',
          '--no-save',
          spec,
        ],
        { timeoutMs: 10 * 60_000, env: { npm_config_loglevel: 'error' } },
      );
      if (r.code !== 0)
        throw engineErrors.installFailed(
          def.name,
          (r.stderr || r.stdout).trim().split(/\r?\n/).slice(-3).join(' '),
        );
      // The hash npm recorded for what it unpacked must be the one the registry published.
      const got = this.recordedIntegrity(dir, def.install.package);
      if (got !== integrity) {
        throw engineErrors.installFailed(
          def.name,
          "The downloaded files did not match the maker's published hash, so they were not used.",
        );
      }
      this.recheck();
      const p = await this.probe(def, true);
      if (p.version) await this.deps.state.setInstalled(id, p.version).catch(() => undefined);
      return {
        installed_version: p.version,
        note: `${def.name} ${p.version ?? def.pin} is installed. Its download matched the hash ${def.install.method === 'npm' ? 'npm publishes' : 'the maker publishes'}.`,
      };
    } catch (e) {
      if ((e as AncileError).code) throw e;
      throw engineErrors.installFailed(def.name, (e as Error).message);
    } finally {
      this.installing.delete(id);
    }
  }

  private recordedIntegrity(dir: string, pkg: string): string | null {
    try {
      const lock = JSON.parse(this.readText(join(dir, 'node_modules', '.package-lock.json'))) as {
        packages?: Record<string, { integrity?: string }>;
      };
      return lock.packages?.[`node_modules/${pkg}`]?.integrity ?? null;
    } catch {
      return null;
    }
  }
}
