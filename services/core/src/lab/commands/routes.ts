/**
 * ------------------------------------------------------------------
 *  Title    |  Command files: routes
 *  Ref      |  ROADMAP LB6 · docs/lab.md (Command files)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Offer /name for the Markdown command files of a
 *           |  thread: the notebook's own (kept by NVX Ancile under
 *           |  its data folder, commands/<notebook>/<name>.md) and the
 *           |  linked repository's (.ancile/commands/<name>.md).
 *  How      |  GET /lab/commands lists them, with whether each can be
 *           |  used. GET /lab/commands/expand shows the prompt a
 *           |  command makes, and runs nothing: the Cockpit shows it
 *           |  and the person sends it or not. A repository's file is
 *           |  read through the repository's own bounds (a link out is
 *           |  not followed, a large or oddly named file is skipped),
 *           |  expands only once trusted (trust.ts), and goes as data
 *           |  inside the fixed template (files.ts). A notebook's file
 *           |  is the person's own and expands as written. A notebook
 *           |  wins over a repository on a name they share. The writes
 *           |  (PUT and DELETE a notebook's file, trust) are the paired
 *           |  window's alone.
 *  Note     |  `model` in a notebook's file is offered to the Cockpit
 *           |  as a hint for the next message; the lab uses its own
 *           |  model, and the preview says so. A repository's `model`
 *           |  is never applied: it is shown and ignored.
 * ------------------------------------------------------------------
 */

import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  AncileError,
  LAB_COMMAND_NAME,
  type LabCommand,
  type LabCommandExpansion,
  LabCommandFileRequest,
  type LabCommandList,
  LabCommandTrustRequest,
} from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../../app';
import type { ClaudeCodeFolderTrust } from '../../claudecode/folder-trust';
import { confineRead } from '../../files/confine';
import { body } from '../../http/body';
import { notFound } from '../../obs/errors';
import type { SettingsStore } from '../../settings';
import type { ThreadRecord, ThreadRepo } from '../../threads/repo';
import { expandArguments, parseCommand, repoPrompt, serializeCommand } from './files';
import { CommandTrust } from './trust';

export const REPO_COMMANDS = '.ancile/commands';
const MAX_FILES = 50;
const MAX_BYTES = 32 * 1024;
const NOTEBOOK_ID = /^[A-Za-z0-9_-]{1,80}$/;

export interface LabCommandDeps {
  repo: Pick<ThreadRepo, 'getThread'>;
  workspaceId: string;
  /** Ancile's data folder: a notebook's command files live under <dataDir>/commands/<notebook>/. */
  dataDir: string;
  settings: SettingsStore;
  folderTrust: Pick<ClaudeCodeFolderTrust, 'read'>;
  repos?: {
    get(id: string): Promise<{ root: string; name: string }>;
    linkedFor?(scope: {
      threadId?: string | null;
      notebookId?: string | null;
    }): Promise<{ id: string; name: string } | null>;
  };
}

interface Entry {
  name: string;
  description: string;
  model: string | null;
  body: string;
  source: 'notebook' | 'repo';
  /** Relative path, for the template and the hash. */
  path: string;
  text: string;
}

const badName = () =>
  new AncileError({
    code: 'lab.command_bad_name',
    title: 'That is not a command name',
    hint: 'Use lower case letters, digits, "-" and "_", starting with a letter, up to 40 characters.',
    status: 400,
    errorClass: 'permanent',
  });

export function labCommandRoutes(deps: LabCommandDeps) {
  const r = new Hono<AppEnv>();
  const trustOf = new CommandTrust({ settings: deps.settings, folderTrust: deps.folderTrust });

  const threadOf = async (id: string | undefined): Promise<ThreadRecord> => {
    const t = await deps.repo.getThread(id ?? '');
    if (!t || t.workspace_id !== deps.workspaceId) throw notFound('That thread');
    return t;
  };

  const linked = async (t: ThreadRecord) => {
    const l = await deps.repos?.linkedFor?.({ threadId: t.id, notebookId: t.notebook_id });
    if (!l || !deps.repos) return null;
    return { id: l.id, name: l.name, root: (await deps.repos.get(l.id)).root };
  };

  const notebookDir = (notebookId: string) => {
    if (!NOTEBOOK_ID.test(notebookId)) throw notFound('That notebook');
    return join(deps.dataDir, 'commands', notebookId);
  };

  async function notebookEntries(notebookId: string | null): Promise<Entry[]> {
    if (!notebookId || !NOTEBOOK_ID.test(notebookId)) return [];
    const dir = notebookDir(notebookId);
    const out: Entry[] = [];
    for (const f of (await readdir(dir).catch(() => [])).sort()) {
      const name = f.replace(/\.md$/, '');
      if (!f.endsWith('.md') || !LAB_COMMAND_NAME.test(name)) continue;
      const text = await readFile(join(dir, f), 'utf8').catch(() => null);
      if (text === null) continue;
      out.push({ name, ...parseCommand(text), source: 'notebook', path: `${name}.md`, text });
    }
    return out;
  }

  async function repoEntries(root: string): Promise<Entry[]> {
    const dir = join(root, ...REPO_COMMANDS.split('/'));
    const out: Entry[] = [];
    for (const f of (await readdir(dir).catch(() => [])).sort().slice(0, MAX_FILES)) {
      const name = f.replace(/\.md$/, '');
      if (!f.endsWith('.md') || !LAB_COMMAND_NAME.test(name)) continue;
      try {
        // Through the repository's own bounds: a link that ends outside it is not read.
        const at = await confineRead(join(dir, f), [root]);
        const info = await stat(at.path);
        if (!info.isFile() || info.size > MAX_BYTES) continue;
        const text = await readFile(at.path, 'utf8');
        out.push({ name, ...parseCommand(text), source: 'repo', path: `${REPO_COMMANDS}/${f}`, text });
      } catch {
        // Unreadable or leading out: left out, never an error for the rest.
      }
    }
    return out;
  }

  async function gather(t: ThreadRecord) {
    const repo = await linked(t);
    const mine = await notebookEntries(t.notebook_id);
    const theirs = repo ? await repoEntries(repo.root) : [];
    const trust = repo
      ? await trustOf.read(
          repo.root,
          theirs.map((e) => ({ name: e.path, text: e.text })),
        )
      : ({ state: 'none', hash: null, files: [] } as const);
    const taken = new Set(mine.map((e) => e.name));
    return { repo, trust, entries: [...mine, ...theirs.filter((e) => !taken.has(e.name))] };
  }

  const view = (e: Entry, trusted: boolean): LabCommand => ({
    name: e.name,
    description: e.description,
    model: e.model,
    source: e.source,
    trusted: e.source === 'notebook' || trusted,
  });

  r.get('/lab/commands', async (c) => {
    const t = await threadOf(c.req.query('thread_id'));
    const { repo, trust, entries } = await gather(t);
    const out: LabCommandList = {
      items: entries.map((e) => view(e, trust.state === 'trusted')),
      repo: repo ? { id: repo.id, name: repo.name } : null,
      trust: { ...trust, files: [...trust.files] },
    };
    return c.json(out);
  });

  r.get('/lab/commands/expand', async (c) => {
    const t = await threadOf(c.req.query('thread_id'));
    const name = c.req.query('name') ?? '';
    const args = (c.req.query('arguments') ?? '').slice(0, 8000);
    const { trust, entries } = await gather(t);
    const e = entries.find((x) => x.name === name);
    if (!e) throw notFound('That command');
    if (e.source === 'repo' && trust.state !== 'trusted')
      throw new AncileError({
        code: 'lab.command_untrusted',
        title: "This repository's commands are not trusted yet",
        hint:
          trust.state === 'settings_untrusted'
            ? "The folder's own Claude Code settings are waiting on your yes first. Trust the folder in a Claude Code thread, then its commands."
            : 'Look at the command files, then trust them. A file that changes is asked about again.',
        status: 403,
        errorClass: 'policy',
      });
    const notes: string[] = [];
    let model: string | null = null;
    if (e.source === 'repo') {
      if (e.model)
        notes.push(
          `This file asks for the model "${e.model}". A repository cannot choose your model, so it is ignored.`,
        );
    } else if (e.model) {
      model = e.model;
      notes.push(
        `This command asks for "${e.model}". The lab uses its own model; a chat message would use it.`,
      );
    }
    const out: LabCommandExpansion = {
      name: e.name,
      source: e.source,
      description: e.description,
      model,
      as_data: e.source === 'repo',
      prompt:
        e.source === 'repo'
          ? repoPrompt({ name: e.name, path: e.path, body: e.body, args })
          : expandArguments(e.body, args).trim(),
      notes,
    };
    return c.json(out);
  });

  r.post('/lab/commands/trust', async (c) => {
    const req = await body(c, LabCommandTrustRequest);
    const t = await threadOf(req.thread_id);
    const repo = await linked(t);
    if (!repo) throw notFound('That repository');
    const files = (await repoEntries(repo.root)).map((e) => ({ name: e.path, text: e.text }));
    return c.json(await trustOf.trust(repo.root, files, req.hash));
  });

  r.get('/lab/commands/files/:notebook_id/:name', async (c) => {
    const name = c.req.param('name');
    if (!LAB_COMMAND_NAME.test(name)) throw badName();
    const dir = notebookDir(c.req.param('notebook_id'));
    const text = await readFile(join(dir, `${name}.md`), 'utf8').catch(() => null);
    if (text === null) throw notFound('That command');
    const p = parseCommand(text);
    return c.json({ name, description: p.description, model: p.model, body: p.body });
  });

  r.put('/lab/commands/files/:notebook_id/:name', async (c) => {
    const name = c.req.param('name');
    if (!LAB_COMMAND_NAME.test(name)) throw badName();
    const dir = notebookDir(c.req.param('notebook_id'));
    const req = await body(c, LabCommandFileRequest);
    await mkdir(dir, { recursive: true });
    const text = serializeCommand(req);
    await writeFile(join(dir, `${name}.md`), text, 'utf8');
    const p = parseCommand(text);
    return c.json(view({ name, ...p, source: 'notebook', path: `${name}.md`, text }, true));
  });

  r.delete('/lab/commands/files/:notebook_id/:name', async (c) => {
    const name = c.req.param('name');
    if (!LAB_COMMAND_NAME.test(name)) throw badName();
    await rm(join(notebookDir(c.req.param('notebook_id')), `${name}.md`), { force: true });
    return c.json({ ok: true });
  });

  return r;
}
