/**
 * ------------------------------------------------------------------
 *  Title    |  Import: read an export back into a workspace or notebook
 *  Ref      |  0.2.0 row EX1 · DESIGN.md §6.8
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Bring an export folder back in without duplicates and
 *           |  without trusting it: the same export imported twice
 *           |  changes nothing the second time, a newer format is
 *           |  refused, and a file whose hash does not match is named
 *           |  and skipped.
 *  How      |  Ids are kept, so "already here" is a lookup: a thread,
 *           |  note, notebook or setting that exists is left alone;
 *           |  a source with the same kind, title and size in the same
 *           |  notebook is left alone. Each thread is written whole or
 *           |  not at all (a failure removes what it had written). The
 *           |  files.jsonl index is checked against the manifest, then
 *           |  each file against the index, before it is read.
 *  Note     |  Imports never run anything and never loosen anything:
 *           |  automations arrive switched off, flows inactive,
 *           |  permission and privacy settings are never changed, a
 *           |  private notebook comes back private, and memory only
 *           |  becomes proposals to accept (GR3).
 * ------------------------------------------------------------------
 */

import { createReadStream } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import {
  AncileError,
  EXPORT_FORMAT,
  EXPORT_VERSION,
  ExportManifest,
  type ImportCheck,
  type LeftOut,
  type ManifestFile,
} from '@nvx/contracts';
import type { ImageStore } from '../images/store';
import type { NotebookRepo } from '../notebooks/repo';
import type { BranchStore } from '../threads/branches';
import type { NewMessage, ThreadRepo } from '../threads/repo';
import {
  hashFile,
  holdsSecret,
  inside,
  looksSecret,
  mboxMessages,
  PROTECTED_SETTING,
  readFrontMatter,
} from './format';
import type { AutomationPort, Cancel, FlowPort, MemoryPort, SettingsPort, SourcePort } from './ports';

export interface ImporterDeps {
  workspaceId: string;
  notebooks: NotebookRepo;
  threads: ThreadRepo;
  branches: BranchStore;
  images: ImageStore;
  sources: SourcePort;
  memory: MemoryPort;
  settings: SettingsPort;
  flows: FlowPort;
  automations: AutomationPort;
  /** Mark a notebook private. Without it, private notebooks are not imported (they would lose that). */
  makePrivate?: (notebookId: string) => Promise<void>;
  exportsDir: string;
}

export interface ImportProgress {
  phase(label: string): void;
  total(n: number): void;
  tick(by?: number): void;
  add(
    key:
      | 'notebooks'
      | 'threads'
      | 'messages'
      | 'branches'
      | 'notes'
      | 'sources'
      | 'mail'
      | 'images'
      | 'memory_files'
      | 'flows'
      | 'automations'
      | 'settings',
  ): void;
  addMessages(n: number): void;
  alreadyHere(): void;
  skipped(s: LeftOut): void;
}

const badExport = (hint = 'Choose a folder NVX Ancile exported.') =>
  new AncileError({
    code: 'portability.not_an_export',
    title: 'That folder is not an NVX Ancile export',
    hint,
    status: 422,
    errorClass: 'permanent',
  });

export interface OpenedExport {
  root: string;
  manifest: ExportManifest;
  index: Map<string, ManifestFile>;
}

const rec = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : {};

export class Importer {
  constructor(private readonly d: ImporterDeps) {}

  /** A name from the exports folder, or a full path. */
  resolveRoot(path: string): string {
    return isAbsolute(path) ? resolve(path) : resolve(this.d.exportsDir, path);
  }

  /** Read and check the manifest and the file index; nothing is written. */
  async open(path: string): Promise<OpenedExport> {
    const root = this.resolveRoot(path);
    let raw: string;
    try {
      raw = await readFile(join(root, 'manifest.json'), 'utf8');
    } catch {
      throw badExport('There is no manifest.json in that folder. Choose the folder an export made.');
    }
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      throw badExport('Its manifest.json could not be read.');
    }
    if (rec(json).format !== EXPORT_FORMAT) throw badExport();
    const version = Number(rec(json).version);
    if (!Number.isInteger(version) || version < 1) throw badExport('Its format version is not valid.');
    if (version > EXPORT_VERSION)
      throw new AncileError({
        code: 'portability.format_newer',
        title: `This export is from a newer NVX Ancile (format ${version}; this one reads up to ${EXPORT_VERSION})`,
        hint: 'Update NVX Ancile, then import it again. Nothing was changed.',
        status: 422,
        errorClass: 'permanent',
      });
    const parsed = ExportManifest.safeParse(json);
    if (!parsed.success) throw badExport('Its manifest.json is missing parts it needs.');
    const manifest = parsed.data;
    let sha: string;
    try {
      sha = (await hashFile(join(root, 'files.jsonl'))).sha256;
    } catch {
      throw badExport('Its files.jsonl is missing.');
    }
    if (sha !== manifest.files_sha256)
      throw new AncileError({
        code: 'portability.index_tampered',
        title: 'This export’s file list does not match its manifest',
        hint: 'It was changed after it was made, or it was copied badly. Export again, or copy the folder again.',
        status: 422,
        errorClass: 'permanent',
      });
    const index = new Map<string, ManifestFile>();
    const lines = createInterface({
      input: createReadStream(join(root, 'files.jsonl'), 'utf8'),
      crlfDelay: Infinity,
    });
    for await (const line of lines) {
      if (!line.trim()) continue;
      try {
        const f = JSON.parse(line) as ManifestFile;
        index.set(f.path, f);
      } catch {
        throw badExport('Its files.jsonl has a line that could not be read.');
      }
    }
    return { root, manifest, index };
  }

  async check(path: string): Promise<ImportCheck> {
    const o = await this.open(path);
    return {
      path: o.root,
      created_at: o.manifest.created_at,
      scope: o.manifest.scope,
      counts: o.manifest.counts,
      left_out: o.manifest.left_out,
    };
  }

  /** The file's text, if it is in the index and its hash matches; otherwise it is reported and null. */
  private async verified(
    o: OpenedExport,
    rel: string,
    p: ImportProgress,
    optional = false,
  ): Promise<string | null> {
    const want = o.index.get(rel);
    if (!want) {
      if (optional) return null;
      p.skipped({ what: rel, why: 'It is not in the export’s file list, so it was not trusted.' });
      return null;
    }
    const abs = inside(o.root, rel);
    try {
      const got = await hashFile(abs);
      if (got.sha256 !== want.sha256 || got.bytes !== want.bytes) {
        p.skipped({
          what: rel,
          why: 'It does not match its hash, so it was changed or damaged. It was skipped.',
        });
        return null;
      }
      return abs;
    } catch {
      p.skipped({ what: rel, why: 'It could not be read. It was skipped.' });
      return null;
    }
  }

  async run(path: string, intoNotebookId: string | undefined, p: ImportProgress, cancel: Cancel) {
    const d = this.d;
    const o = await this.open(path);
    if (intoNotebookId && !(await d.notebooks.get(intoNotebookId)))
      throw new AncileError({
        code: 'notebook.not_found',
        title: 'That notebook does not exist',
        hint: 'Choose a notebook from the list, or import without choosing one.',
        status: 404,
        errorClass: 'permanent',
      });
    p.total(o.manifest.counts.threads);

    // 1. Notebooks.
    p.phase('Notebooks');
    const nbMap = new Map<string, string>(); // exported id -> id here
    const slugToExported = new Map<string, string>();
    const nbDirs = (await readdir(join(o.root, 'notebooks')).catch(() => [])) as string[];
    for (const dir of nbDirs) {
      cancel.check();
      const rel = `notebooks/${dir}/notebook.json`;
      const abs = await this.verified(o, rel, p);
      if (!abs) continue;
      const nb = rec(JSON.parse(await readFile(abs, 'utf8')));
      const id = String(nb.id ?? '');
      if (!id) continue;
      slugToExported.set(dir, id);
      if (intoNotebookId) {
        nbMap.set(id, intoNotebookId);
        continue;
      }
      if (await d.notebooks.get(id)) {
        nbMap.set(id, id);
        p.alreadyHere();
        continue;
      }
      if (nb.private === true && !d.makePrivate) {
        p.skipped({
          what: `The private notebook “${String(nb.title)}”`,
          why: 'It cannot be made private here, so it was not brought in.',
        });
        continue;
      }
      await d.notebooks.create({
        id,
        workspace_id: d.workspaceId,
        title: String(nb.title ?? 'Imported notebook'),
        description: (nb.description as string | null) ?? null,
        icon: (nb.icon as string | null) ?? null,
        color: (nb.color as string | null) ?? null,
      });
      if (nb.private === true) await d.makePrivate?.(id);
      nbMap.set(id, id);
      p.add('notebooks');
    }

    // 2. Threads.
    p.phase('Threads');
    const homes: { dir: string; notebook: string | null }[] = [
      ...nbDirs.map((n) => ({ dir: `notebooks/${n}`, notebook: slugToExported.get(n) ?? null })),
      { dir: 'unfiled', notebook: null },
    ];
    for (const h of homes) {
      if (h.dir.startsWith('notebooks/') && !h.notebook) continue;
      const ids = (await readdir(join(o.root, h.dir, 'threads')).catch(() => [])) as string[];
      for (const tid of ids) {
        cancel.check();
        await this.thread(
          o,
          `${h.dir}/threads/${tid}`,
          intoNotebookId ?? (h.notebook ? (nbMap.get(h.notebook) ?? null) : null),
          h.notebook !== null && !nbMap.has(h.notebook),
          p,
        );
        p.tick();
      }
    }

    // 3. Notes.
    p.phase('Notes');
    for (const dir of nbDirs) {
      const exported = slugToExported.get(dir);
      const target = exported ? nbMap.get(exported) : undefined;
      if (!target) continue;
      const files = (await readdir(join(o.root, 'notebooks', dir, 'notes')).catch(() => [])) as string[];
      for (const f of files) {
        cancel.check();
        const abs = await this.verified(o, `notebooks/${dir}/notes/${f}`, p);
        if (!abs) continue;
        const { fields, body } = readFrontMatter(await readFile(abs, 'utf8'));
        const id = String(fields.id ?? '');
        if (!id) continue;
        if (await d.notebooks.getNote(id)) {
          p.alreadyHere();
          continue;
        }
        await d.notebooks.createNote({
          id,
          notebook_id: target,
          kind: fields.kind === 'ai' ? 'ai' : 'human',
          title: String(fields.title ?? 'Imported note'),
          content_md: body.replace(/\n$/, ''),
          from_message_id: typeof fields.from_message === 'string' ? fields.from_message : null,
        });
        p.add('notes');
      }
    }

    // 4. Sources and mail.
    p.phase('Sources');
    await this.sources(o, nbMap, intoNotebookId, p, cancel);

    // 5. Memory: proposals only.
    p.phase('Memory');
    await this.memory(o, nbMap, slugToExported, intoNotebookId, p, cancel);

    // 6. Settings, automations, flows.
    p.phase('Settings, flows and automations');
    await this.structure(o, nbMap, p, cancel);
  }

  /* ---- one thread, whole or not at all ------------------------------------------- */

  private async thread(
    o: OpenedExport,
    dir: string,
    notebookId: string | null,
    notebookMissing: boolean,
    p: ImportProgress,
  ) {
    const d = this.d;
    const meta = await this.verified(o, `${dir}/thread.json`, p);
    const lines = await this.verified(o, `${dir}/messages.jsonl`, p);
    if (!meta || !lines) return;
    let info: Record<string, unknown>;
    try {
      info = rec(JSON.parse(await readFile(meta, 'utf8')));
    } catch {
      p.skipped({ what: `${dir}/thread.json`, why: 'It could not be read. The thread was skipped.' });
      return;
    }
    const t = rec(info.thread);
    const id = String(t.id ?? '');
    if (!id) return;
    if (notebookMissing) {
      p.skipped({
        what: `The thread “${String(t.title)}”`,
        why: 'Its notebook was not brought in, so it was left out.',
      });
      return;
    }
    if ((await d.threads.statesOf(d.workspaceId, [id])).length > 0) {
      p.alreadyHere();
      return;
    }
    try {
      await d.threads.createThread({
        id,
        workspace_id: d.workspaceId,
        title: String(t.title ?? 'Imported thread'),
        notebook_id: notebookId,
      });

      // Images first (their rows belong to the thread); message parts then name the new ids.
      const idMap = new Map<string, string>();
      for (const im of (Array.isArray(info.images) ? info.images : []) as Record<string, unknown>[]) {
        const file = typeof im.file === 'string' ? im.file : null;
        const abs = file ? await this.verified(o, file, p) : null;
        if (!abs) continue;
        const put = await d.images.put({
          threadId: id,
          bytes: await readFile(abs),
          source: (im.source as 'generated' | 'attached' | 'model_output') ?? 'attached',
          alt: String(im.alt ?? ''),
          prompt: (im.prompt as string | null) ?? null,
          model: (im.model as string | null) ?? null,
          provider: (im.provider as string | null) ?? null,
        });
        idMap.set(String(im.id), put.id);
        p.add('images');
      }
      const remap = (s: string) =>
        idMap.size === 0 ? s : s.replace(/img_[A-Za-z0-9]{1,40}/g, (m) => idMap.get(m) ?? m);

      let batch: NewMessage[] = [];
      let n = 0;
      const flush = async () => {
        if (batch.length) await d.threads.insertMessages(batch);
        n += batch.length;
        batch = [];
      };
      const rl = createInterface({ input: createReadStream(lines, 'utf8'), crlfDelay: Infinity });
      for await (const line of rl) {
        if (!line.trim()) continue;
        const m = rec(JSON.parse(remap(line)));
        batch.push({
          id: String(m.id),
          thread_id: id,
          parent_id: (m.parent_id as string | null) ?? null,
          role: m.role as NewMessage['role'],
          parts: m.parts as NewMessage['parts'],
          status: m.status as NewMessage['status'],
          model_id: (m.model_id as string | null) ?? null,
          requested_model_id: (m.requested_model_id as string | null) ?? null,
          edit_of_id: (m.edit_of_id as string | null) ?? null,
          run_id: null,
          trace_id: String(m.trace_id ?? 'imported'),
          created_at: (m.created_at as string | null) ?? null,
          usage: (m.usage as NewMessage['usage']) ?? null,
          provenance: rec(m.provenance),
        });
        if (batch.length >= 200) await flush();
      }
      await flush();

      const settings = rec(t.settings);
      await d.threads.patchThread(id, {
        ...(typeof t.root_message_id === 'string' && { root_message_id: t.root_message_id }),
        ...(typeof t.active_head_id === 'string' && { active_head_id: t.active_head_id }),
        ...(t.title_source === 'user' && { title_source: 'user' as const }),
        ...(!holdsSecret(settings) && Object.keys(settings).length > 0 && { settings: settings as never }),
      });
      await d.threads.setFields(d.workspaceId, id, {
        ...(Array.isArray(t.tags) && { tags: t.tags as string[] }),
        ...(typeof t.pinned_at === 'string' && { pinned_at: t.pinned_at }),
        ...(typeof t.archived_at === 'string' && { archived_at: t.archived_at }),
      });
      for (const b of (Array.isArray(info.branches) ? info.branches : []) as Record<string, unknown>[]) {
        await d.branches.create({
          id: String(b.id),
          thread_id: id,
          name: String(b.name),
          color: b.color as never,
          head_message_id: String(b.head_message_id),
          fork_message_id: String(b.fork_message_id),
          created_by: b.created_by === 'suggestion' ? 'suggestion' : 'user',
        });
        if (typeof b.archived_at === 'string') await d.branches.patch(String(b.id), { archived: true });
        p.add('branches');
      }
      for (const s of (Array.isArray(info.summaries) ? info.summaries : []) as Record<string, unknown>[]) {
        await d.branches.addSummary({
          id: String(s.id),
          thread_id: id,
          upto_message_id: String(s.upto_message_id),
          kind: s.kind === 'compaction' ? 'compaction' : 'tldr',
          content: String(s.content ?? ''),
          tokens: Number(s.tokens ?? 0),
          model_id: String(s.model_id ?? 'imported'),
          ...(typeof s.level === 'string' && { level: s.level as never }),
          ...(typeof s.for_window === 'number' && { for_window: s.for_window }),
        });
      }
      p.add('threads');
      p.addMessages(n);
    } catch (err) {
      // Whole or not at all: take back what this thread had written.
      await d.threads.deleteThread(id).catch(() => false);
      await d.threads.purge([id]).catch(() => []);
      await d.images.deleteThread(id, 0).catch(() => 0);
      p.skipped({
        what: `The thread “${String(t.title)}”`,
        why: `It could not be imported (${err instanceof Error ? err.message : 'unknown error'}). Nothing of it was kept.`,
      });
    }
  }

  /* ---- sources and mail ---------------------------------------------------------- */

  private async sources(
    o: OpenedExport,
    nbMap: Map<string, string>,
    into: string | undefined,
    p: ImportProgress,
    cancel: Cancel,
  ) {
    const d = this.d;
    const indexAbs = inside(o.root, 'sources/index.jsonl');
    const have = new Set<string>();
    for (const s of await d.sources.list(null)) have.add(`${s.kind}|${s.title}|${s.bytes ?? ''}`);
    const entries: Record<string, unknown>[] = [];
    if (
      await stat(indexAbs).then(
        () => true,
        () => false,
      )
    ) {
      if (!(await this.verified(o, 'sources/index.jsonl', p, true))) return;
      const rl = createInterface({ input: createReadStream(indexAbs, 'utf8'), crlfDelay: Infinity });
      for await (const line of rl) if (line.trim()) entries.push(rec(JSON.parse(line)));
    }
    const homes = (e: Record<string, unknown>): string[] => {
      const list = (Array.isArray(e.notebooks) ? e.notebooks : []) as { id: string }[];
      const out = into ? [into] : list.map((n) => nbMap.get(n.id)).filter((x): x is string => !!x);
      return [...new Set(out)];
    };
    const key = (e: Record<string, unknown>) => `${String(e.kind)}|${String(e.title)}|${e.bytes ?? ''}`;

    const mail = new Map<number, Record<string, unknown>>();
    for (const e of entries) if (typeof e.mbox_message === 'number') mail.set(e.mbox_message, e);

    for (const e of entries) {
      cancel.check();
      if (typeof e.mbox_message === 'number') continue;
      if (have.has(key(e))) {
        p.alreadyHere();
        continue;
      }
      try {
        const rel = typeof e.file === 'string' ? e.file : null;
        if (e.kind === 'url' && typeof e.uri === 'string') {
          await d.sources.addUrl({ title: String(e.title), url: e.uri, notebookIds: homes(e) });
        } else if (rel) {
          const abs = await this.verified(o, rel, p);
          if (!abs) continue;
          if (e.kind === 'file')
            await d.sources.addFile({
              path: abs,
              name: String(e.original_name ?? 'file'),
              title: String(e.title),
              mime: (e.mime as string | null) ?? null,
              notebookIds: homes(e),
            });
          else
            await d.sources.addText({
              title: String(e.title),
              text: await readFile(abs, 'utf8'),
              notebookIds: homes(e),
            });
        } else continue;
        have.add(key(e));
        p.add('sources');
      } catch (err) {
        p.skipped({
          what: `The source “${String(e.title)}”`,
          why: `It could not be added (${err instanceof Error ? err.message : 'unknown error'}).`,
        });
      }
    }

    if (mail.size > 0) {
      const mbox = await this.verified(o, 'mail/mail.mbox', p);
      if (!mbox) return;
      const tmp = await mkdtemp(join(tmpdir(), 'ancile-mail-'));
      try {
        let i = 0;
        for await (const m of mboxMessages(mbox)) {
          cancel.check();
          const e = mail.get(i++);
          if (!e) continue;
          if (m.sha256 !== e.mbox_sha256) {
            p.skipped({
              what: `The mail “${String(e.title)}”`,
              why: 'It does not match its hash, so it was skipped.',
            });
            continue;
          }
          if (have.has(key(e))) {
            p.alreadyHere();
            continue;
          }
          const name = String(e.original_name ?? 'message.eml');
          const file = join(tmp, `${i}.eml`);
          await writeFile(file, Buffer.from(m.eml, 'latin1'));
          try {
            await d.sources.addFile({
              path: file,
              name,
              title: String(e.title),
              mime: 'message/rfc822',
              notebookIds: homes(e),
            });
            have.add(key(e));
            p.add('mail');
          } catch (err) {
            p.skipped({
              what: `The mail “${String(e.title)}”`,
              why: `It could not be added (${err instanceof Error ? err.message : 'unknown error'}).`,
            });
          }
        }
      } finally {
        await rm(tmp, { recursive: true, force: true });
      }
    }
  }

  /* ---- memory: proposals only ---------------------------------------------------- */

  private async memory(
    o: OpenedExport,
    nbMap: Map<string, string>,
    slugs: Map<string, string>,
    into: string | undefined,
    p: ImportProgress,
    cancel: Cancel,
  ) {
    const walk = async (rel: string): Promise<string[]> => {
      const out: string[] = [];
      for (const ent of await readdir(join(o.root, ...rel.split('/')), { withFileTypes: true }).catch(
        () => [],
      )) {
        const r = `${rel}/${ent.name}`;
        if (ent.isDirectory()) out.push(...(await walk(r)));
        else out.push(r);
      }
      return out;
    };
    for (const rel of await walk('memory')) {
      cancel.check();
      const path = rel.slice('memory/'.length);
      let target: Parameters<MemoryPort['propose']>[0]['target'] | null = null;
      const proj = /^PROJECTS\/(.+)\.md$/.exec(path);
      if (proj) {
        const nb = into ?? nbMap.get(slugs.get(proj[1] as string) ?? '');
        if (nb) target = { kind: 'notebook', notebook_id: nb };
      } else if (path === 'USER.md') target = { kind: 'user' };
      else if (path === 'AGENTS.md') target = { kind: 'agents' };
      if (!target) {
        p.skipped({
          what: `memory/${path}`,
          why: 'There is no place here to propose it to, so it was left out.',
        });
        continue;
      }
      const abs = await this.verified(o, rel, p);
      if (!abs) continue;
      const r = await this.d.memory.propose({
        text: await readFile(abs, 'utf8'),
        filename: path.split('/').pop() ?? 'memory.md',
        target,
      });
      if (r.proposed > 0) p.add('memory_files');
    }
  }

  /* ---- settings, automations, flows ---------------------------------------------- */

  private async structure(o: OpenedExport, nbMap: Map<string, string>, p: ImportProgress, cancel: Cancel) {
    const d = this.d;
    const settings = await this.verified(o, 'settings.json', p, true);
    if (settings) {
      let protectedCount = 0;
      for (const s of JSON.parse(await readFile(settings, 'utf8')) as { key: string; value: unknown }[]) {
        cancel.check();
        if (looksSecret(s.key) || holdsSecret(s.value)) continue;
        if (PROTECTED_SETTING.test(s.key)) {
          protectedCount++;
          continue;
        }
        if (await d.settings.has(s.key)) {
          p.alreadyHere();
          continue;
        }
        await d.settings.set(s.key, s.value);
        p.add('settings');
      }
      if (protectedCount > 0)
        p.skipped({
          what: `${protectedCount} permission and privacy ${protectedCount === 1 ? 'setting' : 'settings'}`,
          why: 'An import never changes what may run or leave this computer. Set them yourself in Settings.',
        });
    }
    const autos = await this.verified(o, 'automations.json', p, true);
    if (autos) {
      for (const a of JSON.parse(await readFile(autos, 'utf8')) as {
        id: string;
        kind: string;
        title: string | null;
        cron: string | null;
        config: unknown;
      }[]) {
        cancel.check();
        if (await d.automations.add(a)) p.add('automations');
        else p.alreadyHere();
      }
    }
    const flows = (await readdir(join(o.root, 'flows')).catch(() => [])) as string[];
    for (const f of flows) {
      cancel.check();
      const abs = await this.verified(o, `flows/${f}`, p);
      if (!abs) continue;
      const fl = rec(JSON.parse(await readFile(abs, 'utf8')));
      const scope = fl.scope as 'workspace' | 'notebook' | 'thread';
      const ref = scope === 'notebook' ? (nbMap.get(String(fl.scope_ref)) ?? null) : null;
      if (scope === 'thread' || (scope === 'notebook' && !ref)) continue;
      const made = await d.flows.add({
        name: String(fl.name),
        description: String(fl.description ?? ''),
        scope,
        scope_ref: scope === 'notebook' ? ref : null,
        graph: fl.graph,
      });
      if (made) p.add('flows');
      else p.alreadyHere();
    }
  }
}
