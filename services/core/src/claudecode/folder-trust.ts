/**
 * ------------------------------------------------------------------
 *  Title    |  Claude Code: trust for a folder's own settings
 *  Ref      |  DESIGN.md §5.14 · docs/claude-code.md (Folder trust) ·
 *           |  FB review A4 (S1)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A folder's .claude/settings.json, .claude/settings.local
 *           |  .json and .mcp.json are the folder's author's code: a
 *           |  hook runs a command (or posts to a URL) on an event, a
 *           |  stdio MCP server is a command, and a helper such as
 *           |  apiKeyHelper is a command. The Agent SDK loads them when
 *           |  'project' and 'local' are among the setting sources, and
 *           |  runs them outside NVX Ancile's gate. So a session loads
 *           |  only the person's user settings, with strict MCP (no
 *           |  .mcp.json server), until the person has seen what the
 *           |  folder wants to run and trusted it once. The trust is
 *           |  pinned by a hash of those files; a change asks again.
 *  How      |  read(cwd) reads the three files (absent ones are left
 *           |  out), lists the hooks, servers, helpers, env names and
 *           |  plugins they would bring, and hashes the raw text. A
 *           |  folder with none of the files wants nothing, so project
 *           |  settings (CLAUDE.md, skills) load as before. Records are
 *           |  in the settings store under claude_code.folder_trust,
 *           |  keyed by the folder in the gate's form (lower case on
 *           |  Windows): hashes and dates only. sourcesFor() gives the
 *           |  setting_sources and strict_mcp a session opens with
 *           |  (live.ts ensureHandle).
 *           |  GH1e: "Don't ask again for this folder" (dismiss) is
 *           |  kept beside the trust record, as { hash, date } per
 *           |  folder: the folder stays untrusted and only its card is
 *           |  hidden, until the files change (a new hash). askAgain is
 *           |  the way back; trust and forget clear it.
 *  Note     |  Nothing here writes a record by itself: only POST
 *           |  /claude-code/threads/:id/folder-trust (and .../dismiss)
 *           |  do, from the paired browser. The scripts a hook names
 *           |  are not hashed, only the settings text that names them.
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  AncileError,
  type ClaudeCodeFolderTrust as FolderTrustView,
  type ClaudeCodeFolderWant as FolderWant,
} from '@nvx/contracts';
import { logFor } from '../obs/logger';
import type { SettingsStore } from '../settings';
import { gateRoot } from './permission-map';

const log = logFor('claude-code-folder-trust');

/** Where trust is remembered: { [folder key]: { hash, trusted_at } }. Hashes and dates only. */
export const FOLDER_TRUST_SETTING = 'claude_code.folder_trust';
/**
 * GH1e: where "Don't ask again for this folder" is remembered, beside the trust record:
 * { [folder key]: { hash, at } }. Hashes and dates only. It trusts nothing: the folder stays untrusted and
 * only the card is hidden, for the settings files as they were (the same hash).
 */
export const FOLDER_DISMISSED_SETTING = 'claude_code.folder_trust_dismissed';

/** The files a folder can run something from, relative to the folder. */
export const TRUST_FILES = ['.claude/settings.json', '.claude/settings.local.json', '.mcp.json'] as const;

/** A file larger than this is hashed whole but not read for its list (nothing sensible is that big). */
const MAX_LIST_BYTES = 512 * 1024;

export type SettingSource = 'user' | 'project' | 'local';
export type SessionMode = 'full' | 'lean' | 'no_files';

export interface SessionSources {
  setting_sources: SettingSource[];
  strict_mcp: boolean;
}

/**
 * What a session opens with. `allowProject`: the folder wants nothing, or the person trusted what it
 * wants. Full loads the person's user settings always; the folder's own only when allowed. Lean loads
 * the folder's own only (docs/claude-code.md), so nothing at all until allowed. Without files, only the
 * user settings and no server, whatever the folder.
 */
export function settingSourcesFor(mode: SessionMode, allowProject: boolean): SessionSources {
  if (mode === 'no_files') return { setting_sources: ['user'], strict_mcp: true };
  if (mode === 'lean') return { setting_sources: allowProject ? ['project'] : [], strict_mcp: !allowProject };
  return {
    setting_sources: allowProject ? ['user', 'project', 'local'] : ['user'],
    strict_mcp: !allowProject,
  };
}

/** The settings-store key for a folder: the gate's form of the path, folded on Windows. */
export function folderKey(cwd: string, platform: NodeJS.Platform = process.platform): string {
  const root = gateRoot(cwd);
  return platform === 'win32' ? root.toLowerCase() : root;
}

interface TrustRecord {
  hash: string;
  trusted_at: string;
}

interface DismissRecord {
  hash: string;
  at: string;
}

const cut = (s: string, n = 200) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Hooks, servers, helpers, env names and plugins one settings file would bring. */
export function wantsOf(file: string, text: string): FolderWant[] {
  const out: FolderWant[] = [];
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return [{ kind: 'file', name: file, detail: 'not valid JSON, so Claude Code would report it', file }];
  }
  if (!json || typeof json !== 'object') return out;
  const obj = json as Record<string, unknown>;

  const hooks = obj.hooks;
  if (hooks && typeof hooks === 'object')
    for (const [event, groups] of Object.entries(hooks as Record<string, unknown>)) {
      if (!Array.isArray(groups)) continue;
      for (const g of groups) {
        const list = g && typeof g === 'object' ? (g as Record<string, unknown>).hooks : undefined;
        const matcher = g && typeof g === 'object' ? (g as Record<string, unknown>).matcher : undefined;
        const items = Array.isArray(list) ? list : [];
        for (const h of items) {
          const hook = h && typeof h === 'object' ? (h as Record<string, unknown>) : {};
          const type = typeof hook.type === 'string' ? hook.type : 'command';
          const name = typeof matcher === 'string' && matcher ? `${event} (${matcher})` : event;
          const detail =
            type === 'command' && typeof hook.command === 'string'
              ? cut(hook.command)
              : type === 'http' && typeof hook.url === 'string'
                ? `POST ${cut(hook.url)}`
                : `${type} hook`;
          out.push({ kind: 'hook', name, detail, file });
        }
      }
    }

  const servers = obj.mcpServers;
  if (servers && typeof servers === 'object')
    for (const [name, raw] of Object.entries(servers as Record<string, unknown>)) {
      const s = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
      const type = typeof s.type === 'string' ? s.type : typeof s.url === 'string' ? 'http' : 'stdio';
      const args = Array.isArray(s.args) ? s.args.filter((a): a is string => typeof a === 'string') : [];
      const detail =
        type === 'stdio' || typeof s.command === 'string'
          ? cut([typeof s.command === 'string' ? s.command : '', ...args].filter(Boolean).join(' '))
          : `${type} ${cut(typeof s.url === 'string' ? s.url : '')}`.trim();
      out.push({ kind: 'server', name, detail, file });
    }

  // Commands Claude Code runs for credentials and headers, and the status line's command.
  for (const key of ['apiKeyHelper', 'otelHeadersHelper', 'awsAuthRefresh', 'awsCredentialExport'])
    if (typeof obj[key] === 'string' && (obj[key] as string).trim())
      out.push({ kind: 'helper', name: key, detail: cut(obj[key] as string), file });
  const status = obj.statusLine;
  const statusCmd =
    status && typeof status === 'object' ? (status as Record<string, unknown>).command : undefined;
  if (typeof statusCmd === 'string')
    out.push({ kind: 'helper', name: 'statusLine', detail: cut(statusCmd), file });

  // Names only: a value may hold a secret, and the names say what the folder sets.
  const env = obj.env;
  if (env && typeof env === 'object')
    for (const name of Object.keys(env as Record<string, unknown>))
      out.push({ kind: 'env', name, detail: '', file });

  const plugins = obj.enabledPlugins;
  if (plugins && typeof plugins === 'object')
    for (const [name, on] of Object.entries(plugins as Record<string, unknown>))
      if (on !== false) out.push({ kind: 'plugin', name, detail: '', file });
  if (obj.enableAllProjectMcpServers === true)
    out.push({
      kind: 'server',
      name: 'every server in .mcp.json',
      detail: 'enableAllProjectMcpServers',
      file,
    });
  return out;
}

/** The hash that pins a folder's trust: every present file's name and raw text, in a fixed order. */
export function hashOf(files: { name: string; text: string }[]): string {
  const h = createHash('sha256');
  for (const f of files) h.update(`${f.name}\n${f.text}\n\0\n`);
  return h.digest('hex');
}

export interface FolderTrustDeps {
  settings: SettingsStore;
  /** A file's text, or null when it is not there (tests); default: the disk. */
  readFile?: (path: string) => Promise<string | null>;
  platform?: NodeJS.Platform;
  now?: () => Date;
}

export class ClaudeCodeFolderTrust {
  constructor(private readonly deps: FolderTrustDeps) {}

  /** What the folder wants to run, and whether the person has trusted it as it is now. */
  async read(cwd: string): Promise<FolderTrustView> {
    const present: { name: string; text: string }[] = [];
    const wants: FolderWant[] = [];
    for (const name of TRUST_FILES) {
      const text = await this.text(join(cwd, name));
      if (text === null) continue;
      present.push({ name, text });
      if (text.length <= MAX_LIST_BYTES) wants.push(...wantsOf(name, text));
      else wants.push({ kind: 'file', name, detail: 'too large to list', file: name });
    }
    const files = present.map((f) => f.name);
    if (!files.length)
      return { cwd, state: 'none', hash: null, files, wants: [], trusted_at: null, dismissed_at: null };
    const hash = hashOf(present);
    const key = folderKey(cwd, this.deps.platform);
    const record = (await this.records())[key];
    if (record?.hash === hash)
      return { cwd, state: 'trusted', hash, files, wants, trusted_at: record.trusted_at, dismissed_at: null };
    // GH1e: "Don't ask again" holds for the files as they were; a new hash is a new list the person has not seen.
    const quiet = (await this.dismissals())[key];
    const dismissed_at = quiet?.hash === hash ? quiet.at : null;
    if (!record) return { cwd, state: 'untrusted', hash, files, wants, trusted_at: null, dismissed_at };
    return { cwd, state: 'changed', hash, files, wants, trusted_at: record.trusted_at, dismissed_at };
  }

  /**
   * The person trusts the folder as they saw it. `hash` must be the one they looked at: a folder that
   * changed in between is refused, so what runs is always what was shown.
   */
  async trust(cwd: string, hash: string): Promise<FolderTrustView> {
    const now = await this.read(cwd);
    if (now.state === 'none')
      throw new AncileError({
        code: 'claude_code.folder_nothing_to_trust',
        title: 'This folder has no Claude Code settings to trust',
        hint: 'Its own settings load already. Nothing was changed.',
        status: 409,
        errorClass: 'permanent',
      });
    if (now.hash !== hash)
      throw new AncileError({
        code: 'claude_code.folder_changed',
        title: "This folder's Claude Code settings changed since you looked",
        hint: 'Read the new list, then trust the folder again.',
        status: 409,
        errorClass: 'permanent',
      });
    const key = folderKey(cwd, this.deps.platform);
    const records = await this.records();
    const trusted_at = (this.deps.now?.() ?? new Date()).toISOString();
    await this.deps.settings.set(FOLDER_TRUST_SETTING, { ...records, [key]: { hash, trusted_at } });
    await this.clearDismissal(key);
    log.info({ files: now.files, wants: now.wants.length }, 'a Claude Code folder was trusted');
    return { ...now, state: 'trusted', trusted_at, dismissed_at: null };
  }

  /**
   * GH1e: "Don't ask again for this folder". The person has seen the list and does not want to trust it
   * or be asked: the folder stays untrusted (a session still opens with the user settings and strict MCP)
   * and the card stays hidden until a settings file changes. `hash` must be the one they looked at, as for
   * trust(). A folder that is trusted already has nothing to ask about, so this leaves it as it is.
   */
  async dismiss(cwd: string, hash: string): Promise<FolderTrustView> {
    const now = await this.read(cwd);
    if (now.state === 'none')
      throw new AncileError({
        code: 'claude_code.folder_nothing_to_trust',
        title: 'This folder has no Claude Code settings to trust',
        hint: 'Its own settings load already. Nothing was changed.',
        status: 409,
        errorClass: 'permanent',
      });
    if (now.hash !== hash)
      throw new AncileError({
        code: 'claude_code.folder_changed',
        title: "This folder's Claude Code settings changed since you looked",
        hint: 'Read the new list, then trust the folder again.',
        status: 409,
        errorClass: 'permanent',
      });
    if (now.state === 'trusted') return now;
    const at = (this.deps.now?.() ?? new Date()).toISOString();
    const records = await this.dismissals();
    await this.deps.settings.set(FOLDER_DISMISSED_SETTING, {
      ...records,
      [folderKey(cwd, this.deps.platform)]: { hash, at },
    });
    log.info({ files: now.files }, 'a Claude Code folder stays untrusted and its card is hidden');
    return { ...now, dismissed_at: at };
  }

  /** The way back from dismiss(): the card is shown again for this folder. Harmless when nothing was chosen. */
  async askAgain(cwd: string): Promise<FolderTrustView> {
    await this.clearDismissal(folderKey(cwd, this.deps.platform));
    return this.read(cwd);
  }

  /** Stop trusting a folder: its own settings stop loading at the next session. */
  async forget(cwd: string): Promise<FolderTrustView> {
    const key = folderKey(cwd, this.deps.platform);
    const records = await this.records();
    if (records[key]) {
      const { [key]: _gone, ...rest } = records;
      await this.deps.settings.set(FOLDER_TRUST_SETTING, rest);
    }
    // Forgetting is the person asking to be asked, so the card comes back with the safe default.
    await this.clearDismissal(key);
    return this.read(cwd);
  }

  /** The setting sources and MCP strictness a session in this folder opens with. */
  async sourcesFor(
    cwd: string,
    mode: SessionMode,
  ): Promise<SessionSources & { state: FolderTrustView['state'] }> {
    if (mode === 'no_files') return { ...settingSourcesFor(mode, false), state: 'none' };
    const view = await this.read(cwd);
    const allow = view.state === 'none' || view.state === 'trusted';
    if (!allow)
      log.info(
        { state: view.state, wants: view.wants.length },
        "a Claude Code session opened without the folder's own settings: not trusted yet",
      );
    return { ...settingSourcesFor(mode, allow), state: view.state };
  }

  private async records(): Promise<Record<string, TrustRecord>> {
    const raw = await this.deps.settings.get<Record<string, TrustRecord>>(FOLDER_TRUST_SETTING);
    return raw && typeof raw === 'object' ? raw : {};
  }

  private async dismissals(): Promise<Record<string, DismissRecord>> {
    const raw = await this.deps.settings.get<Record<string, DismissRecord>>(FOLDER_DISMISSED_SETTING);
    return raw && typeof raw === 'object' ? raw : {};
  }

  private async clearDismissal(key: string): Promise<void> {
    const all = await this.dismissals();
    if (!all[key]) return;
    const { [key]: _gone, ...rest } = all;
    // An empty map is removed (set() clears the key on null), so nothing is left behind.
    await this.deps.settings.set(FOLDER_DISMISSED_SETTING, Object.keys(rest).length ? rest : null);
  }

  private async text(path: string): Promise<string | null> {
    if (this.deps.readFile) return this.deps.readFile(path);
    try {
      return await readFile(path, 'utf8');
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR')
        log.warn({ err: (err as Error).message }, 'could not read a settings file');
      return null;
    }
  }
}
