/**
 * ------------------------------------------------------------------
 *  Title    |  Reach: routes
 *  Ref      |  RP2b · docs/fragments/api/rp2b-reach.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What the notebook's folders view and the link card
 *           |  call: the folders of a notebook, linking and
 *           |  unlinking, suggestions from a message or a drop, the
 *           |  answer to an offer, a blocked reach, and the file
 *           |  just downloaded.
 *  How      |  Every route that changes something is the paired
 *           |  browser's alone (`/notebooks/:id/folders…` and
 *           |  `/reach…` are in http/localAuth.ts SESSION_WRITES), so
 *           |  a script holding the install key cannot widen reach.
 *  Note     |  The path never goes into a log line.
 * ------------------------------------------------------------------
 */

import {
  AnswerOfferRequest,
  BlockedReachRequest,
  BringInRequest,
  FindDownloadRequest,
  LinkFolderRequest,
  type NotebookFolders,
  SuggestReachRequest,
} from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import { notFound } from '../obs/errors';
import { bringIn, type DownloadsDeps, findDownloads } from './downloads';
import { reachErrors } from './errors';
import { ensureScratch } from './scratch';
import { type ReachService, scratchFolder } from './service';

export interface ReachRouteDeps {
  reach: ReachService;
  downloads: DownloadsDeps;
  notebooks: { get(id: string): Promise<{ id: string } | undefined> };
  workspaceDir: string;
  /** The notebook's project folder when it has a usable one. */
  projectDir(notebookId: string): Promise<string | null>;
}

export function reachRoutes(d: ReachRouteDeps) {
  const r = new Hono<AppEnv>();
  const known = async (id: string) => {
    if (!(await d.notebooks.get(id))) throw notFound('That notebook');
    return id;
  };

  r.get('/notebooks/:id/folders', async (c) => {
    const id = await known(c.req.param('id'));
    const thread = c.req.query('thread_id');
    const scratch = thread ? await ensureScratch(d.workspaceDir, thread) : null;
    return c.json((await d.reach.folders(id, scratch)) satisfies NotebookFolders);
  });

  r.post('/notebooks/:id/folders/link', async (c) => {
    const id = await known(c.req.param('id'));
    const b = await body(c, LinkFolderRequest);
    return c.json(
      await d.reach.link({ notebookId: id, path: b.path, mode: b.mode, origin: b.origin, source: 'person' }),
    );
  });

  r.delete('/notebooks/:id/folders/:linkId', async (c) => {
    const id = await known(c.req.param('id'));
    if (!(await d.reach.unlink(id, c.req.param('linkId')))) throw notFound('That link');
    return c.body(null, 204);
  });

  /** What the notebook's own project files point at: offered as links. */
  r.post('/notebooks/:id/folders/scan', async (c) =>
    c.json({ offers: await d.reach.fromCode(await known(c.req.param('id'))) }),
  );

  r.post('/reach/suggest', async (c) => {
    const b = await body(c, SuggestReachRequest);
    const notebookId = await known(b.notebook_id);
    const threadId = b.thread_id ?? null;
    const offers = [];
    let download = false;
    if (b.text) {
      const m = await d.reach.fromMessage({ notebookId, threadId, text: b.text });
      offers.push(...m.offers);
      download = m.download;
    }
    if (b.dropped?.length)
      offers.push(...(await d.reach.fromDrop({ notebookId, threadId, paths: b.dropped })));
    if (b.claude_code_cwd) {
      const o = await d.reach.fromClaudeCode({ notebookId, threadId, cwd: b.claude_code_cwd });
      if (o) offers.push(o);
    }
    return c.json({ offers, download });
  });

  r.post('/reach/offers/:id/answer', async (c) => {
    const b = await body(c, AnswerOfferRequest);
    return c.json(await d.reach.answer(c.req.param('id'), b.answer, b.mode));
  });

  r.post('/reach/blocked', async (c) => {
    const b = await body(c, BlockedReachRequest);
    const notebookId = await known(b.notebook_id);
    return c.json(
      await d.reach.blocked({
        notebookId,
        threadId: b.thread_id ?? null,
        runId: b.run_id ?? null,
        path: b.path,
        ...(b.write && { write: true }),
      }),
    );
  });

  r.post('/reach/downloads/find', async (c) => {
    const b = await body(c, FindDownloadRequest);
    await known(b.notebook_id);
    return c.json(await findDownloads(d.downloads, { agreed: b.agreed, ...(b.hint && { hint: b.hint }) }));
  });

  r.post('/reach/downloads/bring-in', async (c) => {
    const b = await body(c, BringInRequest);
    const notebookId = await known(b.notebook_id);
    const project = await d.projectDir(notebookId);
    let destDir: string;
    let folder: 'project' | 'scratch';
    if (project) {
      destDir = `${project}${project.includes('\\') ? '\\' : '/'}from-downloads`;
      folder = 'project';
    } else if (b.thread_id) {
      destDir = await ensureScratch(d.workspaceDir, b.thread_id);
      folder = 'scratch';
    } else
      throw reachErrors.downloadRefused(
        'Open a thread in this notebook first, or set a project folder, so the file has somewhere to go.',
      );
    const name = await bringIn(d.downloads, { name: b.name, destDir });
    return c.json({ relative_path: folder === 'project' ? `from-downloads/${name}` : name, folder });
  });

  // The scratch folder's place, for a client that wants to show it (it is made when a thread asks for the folders).
  r.get('/threads/:id/scratch', (c) => c.json({ path: scratchFolder(d.workspaceDir, c.req.param('id')) }));

  return r;
}
