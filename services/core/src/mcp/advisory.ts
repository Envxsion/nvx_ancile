/**
 * ------------------------------------------------------------------
 *  Title    |  Advisory check of an npx or uvx package
 *  Ref      |  EH1e · docs/plugins.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A server started with npx or uvx runs code downloaded
 *           |  at that moment. Before its first use, NVX Ancile asks a
 *           |  public advisory source whether the package is reported
 *           |  as malware. The answer is advisory: it warns and is
 *           |  recorded, it does not block on its own.
 *  How      |  `packageOf` reads the package out of the command line
 *           |  (npx, bunx, pnpm dlx, yarn dlx, uvx, uv tool run, pipx
 *           |  run). The question goes to OSV (api.osv.dev, a public
 *           |  database that includes the OpenSSF malicious-package
 *           |  reports) through @nvx/resilience: a deadline and one
 *           |  retry. Only the package name and version leave the
 *           |  computer. A reply that names a malware report is a
 *           |  warning; other vulnerabilities are ignored (they are
 *           |  not what this asks). When the source cannot be reached
 *           |  the result is "not checked", said so, never "clear".
 *           |  Results are kept in the settings key `mcp.advisory`, by
 *           |  server, and reused for a day.
 *  Note     |  A package that is not from npm or PyPI (a URL, a git
 *           |  address, a path) is "not checked" with that reason.
 * ------------------------------------------------------------------
 */

import type { McpAdvisory } from '@nvx/contracts';
import { retry } from '@nvx/resilience';
import { logFor } from '../obs/logger';
import type { SettingsStore } from '../settings';

const log = logFor('mcp-advisory');

export const MCP_ADVISORY_SETTING = 'mcp.advisory';
export const OSV_URL = 'https://api.osv.dev/v1/query';
export const OSV_SOURCE = 'OSV (api.osv.dev)';
/** A recorded answer is reused for this long; "not checked" is asked again sooner. */
export const ADVISORY_FRESH_MS = 24 * 60 * 60_000;
export const ADVISORY_RETRY_MS = 10 * 60_000;
const TIMEOUT_MS = 6_000;

export interface PackageRef {
  ecosystem: 'npm' | 'PyPI';
  name: string;
  version: string | null;
  /** As written ("@scope/pkg@1.2.3"). */
  label: string;
}

/** The part of a server's spec the check reads. */
export interface CommandSpec {
  name: string;
  transport: 'stdio' | 'http' | 'sse';
  command?: string;
  args?: string[];
}

const base = (cmd: string) =>
  (cmd.split(/[\\/]/).pop() ?? cmd).toLowerCase().replace(/\.(cmd|exe|bat|ps1)$/, '');

const NPM_VALUE_FLAGS = new Set(['-c', '--call', '--prefix', '--registry', '--cache', '--userconfig']);
const UV_VALUE_FLAGS = new Set([
  '--with',
  '--with-requirements',
  '--python',
  '-p',
  '--index',
  '--index-url',
  '--extra-index-url',
  '--default-index',
  '--directory',
  '--project',
  '--env-file',
  '--with-editable',
  '--constraints',
  '--overrides',
]);

const NOT_REGISTRY = /^(https?:|git\+|git:|ssh:|file:|github:|\.{1,2}[\\/]|[\\/~]|[A-Za-z]:[\\/])/;
const isRegistrySpec = (s: string) => !NOT_REGISTRY.test(s) && !s.endsWith('.tgz') && !s.endsWith('.whl');

function npmRef(spec: string): PackageRef | null {
  if (!isRegistrySpec(spec)) return null;
  const at = spec.startsWith('@') ? spec.indexOf('@', 1) : spec.indexOf('@');
  const name = at > 0 ? spec.slice(0, at) : spec;
  const v = at > 0 ? spec.slice(at + 1) : '';
  // A tag (latest, next) or a range is not one version.
  const version = /^\d+\.\d+\.\d+([-+][0-9A-Za-z.+-]*)?$/.test(v) ? v : null;
  if (!/^(@[a-z0-9~][a-z0-9-._~]*\/)?[a-z0-9~][a-z0-9-._~]*$/i.test(name)) return null;
  return { ecosystem: 'npm', name, version, label: spec };
}

function pypiRef(spec: string): PackageRef | null {
  if (!isRegistrySpec(spec)) return null;
  const m =
    /^([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?(?:(?:==|@)([0-9][0-9A-Za-z.+!_-]*))?(?:[<>=!~].*)?$/.exec(
      spec,
    );
  if (!m) return null;
  return {
    ecosystem: 'PyPI',
    name: (m[1] as string).toLowerCase().replace(/[._]+/g, '-'),
    version: m[2] ?? null,
    label: spec,
  };
}

/**
 * The package a stdio server downloads and runs. null: it starts something else (nothing to check).
 * 'other': it is launched by npx or uvx but the package is not a plain registry name.
 */
export function packageOf(spec: Omit<CommandSpec, 'name'>): PackageRef | 'other' | null {
  if (spec.transport !== 'stdio' || !spec.command) return null;
  const cmd = base(spec.command);
  let args = spec.args ?? [];
  let eco: 'npm' | 'PyPI';
  if (cmd === 'npx' || cmd === 'bunx') eco = 'npm';
  else if ((cmd === 'pnpm' || cmd === 'yarn') && args[0] === 'dlx') {
    eco = 'npm';
    args = args.slice(1);
  } else if (cmd === 'uvx') eco = 'PyPI';
  else if (cmd === 'uv' && args[0] === 'tool' && args[1] === 'run') {
    eco = 'PyPI';
    args = args.slice(2);
  } else if (cmd === 'pipx' && args[0] === 'run') {
    eco = 'PyPI';
    args = args.slice(1);
  } else return null;

  const valueFlags = eco === 'npm' ? NPM_VALUE_FLAGS : UV_VALUE_FLAGS;
  const own = eco === 'npm' ? ['-p', '--package'] : ['--from'];
  let explicit: string | null = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (a === '--') continue;
    if (own.includes(a)) {
      explicit ??= args[i + 1] ?? null;
      i++;
      continue;
    }
    const eq = own.find((f) => a.startsWith(`${f}=`));
    if (eq) {
      explicit ??= a.slice(eq.length + 1);
      continue;
    }
    if (valueFlags.has(a)) {
      i++;
      continue;
    }
    if (a.startsWith('-')) continue;
    explicit ??= a;
    break;
  }
  if (!explicit) return 'other';
  return (eco === 'npm' ? npmRef(explicit) : pypiRef(explicit)) ?? 'other';
}

interface OsvVuln {
  id?: unknown;
  summary?: unknown;
}

const isMalware = (v: OsvVuln) =>
  (typeof v.id === 'string' && v.id.startsWith('MAL-')) ||
  /malicious|malware/i.test(typeof v.summary === 'string' ? v.summary : '');

export interface AdvisoryDeps {
  settings: SettingsStore;
  /** For tests: recorded replies. */
  fetch?: typeof fetch;
  now?: () => number;
}

type Stored = Record<string, { label: string; advisory: McpAdvisory }>;

export class McpAdvisories {
  private cache: Stored | null = null;
  private readonly now: () => number;
  private readonly doFetch: typeof fetch;

  constructor(private readonly deps: AdvisoryDeps) {
    this.now = deps.now ?? Date.now;
    this.doFetch = deps.fetch ?? fetch;
  }

  private async load(): Promise<Stored> {
    if (!this.cache) {
      const v = await this.deps.settings.get<Stored>(MCP_ADVISORY_SETTING).catch(() => undefined);
      this.cache = v && typeof v === 'object' ? { ...v } : {};
    }
    return this.cache;
  }

  private async put(server: string, label: string, advisory: McpAdvisory): Promise<void> {
    const all = await this.load();
    all[server] = { label, advisory };
    await this.deps.settings.set(MCP_ADVISORY_SETTING, all).catch(() => undefined);
  }

  /** What was recorded for a server, or null (it has no package, or was never checked). */
  async forServer(server: string): Promise<McpAdvisory | null> {
    return (await this.load())[server]?.advisory ?? null;
  }

  async forget(server: string): Promise<void> {
    const all = await this.load();
    if (!(server in all)) return;
    delete all[server];
    await this.deps.settings.set(MCP_ADVISORY_SETTING, all).catch(() => undefined);
  }

  /** Ask the advisory source about one package. Never throws: a failure is "not checked". */
  async check(ref: PackageRef): Promise<McpAdvisory> {
    const at = new Date(this.now()).toISOString();
    const out = (o: Partial<McpAdvisory> & Pick<McpAdvisory, 'state'>): McpAdvisory => ({
      package: ref.label,
      ecosystem: ref.ecosystem,
      source: null,
      items: [],
      checked_at: at,
      note: null,
      ...o,
    });
    try {
      const json = await retry(
        async () => {
          const res = await this.doFetch(OSV_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({
              package: { name: ref.name, ecosystem: ref.ecosystem },
              ...(ref.version && { version: ref.version }),
            }),
            signal: AbortSignal.timeout(TIMEOUT_MS),
          });
          if (!res.ok) throw new Error(`The advisory source answered ${res.status}`);
          return (await res.json()) as { vulns?: unknown };
        },
        { maxAttempts: 2, baseMs: 300 },
      );
      const vulns = Array.isArray(json?.vulns) ? (json.vulns as OsvVuln[]) : [];
      const items = vulns.filter(isMalware).map((v) => ({
        id: typeof v.id === 'string' ? v.id : 'unknown',
        summary:
          typeof v.summary === 'string' && v.summary ? v.summary.slice(0, 200) : 'Reported as malicious',
        malware: true,
      }));
      return items.length
        ? out({ state: 'warning', source: OSV_SOURCE, items: items.slice(0, 5) })
        : out({ state: 'clear', source: OSV_SOURCE });
    } catch (err) {
      log.info({ package: ref.label, err: (err as Error).message }, 'the advisory source did not answer');
      return out({
        state: 'not_checked',
        note: 'The advisory source did not answer, so this package was not checked.',
      });
    }
  }

  /**
   * Before a server connects: look at the package it starts and record the answer. A recent answer is
   * reused. Never blocks and never throws.
   */
  async beforeConnect(spec: CommandSpec): Promise<void> {
    try {
      const ref = packageOf(spec);
      if (ref === null) {
        // It started something else, or changed to it: an old record no longer applies.
        await this.forget(spec.name);
        return;
      }
      if (ref === 'other') {
        const label = `${spec.command ?? ''} ${(spec.args ?? []).join(' ')}`.trim().slice(0, 120);
        await this.put(spec.name, label, {
          state: 'not_checked',
          package: label,
          ecosystem: 'npm',
          source: null,
          items: [],
          checked_at: new Date(this.now()).toISOString(),
          note: 'This package is not from a public registry, so it was not checked.',
        });
        return;
      }
      const prev = (await this.load())[spec.name];
      if (prev && prev.label === ref.label) {
        const age = this.now() - Date.parse(prev.advisory.checked_at);
        if (age < (prev.advisory.state === 'not_checked' ? ADVISORY_RETRY_MS : ADVISORY_FRESH_MS)) return;
      }
      const advisory = await this.check(ref);
      await this.put(spec.name, ref.label, advisory);
      if (advisory.state === 'warning')
        log.warn(
          { server: spec.name, package: ref.label, ids: advisory.items.map((i) => i.id) },
          'an advisory names the package this MCP server starts',
        );
    } catch (err) {
      log.info({ server: spec.name, err: (err as Error).message }, 'the advisory check was skipped');
    }
  }
}
