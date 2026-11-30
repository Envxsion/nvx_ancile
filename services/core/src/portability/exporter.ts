/**
 * ------------------------------------------------------------------
 *  Title    |  Export: everything, or one notebook, in open formats
 *  Ref      |  0.2.0 row EX1 · DESIGN.md §6.8
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Write what you keep as a plain folder anyone can read
 *           |  without NVX Ancile: Markdown per thread and note, JSON
 *           |  for the structure, mbox for mail, the original files
 *           |  and images, and one manifest with counts and hashes.
 *  How      |  Streams. Threads are paged, a thread's messages are
 *           |  read in batches of 100 and written as they come
 *           |  (messages.jsonl), originals are piped to disk. Nothing
 *           |  holds a whole workspace. The folder is written as
 *           |  <name>.partial and renamed when whole; Cancel or a
 *           |  failure removes it. The disk is checked first.
 *  Note     |  Never exported: secrets and keys, grants and permission
 *           |  rules, run logs and traces, Recently deleted items.
 *           |  Private notebooks only when asked. Every one is named
 *           |  in the manifest's left_out.
 * ------------------------------------------------------------------
 */

import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import {
  EMPTY_COUNTS,
  EXPORT_FORMAT,
  EXPORT_VERSION,
  type ExportCounts,
  type ExportManifest,
  type ExportRequest,
  type LeftOut,
  type Part,
} from '@nvx/contracts';
import { ulid } from 'ulid';
import type { ImageStore } from '../images/store';
import type { NotebookRecord, NotebookRepo } from '../notebooks/repo';
import { ensureFreeSpace, type StatFs } from '../system/disk';
import type { BranchStore } from '../threads/branches';
import type { MessageRecord, ThreadRecord, ThreadRepo } from '../threads/repo';
import { ExportFolder, frontMatter, holdsSecret, imageExt, looksSecret, mboxEntry, safeName } from './format';
import type {
  AutomationPort,
  Cancel,
  FlowPort,
  MemoryPort,
  SettingsPort,
  SourceInfo,
  SourcePort,
} from './ports';

export interface ExporterDeps {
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
  /** True when the notebook is private (scopes/resolve.ts). */
  isPrivate: (notebookId: string) => Promise<boolean>;
  /** The folder exports are written to. */
  exportsDir: string;
  statfs?: StatFs;
  now?: () => Date;
  /** Messages read at once for one thread. */
  batch?: number;
  /**
   * TODO(phase-6): Pro seam. Free exports leave it empty.
   */
  extraSections?: { id: string; write: (folder: ExportFolder) => Promise<void> }[];
}

export interface Progress {
  phase(label: string): void;
  total(n: number): void;
  tick(by?: number): void;
  count(patch: Partial<ExportCounts>): void;
}

const MAIL = (s: SourceInfo) => s.kind === 'file' && (s.mime === 'message/rfc822' || /\.eml$/i.test(s.title));

const PAGE = 200;

export const README = `# NVX Ancile export

This folder holds your notebooks, threads, notes, sources and settings in open formats.
You do not need NVX Ancile to read it.

- manifest.json: the format version, counts, what was left out and why.
- files.jsonl: every file here with its size and sha256.
- notebooks/<name>/threads/<id>/thread.md: each thread as Markdown (the branch you were on).
- notebooks/<name>/threads/<id>/thread.json and messages.jsonl: every message, branch and summary.
- notebooks/<name>/notes/: your notes as Markdown.
- sources/ and mail/mail.mbox: the original files, and mail as an mbox.
- images/: images by content hash.
- memory/: memory as Markdown.
- settings.json, automations.json, flows/: your preferences, automations and flows.

Keys, tokens and passwords are never exported.
`;

export class Exporter {
  constructor(private readonly d: ExporterDeps) {}

  /** Run an export; returns the folder written. Throws AncileError, or Cancelled, after cleaning up. */
  async run(
    req: ExportRequest,
    progress: Progress,
    cancel: Cancel,
  ): Promise<{ path: string; manifest: ExportManifest }> {
    const d = this.d;
    const now = (d.now?.() ?? new Date()).toISOString();
    const id = ulid();
    const name = `ancile-export-${now.slice(0, 10)}-${id.slice(-6).toLowerCase()}`;
    const final = join(d.exportsDir, name);
    const partial = `${final}.partial`;
    const counts: ExportCounts = { ...EMPTY_COUNTS };
    const leftOut: LeftOut[] = [];

    progress.phase('Checking space');
    const all = await d.notebooks.list(d.workspaceId);
    const chosen =
      req.scope.kind === 'notebook'
        ? all.filter((n) => n.id === (req.scope as { notebook_id: string }).notebook_id)
        : all;
    const included: NotebookRecord[] = [];
    let privateLeft = 0;
    for (const n of chosen) {
      if (!req.include_private && (await d.isPrivate(n.id))) privateLeft++;
      else included.push(n);
    }
    if (privateLeft > 0)
      leftOut.push({
        what: `${privateLeft} private ${privateLeft === 1 ? 'notebook' : 'notebooks'}`,
        why: 'Private notebooks are left out unless you choose to include them.',
      });
    leftOut.push(
      { what: 'Keys, tokens and passwords', why: 'Secrets never leave the place they are kept.' },
      {
        what: 'Permission rules and grants',
        why: 'What agents may do is set on each computer, never carried over.',
      },
      { what: 'Run logs and traces', why: 'They describe one computer, not your work.' },
      { what: 'Recently deleted items', why: 'You deleted them; an export holds what you keep.' },
    );

    const ids = included.map((n) => n.id);
    const sourceList = await d.sources.list(req.scope.kind === 'workspace' ? null : ids);
    const sourceBytes = sourceList.reduce((n, s) => n + (s.bytes ?? 0), 0);
    const counted = await d.threads.countByNotebook(d.workspaceId);
    const threadEstimate = ids.reduce((n, i) => n + (counted.get(i) ?? 0), 0);
    await mkdir(d.exportsDir, { recursive: true });
    await ensureFreeSpace(d.exportsDir, sourceBytes + threadEstimate * 64 * 1024 + 5_000_000, 'this export', {
      ...(d.statfs && { statfs: d.statfs }),
    });
    cancel.check();

    await rm(partial, { recursive: true, force: true });
    await mkdir(partial, { recursive: true });
    const folder = new ExportFolder(partial);
    try {
      progress.total(threadEstimate);
      await this.notebooksAndThreads(req, included, folder, counts, leftOut, progress, cancel);
      progress.phase('Notes');
      await this.notes(included, folder, counts, cancel);
      progress.phase('Sources');
      await this.sourcesAndMail(sourceList, included, folder, counts, leftOut, cancel);
      progress.phase('Memory');
      await this.memory(req, folder, counts, cancel);
      progress.phase('Settings, flows and automations');
      await this.structure(req, included, folder, counts, leftOut, cancel);
      const sections: string[] = [];
      for (const s of d.extraSections ?? []) {
        await s.write(folder);
        sections.push(s.id);
      }
      await folder.text('README.md', README);
      const idx = await folder.finish();
      counts.files = folder.files;
      counts.bytes = folder.bytes;
      const manifest: ExportManifest = {
        format: EXPORT_FORMAT,
        version: EXPORT_VERSION,
        export_id: id,
        created_at: now,
        scope: req.scope,
        include_private: req.include_private,
        counts,
        left_out: leftOut,
        files_sha256: idx.sha256,
        sections,
      };
      await writeFile(join(partial, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
      await rm(final, { recursive: true, force: true });
      await rename(partial, final);
      progress.count(counts);
      return { path: final, manifest };
    } catch (err) {
      folder.abort();
      await rm(partial, { recursive: true, force: true }).catch(() => undefined);
      throw err;
    }
  }

  /* ---- notebooks and threads ----------------------------------------------------- */

  private async notebooksAndThreads(
    req: ExportRequest,
    included: NotebookRecord[],
    folder: ExportFolder,
    counts: ExportCounts,
    leftOut: LeftOut[],
    progress: Progress,
    cancel: Cancel,
  ) {
    const d = this.d;
    progress.phase('Threads');
    const slugOf = new Map<string, string>();
    for (const n of included) {
      slugOf.set(n.id, n.slug);
      await folder.text(
        `notebooks/${n.slug}/notebook.json`,
        `${JSON.stringify({ ...n, private: await d.isPrivate(n.id) }, null, 2)}\n`,
      );
      counts.notebooks += 1;
    }
    const wanted = new Set(included.map((n) => n.id));
    const writtenImages = new Set<string>();
    let seen = 0;
    for (const archived of [false, true]) {
      let cursor: string | null = null;
      for (;;) {
        const page: ThreadRecord[] = (await d.threads.listThreads(d.workspaceId, {
          archived,
          limit: PAGE,
          cursor,
          ...(req.scope.kind === 'notebook' && { notebookId: req.scope.notebook_id }),
        })) as ThreadRecord[];
        for (const t of page) {
          cancel.check();
          const nb = t.notebook_id;
          if (nb && !wanted.has(nb)) continue;
          if (!nb && req.scope.kind === 'notebook') continue;
          const home = nb ? `notebooks/${slugOf.get(nb)}` : 'unfiled';
          await this.thread(
            t,
            `${home}/threads/${safeName(t.id)}`,
            nb ? (slugOf.get(nb) ?? null) : null,
            folder,
            counts,
            writtenImages,
          );
          seen += 1;
          progress.tick();
        }
        if (page.length < PAGE) break;
        const last = page[page.length - 1] as ThreadRecord;
        cursor = `${last.updated_at}|${last.id}`;
      }
    }
    progress.total(seen);
    if (req.scope.kind === 'notebook')
      leftOut.push({ what: 'Threads outside this notebook', why: 'You exported one notebook.' });
  }

  private async thread(
    t: ThreadRecord,
    dir: string,
    notebookSlug: string | null,
    folder: ExportFolder,
    counts: ExportCounts,
    writtenImages: Set<string>,
  ) {
    const d = this.d;
    const batch = d.batch ?? 100;
    const skeleton = await d.threads.skeleton(t.id);
    // The branch you were on: the active head and its ancestors (ids only, so this stays small).
    const parent = new Map(skeleton.map((n) => [n.id, n.parent_id]));
    const onBranch = new Set<string>();
    for (let at: string | null | undefined = t.active_head_id; at && !onBranch.has(at); at = parent.get(at))
      onBranch.add(at);

    // archived: true lists the live names and the archived ones together.
    const branches = await d.branches.list(t.id, { archived: true });
    const summaries = await d.branches.summaries(t.id);
    const imgs = await d.images.forThread(t.id);
    const imageFile = new Map<string, string>();
    for (const im of imgs) {
      const rel = `images/${im.sha256}.${imageExt(im.mime)}`;
      imageFile.set(im.id, rel);
      if (writtenImages.has(im.sha256)) continue;
      const got = await d.images.get(im.id);
      if (!got) continue;
      writtenImages.add(im.sha256);
      await folder.stream(rel, Readable.from([got.bytes]));
      counts.images += 1;
    }

    const jsonl = await folder.open(`${dir}/messages.jsonl`);
    const md = await folder.open(`${dir}/thread.md`);
    try {
      const up = '../'.repeat(`${dir}/thread.md`.split('/').length - 1);
      await md.write(
        `${frontMatter({
          id: t.id,
          title: t.title,
          notebook: notebookSlug,
          created: t.created_at,
          updated: t.updated_at,
          tags: t.tags ?? [],
          messages: skeleton.length,
          branches: branches.length,
        })}# ${t.title}\n\n`,
      );
      for (let i = 0; i < skeleton.length; i += batch) {
        const ids = skeleton.slice(i, i + batch).map((n) => n.id);
        const rows = await d.threads.messagesByIds(t.id, ids);
        for (const m of rows) {
          await jsonl.write(`${JSON.stringify(m)}\n`);
          if (onBranch.has(m.id)) await md.write(messageMarkdown(m, imageFile, up));
          counts.messages += 1;
        }
      }
      await jsonl.done();
      await md.done();
    } catch (err) {
      jsonl.abort();
      md.abort();
      throw err;
    }
    await folder.text(
      `${dir}/thread.json`,
      `${JSON.stringify(
        {
          thread: { ...t, notebook_slug: notebookSlug },
          branches,
          summaries,
          images: imgs.map((im) => ({ ...im, file: imageFile.get(im.id) })),
          message_count: skeleton.length,
        },
        null,
        2,
      )}\n`,
    );
    counts.threads += 1;
    counts.branches += branches.length;
  }

  /* ---- notes --------------------------------------------------------------------- */

  private async notes(
    included: NotebookRecord[],
    folder: ExportFolder,
    counts: ExportCounts,
    cancel: Cancel,
  ) {
    for (const n of included) {
      for (const note of await this.d.notebooks.notes(n.id)) {
        cancel.check();
        await folder.text(
          `notebooks/${n.slug}/notes/${safeName(note.id)}.md`,
          `${frontMatter({
            id: note.id,
            title: note.title,
            kind: note.kind,
            notebook: n.slug,
            from_message: note.from_message_id ?? null,
            created: note.created_at,
            updated: note.updated_at,
          })}${note.content_md}\n`,
        );
        counts.notes += 1;
      }
    }
  }

  /* ---- sources and mail ---------------------------------------------------------- */

  private async sourcesAndMail(
    list: SourceInfo[],
    included: NotebookRecord[],
    folder: ExportFolder,
    counts: ExportCounts,
    leftOut: LeftOut[],
    cancel: Cancel,
  ) {
    const d = this.d;
    const wanted = new Set(included.map((n) => n.id));
    const index = await folder.open('sources/index.jsonl');
    let mbox: Awaited<ReturnType<ExportFolder['open']>> | null = null;
    let mails = 0;
    let missing = 0;
    for (const s of list) {
      cancel.check();
      // A source kept only in left-out private notebooks stays out with them.
      const visible = s.notebooks.filter((n) => wanted.has(n.id));
      if (s.notebooks.length > 0 && visible.length === 0) continue;
      const entry: Record<string, unknown> = {
        id: s.id,
        kind: s.kind,
        title: s.title,
        uri: s.uri,
        mime: s.mime,
        bytes: s.bytes,
        tags: s.tags,
        notebooks: visible,
      };
      if (MAIL(s)) {
        const o = await d.sources.original(s.id);
        if (!o) {
          missing++;
          continue;
        }
        const chunks: Buffer[] = [];
        for await (const c of o.body as AsyncIterable<Buffer>) chunks.push(Buffer.from(c));
        const e = mboxEntry(
          Buffer.concat(chunks).toString('latin1'),
          (d.now?.() ?? new Date()).toISOString(),
        );
        mbox ??= await folder.open('mail/mail.mbox');
        await mbox.write(Buffer.from(e.text, 'latin1'));
        entry.mbox_message = mails;
        entry.mbox_sha256 = e.sha256;
        entry.original_name = o.name;
        mails += 1;
        counts.mail += 1;
      } else if (s.kind === 'file') {
        const o = await d.sources.original(s.id);
        if (!o) {
          missing++;
          continue;
        }
        const rel = `sources/${safeName(s.id)}/${safeName(o.name)}`;
        const f = await folder.stream(rel, o.body);
        entry.file = rel;
        entry.sha256 = f.sha256;
        entry.original_name = o.name;
      } else if (s.kind === 'text' || s.kind === 'thread') {
        const text = await d.sources.text(s.id);
        if (text === null) {
          missing++;
          continue;
        }
        const rel = `sources/${safeName(s.id)}/content.md`;
        const f = await folder.text(rel, text);
        entry.file = rel;
        entry.sha256 = f.sha256;
      }
      await index.write(`${JSON.stringify(entry)}\n`);
      counts.sources += 1;
    }
    await index.done();
    if (mbox) await mbox.done();
    if (missing > 0)
      leftOut.push({
        what: `${missing} ${missing === 1 ? 'source' : 'sources'} still being read, or with no original`,
        why: 'Their files were not ready. Export again once they show as ready.',
      });
  }

  /* ---- memory -------------------------------------------------------------------- */

  private async memory(req: ExportRequest, folder: ExportFolder, counts: ExportCounts, cancel: Cancel) {
    const files = await this.d.memory.files({
      notebookId: req.scope.kind === 'notebook' ? req.scope.notebook_id : null,
      includePrivate: req.include_private,
    });
    for (const f of files) {
      cancel.check();
      await folder.text(
        `memory/${f.path
          .split('/')
          .map((p) => safeName(p))
          .join('/')}`,
        f.content,
      );
      counts.memory_files += 1;
    }
  }

  /* ---- settings, flows, automations ---------------------------------------------- */

  private async structure(
    req: ExportRequest,
    included: NotebookRecord[],
    folder: ExportFolder,
    counts: ExportCounts,
    leftOut: LeftOut[],
    cancel: Cancel,
  ) {
    const d = this.d;
    const nbIds = req.scope.kind === 'workspace' ? null : included.map((n) => n.id);
    if (req.scope.kind === 'workspace') {
      const kept: { key: string; value: unknown }[] = [];
      let dropped = 0;
      for (const s of await d.settings.all()) {
        if (looksSecret(s.key) || holdsSecret(s.value)) dropped++;
        else kept.push(s);
      }
      await folder.text('settings.json', `${JSON.stringify(kept, null, 2)}\n`);
      counts.settings = kept.length;
      if (dropped > 0)
        leftOut.push({
          what: `${dropped} ${dropped === 1 ? 'setting' : 'settings'} that hold a key or token`,
          why: 'Secrets are never exported. Enter them again on the new computer.',
        });
      const autos = await d.automations.list();
      await folder.text('automations.json', `${JSON.stringify(autos, null, 2)}\n`);
      counts.automations = autos.length;
    } else {
      leftOut.push({
        what: 'Settings and automations',
        why: 'They belong to the whole workspace. Export everything to take them.',
      });
    }
    cancel.check();
    for (const f of await d.flows.list(nbIds)) {
      await folder.text(`flows/${safeName(f.id)}.json`, `${JSON.stringify(f, null, 2)}\n`);
      counts.flows += 1;
    }
  }
}

function messageMarkdown(m: MessageRecord, imageFile: Map<string, string>, up: string): string {
  const who =
    m.role === 'user' ? 'You' : m.role === 'assistant' ? 'Assistant' : m.role === 'tool' ? 'Tool' : 'System';
  const head = `## ${who} · ${m.created_at}${m.model_id ? ` · ${m.model_id}` : ''}\n\n`;
  const body = (m.parts as Part[])
    .map((p) => {
      const part = p as { type: string; text?: string; image_id?: string; alt?: string; tool?: string };
      if (part.type === 'text') return part.text ?? '';
      if (part.type === 'image') {
        const file = part.image_id ? imageFile.get(part.image_id) : undefined;
        return file ? `![${part.alt ?? ''}](${up}${file})` : '*[image]*';
      }
      if (part.type === 'tool_call') return `*[tool call${part.tool ? `: ${part.tool}` : ''}]*`;
      if (part.type === 'tool_result') return '*[tool result]*';
      return '';
    })
    .filter(Boolean)
    .join('\n\n');
  return `${head}${body}\n\n`;
}
