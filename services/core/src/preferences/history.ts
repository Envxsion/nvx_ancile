/**
 * ------------------------------------------------------------------
 *  Title    |  Settings history
 *  Ref      |  ST1 §5.2, §5.4 and §9 (spec ST1)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Every change to a setting is kept, with its author and
 *           |  both values, and every write is a snapshot of the
 *           |  scope's document, so a change can be listed and undone
 *           |  and a whole copy can be brought back.
 *  How      |  One log of changes (changes.jsonl, append-only) and one
 *           |  document file per scope (docs/<scope>.json), committed
 *           |  together in a git repository under the data folder, as
 *           |  memory is (memory/repo.ts): one commit per write, one
 *           |  write at a time. Reading answers from memory loaded when
 *           |  the repository opens. `undone_by` is never written; it
 *           |  is worked out from a later change that names this one.
 *           |  MemorySettingsHistory is the same without a disk, for
 *           |  tests and for a Core that cannot write its folder.
 *  Note     |  The log keeps raw values, including content (a custom
 *           |  CSS body). Nothing reads it out except through
 *           |  redactChange. TODO(phase-6): ST1c adds the last good
 *           |  copy used when a document fails to load.
 * ------------------------------------------------------------------
 */

import { appendFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { SettingChange, SettingsDocument } from '@nvx/contracts';
import { type SimpleGit, simpleGit } from 'simple-git';
import { gitClient } from '../git/binary';
import { gitConfig } from '../memory/repo';

/** A change as kept: the contract's record with its raw values. */
export type StoredChange = SettingChange;

export interface ChangeQuery {
  /** A change id: only older changes. */
  before?: string | undefined;
  limit: number;
  /** An author kind. */
  author?: string | undefined;
  /** A registry row. */
  setting?: string | undefined;
}

export interface SettingsHistory {
  /** One write: the document as it now is (null when only a temporary change was recorded) and its changes. */
  append(
    scope: string,
    doc: SettingsDocument | null,
    changes: StoredChange[],
    summary: string,
  ): Promise<void>;
  /** Newest first, with `undone_by` worked out. `next` is the id to pass as `before`, or null. */
  list(q: ChangeQuery): Promise<{ changes: StoredChange[]; next: string | null }>;
  get(id: string): Promise<StoredChange | undefined>;
  /** The change a window's own id already produced, if one did (the last 500 are remembered). */
  seen(clientId: string): Promise<StoredChange | undefined>;
  /** The document of a scope as it was after the last write at or before `at`. */
  docAt(scope: string, at: string): Promise<SettingsDocument | null>;
}

const REMEMBERED_CLIENT_IDS = 500;

/** The in-memory log both implementations answer from. */
class ChangeLog {
  protected entries: StoredChange[] = [];
  private readonly byId = new Map<string, number>();
  private readonly clients = new Map<string, string>();
  private readonly undoers = new Map<string, string>();

  protected load(entries: StoredChange[]): void {
    for (const e of entries) this.add(e);
  }

  protected add(change: StoredChange): void {
    this.byId.set(change.id, this.entries.length);
    this.entries.push(change);
    if (change.client_id) {
      this.clients.delete(change.client_id);
      this.clients.set(change.client_id, change.id);
      if (this.clients.size > REMEMBERED_CLIENT_IDS) {
        const oldest = this.clients.keys().next().value;
        if (oldest !== undefined) this.clients.delete(oldest);
      }
    }
    if (change.undoes) this.undoers.set(change.undoes, change.id);
  }

  /** The change that undid `id`, unless that undo was itself undone (then `id` stands again). */
  private undoneBy(id: string): string | null {
    const u = this.undoers.get(id);
    if (!u) return null;
    return this.undoers.has(u) ? null : u;
  }

  private view(c: StoredChange): StoredChange {
    return { ...c, undone_by: this.undoneBy(c.id) };
  }

  async list(q: ChangeQuery): Promise<{ changes: StoredChange[]; next: string | null }> {
    let at = this.entries.length - 1;
    if (q.before !== undefined) {
      const i = this.byId.get(q.before);
      at = i === undefined ? -1 : i - 1;
    }
    const out: StoredChange[] = [];
    let more = false;
    for (let i = at; i >= 0; i--) {
      const c = this.entries[i] as StoredChange;
      if (q.author && c.author.kind !== q.author) continue;
      if (q.setting && c.setting !== q.setting) continue;
      if (out.length === q.limit) {
        more = true;
        break;
      }
      out.push(this.view(c));
    }
    return { changes: out, next: more ? ((out.at(-1) as StoredChange).id ?? null) : null };
  }

  async get(id: string): Promise<StoredChange | undefined> {
    const i = this.byId.get(id);
    return i === undefined ? undefined : this.view(this.entries[i] as StoredChange);
  }

  async seen(clientId: string): Promise<StoredChange | undefined> {
    const id = this.clients.get(clientId);
    return id ? this.get(id) : undefined;
  }
}

/** A scope as a file name. */
export const scopeFile = (scope: string) => `${scope.replace(/[^A-Za-z0-9_-]/g, '_')}.json`;

export class MemorySettingsHistory extends ChangeLog implements SettingsHistory {
  private readonly snapshots = new Map<string, SettingsDocument[]>();

  async append(scope: string, doc: SettingsDocument | null, changes: StoredChange[]): Promise<void> {
    if (doc) {
      const list = this.snapshots.get(scope) ?? [];
      list.push(structuredClone(doc));
      this.snapshots.set(scope, list);
    }
    for (const c of changes) this.add(structuredClone(c));
  }

  async docAt(scope: string, at: string): Promise<SettingsDocument | null> {
    const list = this.snapshots.get(scope) ?? [];
    for (let i = list.length - 1; i >= 0; i--) {
      const d = list[i] as SettingsDocument;
      if (Date.parse(d.at) <= Date.parse(at)) return structuredClone(d);
    }
    return null;
  }
}

const AUTHOR = { name: 'NVX Ancile', email: 'settings@ancile.local' };

/**
 * The environment git runs in, without the variables simple-git refuses to pass on (an editor, a pager, a
 * credential helper): the commit dates are the only thing added.
 */
const UNSAFE_ENV =
  /^(EDITOR|VISUAL|PAGER|GIT_EDITOR|GIT_PAGER|GIT_ASKPASS|SSH_ASKPASS|GIT_SSH.*|GIT_PROXY_COMMAND|GIT_EXTERNAL_DIFF|GIT_CONFIG.*|GIT_TEMPLATE_DIR|GIT_EXEC_PATH)$/i;
function envWithDates(date: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !UNSAFE_ENV.test(k)) out[k] = v;
  return { ...out, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
}

/** `git` wants "<epoch seconds> +0000". */
const gitDate = (iso: string) => `${Math.floor(Date.parse(iso) / 1000)} +0000`;

export class GitSettingsHistory extends ChangeLog implements SettingsHistory {
  readonly root: string;
  private git: SimpleGit;
  private queue: Promise<unknown> = Promise.resolve();
  private ready: Promise<void> | null = null;

  constructor(root: string) {
    super();
    this.root = resolve(root);
    this.git = simpleGit();
  }

  /** One write at a time: git's index is not safe to share. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Open (or create) the repository and read the log. Safe to call again. */
  ensure(): Promise<void> {
    this.ready ??= this.serial(async () => {
      await mkdir(join(this.root, 'docs'), { recursive: true });
      this.git = await gitClient(this.root);
      const isRepo = await stat(join(this.root, '.git'))
        .then(() => true)
        .catch(() => false);
      if (!isRepo) {
        await this.git.init();
        // Written straight into .git/config: five `git config` processes cost seconds on a busy Windows machine.
        await appendFile(join(this.root, '.git', 'config'), gitConfig(AUTHOR));
        await writeFile(join(this.root, '.gitattributes'), '* -text\n');
        await writeFile(join(this.root, 'changes.jsonl'), '');
        await this.git.add('.');
        await this.git.commit('settings: start', undefined, {
          '--allow-empty': null,
          '--author': `${AUTHOR.name} <${AUTHOR.email}>`,
        });
      }
      const text = await readFile(join(this.root, 'changes.jsonl'), 'utf8').catch(() => '');
      const entries: StoredChange[] = [];
      for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        try {
          entries.push(JSON.parse(line) as StoredChange);
        } catch {
          // A half-written last line from a crash: the commit that held it never happened.
        }
      }
      this.load(entries);
    }).catch((err) => {
      this.ready = null;
      throw err;
    });
    return this.ready;
  }

  async append(
    scope: string,
    doc: SettingsDocument | null,
    changes: StoredChange[],
    summary: string,
  ): Promise<void> {
    await this.ensure();
    const when = doc?.at ?? changes[0]?.at ?? new Date().toISOString();
    await this.serial(async () => {
      const paths = ['changes.jsonl'];
      if (doc) {
        const file = join('docs', scopeFile(scope));
        await writeFile(join(this.root, file), `${JSON.stringify(doc, null, 2)}\n`);
        paths.push(file);
      }
      await appendFile(
        join(this.root, 'changes.jsonl'),
        changes.map((c) => `${JSON.stringify(c)}\n`).join(''),
      );
      const message = [
        `settings(${scope}): ${summary}`,
        '',
        ...changes.map((c) => `Ancile-Change: ${c.id}`),
      ].join('\n');
      const date = gitDate(when);
      await this.git
        .env(envWithDates(date))
        .add(paths)
        .then(() => this.git.commit(message, paths, { '--author': `${AUTHOR.name} <${AUTHOR.email}>` }));
      for (const c of changes) this.add(c);
    });
  }

  async docAt(scope: string, at: string): Promise<SettingsDocument | null> {
    await this.ensure();
    const file = `docs/${scopeFile(scope)}`;
    return this.serial(async () => {
      const sha = (
        await this.git.raw(['log', '-1', `--until=${gitDate(at)}`, '--format=%H', '--', file])
      ).trim();
      if (!sha) return null;
      const text = await this.git.show([`${sha}:${file}`]).catch(() => null);
      return text ? (JSON.parse(text) as SettingsDocument) : null;
    });
  }

  override async list(q: ChangeQuery) {
    await this.ensure();
    return super.list(q);
  }

  override async get(id: string) {
    await this.ensure();
    return super.get(id);
  }

  override async seen(clientId: string) {
    await this.ensure();
    return super.seen(clientId);
  }
}
