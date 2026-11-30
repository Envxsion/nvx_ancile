/**
 * ------------------------------------------------------------------
 *  Title    |  MCP servers found in Codex, GitHub Copilot and Cursor
 *  Ref      |  EH1e · claudecode/mcp-list.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Show the MCP servers you already set up in other apps,
 *           |  so one can be used in NVX Ancile's pool (import.ts).
 *           |  Listing is read-only and shows names, where each is set
 *           |  up and which of its values look secret (their names).
 *  How      |  Codex: its own report first (`mcpServerStatus/list`,
 *           |  asked of a short-lived app-server, with `codexHome`
 *           |  from its `initialize` reply so CODEX_HOME is honoured),
 *           |  then the TOML files: <codexHome>/config.toml and, for a
 *           |  folder Codex trusts (`projects."<folder>".trust_level`),
 *           |  <folder>/.codex/config.toml. An untrusted folder's file
 *           |  is skipped, as Codex skips it (and Ancile starts its own
 *           |  Codex threads with the folder marked untrusted).
 *           |  Copilot: <copilot home>/mcp-config.json. Cursor:
 *           |  ~/.cursor/mcp.json and <folder>/.cursor/mcp.json.
 *           |  Plugin servers and Codex's built-in codex_apps are
 *           |  listed but cannot be copied (they belong to the app).
 *  Note     |  `readServer` is the only place that reads a server's
 *           |  command, arguments and values, and only for an import
 *           |  the person asked for. Nothing here ever writes to
 *           |  another app's files, logs a value, or returns a value
 *           |  to the Cockpit. Tests give `home` a fixture folder.
 * ------------------------------------------------------------------
 */

import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { DetectedMcpServer, McpDetection, McpOtherApp } from '@nvx/contracts';
import { parse as parseToml } from 'smol-toml';
import { logFor } from '../obs/logger';
import { redactText } from '../obs/redact';

const log = logFor('mcp-detect');

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_SERVERS = 200;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
const strs = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
const pairs = (v: unknown): Record<string, string> => {
  const out: Record<string, string> = {};
  if (isObj(v)) for (const [k, x] of Object.entries(v)) if (typeof x === 'string') out[k] = x;
  return out;
};

const SECRET_NAME =
  /token|secret|password|passwd|api[-_]?key|apikey|auth|bearer|credential|cookie|signature|private/i;
/** A value that is secret by its name or by its shape. */
export const valueLooksSecret = (key: string, value: string) =>
  SECRET_NAME.test(key) || redactText(value) !== value;

/** One server as an app keeps it. Values are here only while an import reads them. */
export interface RawServer {
  app: McpOtherApp;
  name: string;
  from: 'user' | 'project';
  transport: 'stdio' | 'http' | 'sse';
  command: string | null;
  args: string[];
  url: string | null;
  /** Environment (stdio). */
  env: Record<string, string>;
  /** Headers (http, sse). */
  headers: Record<string, string>;
  /** The app signs this server in itself (OAuth): it cannot be copied. */
  oauth: boolean;
  /** Names the app passes through from its own environment: no value to copy. */
  passThrough: string[];
  enabled: boolean;
}

/** What detection knows from an app's own report. */
export interface StatusServer {
  name: string;
  status: string | null;
  tools: number | null;
  plugin: boolean;
  httpOrigin: string | null;
}

export interface DetectDeps {
  /** The person's home folder (a fixture folder in tests). */
  home: string;
  /** Environment names that move an app's home (CODEX_HOME, COPILOT_HOME). */
  env?: Record<string, string | undefined>;
  /** Folders NVX Ancile knows the person works in, for project files. */
  folders?: () => Promise<string[]>;
  /** Codex's own report: `codexHome` from initialize and the `mcpServerStatus/list` reply. Null when Codex cannot be asked. */
  codexStatus?: () => Promise<{ codexHome: string | null; list: unknown } | null>;
  /** Names already copied into NVX Ancile: `<app>:<name>`. */
  imported?: () => Promise<Set<string>>;
  /** For tests; reads a text file, or null when it is not there or too big. */
  readText?: (path: string) => Promise<string | null>;
  now?: () => number;
}

/** Codex's own report is reused for this long, so listing does not start a Codex for every look. */
export const CODEX_STATUS_FRESH_MS = 60_000;

async function defaultRead(path: string): Promise<string | null> {
  try {
    const s = await stat(path);
    if (!s.isFile() || s.size > MAX_FILE_BYTES) return null;
    return await readFile(path, 'utf8');
  } catch {
    return null;
  }
}

const samePath = (a: string, b: string) =>
  a.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() ===
  b.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

/* ---- Parsing each app's files ----------------------------------------------------------- */

function codexServers(toml: unknown, from: 'user' | 'project'): RawServer[] {
  if (!isObj(toml) || !isObj(toml.mcp_servers)) return [];
  const out: RawServer[] = [];
  for (const [name, v] of Object.entries(toml.mcp_servers).slice(0, MAX_SERVERS)) {
    if (!isObj(v)) continue;
    const command = str(v.command);
    const url = str(v.url);
    if (!command && !url) continue;
    const headers = { ...pairs(v.http_headers) };
    const bearer = str(v.bearer_token);
    if (bearer) headers.Authorization = `Bearer ${bearer}`;
    const oauth = isObj(v.oauth) || v.auth === 'oauth' || v.auth === 'chatgpt' || v.auth === 'ema_auth';
    out.push({
      app: 'codex',
      name,
      from,
      transport: command ? 'stdio' : 'http',
      command,
      args: strs(v.args),
      url: command ? null : url,
      env: pairs(v.env),
      headers,
      oauth,
      passThrough: [
        ...strs(v.env_vars),
        ...(str(v.bearer_token_env_var) ? [str(v.bearer_token_env_var) as string] : []),
        ...Object.values(pairs(v.env_http_headers)),
      ],
      enabled: v.enabled !== false,
    });
  }
  return out;
}

/** Copilot CLI and Cursor both keep `{ mcpServers: { name: { command | url, ... } } }` in JSON. */
function jsonServers(app: 'copilot' | 'cursor', json: unknown, from: 'user' | 'project'): RawServer[] {
  const list = isObj(json)
    ? isObj(json.mcpServers)
      ? json.mcpServers
      : isObj(json.servers)
        ? json.servers
        : null
    : null;
  if (!list) return [];
  const out: RawServer[] = [];
  for (const [name, v] of Object.entries(list).slice(0, MAX_SERVERS)) {
    if (!isObj(v)) continue;
    const command = str(v.command);
    const url = str(v.url) ?? str(v.serverUrl);
    if (!command && !url) continue;
    const t = typeof v.type === 'string' ? v.type.toLowerCase() : '';
    out.push({
      app,
      name,
      from,
      transport: command ? 'stdio' : t === 'sse' ? 'sse' : 'http',
      command,
      args: strs(v.args),
      url: command ? null : url,
      env: pairs(v.env),
      headers: pairs(v.headers),
      oauth: false,
      passThrough: [],
      enabled: v.disabled !== true,
    });
  }
  return out;
}

/* ---- Where each app keeps its files -------------------------------------------------------- */

interface Source {
  path: string;
  from: 'user' | 'project';
  parse: (text: string) => RawServer[];
  /** A project file loads only when the app trusts the folder. */
  folder?: string;
}

function parseJsonOf(app: 'copilot' | 'cursor', from: 'user' | 'project') {
  return (text: string) => {
    try {
      return jsonServers(app, JSON.parse(text), from);
    } catch {
      return [];
    }
  };
}

export class McpDetector {
  private readonly read: (p: string) => Promise<string | null>;
  /** Codex's home as its last report said it. */
  private codexHome: string | null = null;
  private codexReport: { at: number; value: { codexHome: string | null; list: unknown } | null } | null =
    null;

  constructor(private readonly deps: DetectDeps) {
    this.read = deps.readText ?? defaultRead;
  }

  private env(n: string): string | undefined {
    return (this.deps.env ?? process.env)[n];
  }

  /** Every file's servers for an app, with the files that were skipped. */
  private async filesFor(
    app: McpOtherApp,
    codexHome: string | null,
  ): Promise<{ servers: RawServer[]; skipped: number; foundAny: boolean }> {
    const folders = (await this.deps.folders?.().catch(() => [])) ?? [];
    const out: RawServer[] = [];
    let skipped = 0;
    let foundAny = false;
    const add = (list: RawServer[]) => {
      for (const s of list) if (!out.some((x) => x.name === s.name)) out.push(s);
    };

    if (app === 'codex') {
      const home = codexHome ?? this.env('CODEX_HOME') ?? join(this.deps.home, '.codex');
      const text = await this.read(join(home, 'config.toml'));
      let toml: unknown = null;
      if (text !== null) {
        foundAny = true;
        try {
          toml = parseToml(text);
        } catch (err) {
          log.info({ err: (err as Error).message }, 'Codex config.toml could not be parsed');
        }
        add(codexServers(toml, 'user'));
      }
      const trust = isObj(toml) && isObj(toml.projects) ? toml.projects : {};
      for (const f of folders.slice(0, 50)) {
        const entry = Object.entries(trust).find(([p]) => samePath(p, f))?.[1];
        const projText = await this.read(join(f, '.codex', 'config.toml'));
        if (projText === null) continue;
        foundAny = true;
        if (!isObj(entry) || entry.trust_level !== 'trusted') {
          skipped++;
          continue;
        }
        try {
          add(codexServers(parseToml(projText), 'project'));
        } catch {
          // an unreadable project file: nothing to add
        }
      }
      return { servers: out, skipped, foundAny };
    }

    const sources: Source[] =
      app === 'copilot'
        ? [
            {
              path: join(this.env('COPILOT_HOME') ?? join(this.deps.home, '.copilot'), 'mcp-config.json'),
              from: 'user',
              parse: parseJsonOf('copilot', 'user'),
            },
          ]
        : [
            {
              path: join(this.deps.home, '.cursor', 'mcp.json'),
              from: 'user',
              parse: parseJsonOf('cursor', 'user'),
            },
            ...folders.slice(0, 50).map(
              (f): Source => ({
                path: join(f, '.cursor', 'mcp.json'),
                from: 'project',
                parse: parseJsonOf('cursor', 'project'),
                folder: f,
              }),
            ),
          ];
    for (const s of sources) {
      const text = await this.read(s.path);
      if (text === null) continue;
      foundAny = true;
      add(s.parse(text));
    }
    return { servers: out, skipped, foundAny };
  }

  /** The servers in an app's files, with their values, for an import the person asked for. */
  async readServer(app: McpOtherApp, name: string): Promise<RawServer | null> {
    const { servers } = await this.filesFor(app, this.codexHome);
    return servers.find((s) => s.name === name) ?? null;
  }

  /** Codex's own report, asked at most once a minute. */
  private async askCodex(): Promise<{ codexHome: string | null; list: unknown } | null> {
    const now = (this.deps.now ?? Date.now)();
    if (this.codexReport && now - this.codexReport.at < CODEX_STATUS_FRESH_MS) return this.codexReport.value;
    const value = (await this.deps.codexStatus?.().catch(() => null)) ?? null;
    this.codexReport = { at: now, value };
    return value;
  }

  /**
   * One app's servers. `ask: false` reads files only (cheap: it does not start Codex); the default asks Codex
   * for its own report first.
   */
  async detect(app: McpOtherApp, opts: { ask?: boolean } = {}): Promise<McpDetection> {
    const imported = (await this.deps.imported?.().catch(() => new Set<string>())) ?? new Set<string>();
    let status: { codexHome: string | null; list: unknown } | null = null;
    if (app === 'codex' && opts.ask !== false) status = await this.askCodex();
    if (status?.codexHome) this.codexHome = status.codexHome;
    const reported = app === 'codex' && status ? statusFrom(status.list) : null;
    const files = await this.filesFor(app, status?.codexHome ?? null);

    const toDetected = (s: RawServer, st?: StatusServer): DetectedMcpServer => {
      const secret = [
        ...Object.entries(s.transport === 'stdio' ? s.env : s.headers)
          .filter(([k, v]) => valueLooksSecret(k, v))
          .map(([k]) => k),
      ];
      const note = s.oauth
        ? 'It signs in through its own app (OAuth), which NVX Ancile cannot do for another app’s server yet.'
        : s.passThrough.length
          ? `It reads ${s.passThrough.join(', ')} from the app's environment; type a value in its settings after copying.`
          : s.from === 'project'
            ? 'Set up in a project folder the app trusts.'
            : null;
      return {
        app,
        name: s.name,
        from: st ? 'status' : s.from,
        transport: s.transport,
        status: st?.status ?? (s.enabled ? null : 'disabled'),
        tools: st?.tools ?? null,
        secret_keys: secret,
        imported: imported.has(`${app}:${s.name}`),
        copyable: !s.oauth,
        note,
      };
    };

    const out: DetectedMcpServer[] = [];
    if (reported) {
      for (const st of reported) {
        const file = files.servers.find((f) => f.name === st.name);
        if (file) {
          out.push(toDetected(file, st));
          continue;
        }
        const builtin = st.name === 'codex_apps';
        out.push({
          app,
          name: st.name,
          from: builtin ? 'builtin' : st.plugin ? 'plugin' : 'status',
          transport: st.httpOrigin ? 'http' : null,
          status: st.status,
          tools: st.tools,
          secret_keys: [],
          imported: imported.has(`${app}:${st.name}`),
          copyable: false,
          note: builtin
            ? 'Codex’s own connectors. They belong to your ChatGPT account and cannot be copied.'
            : st.plugin
              ? 'A Codex plugin provides this server. It cannot be copied.'
              : 'Codex did not say how it starts, so it cannot be copied.',
        });
      }
      // Files hold servers the report may not show (switched off): list them too.
      for (const f of files.servers) if (!out.some((o) => o.name === f.name)) out.push(toDetected(f));
    } else for (const f of files.servers) out.push(toDetected(f));

    const via = reported ? 'status' : files.servers.length || files.foundAny ? 'config' : null;
    const notes: string[] = [];
    if (app === 'codex' && !reported && files.foundAny)
      notes.push('Codex did not answer, so only its config files were read.');
    if (files.skipped)
      notes.push(
        `${files.skipped} project ${files.skipped === 1 ? 'file was' : 'files were'} left out because Codex does not trust that folder. NVX Ancile starts its own Codex threads with the folder untrusted too.`,
      );
    return {
      app,
      found: reported !== null || files.foundAny,
      via,
      servers: out.slice(0, MAX_SERVERS),
      note: notes.length ? notes.join(' ') : null,
    };
  }

  async detectAll(opts: { ask?: boolean } = {}): Promise<McpDetection[]> {
    return Promise.all((['codex', 'copilot', 'cursor'] as const).map((a) => this.detect(a, opts)));
  }
}

/**
 * Codex's `mcpServerStatus/list` reply as the pinned schema defines it (EH1f): `data` is the list; each entry has a
 * `name`, a `runtimeStatus`, `tools` (an object keyed by tool name), a `pluginId` and a `httpOrigin`.
 */
export function statusFrom(list: unknown): StatusServer[] {
  const arr = isObj(list) && Array.isArray(list.data) ? list.data : undefined;
  if (!arr) return [];
  const out: StatusServer[] = [];
  for (const s of arr.slice(0, MAX_SERVERS)) {
    if (!isObj(s) || typeof s.name !== 'string' || !s.name || out.some((x) => x.name === s.name)) continue;
    out.push({
      name: s.name,
      status: str(s.runtimeStatus),
      tools: isObj(s.tools) ? Object.keys(s.tools).length : null,
      plugin: typeof s.pluginId === 'string' && s.pluginId.length > 0,
      httpOrigin: str(s.httpOrigin),
    });
  }
  return out;
}
