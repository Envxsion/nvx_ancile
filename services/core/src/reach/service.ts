/**
 * ------------------------------------------------------------------
 *  Title    |  Reach: the folders a notebook can reach
 *  Ref      |  RP2b · DESIGN §4.1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Several folders per notebook: the project folder plus
 *           |  linked ones, each read only or read and write. The
 *           |  folders are worked out from what the person does and
 *           |  offered as links; the tier decides whether an offer is
 *           |  a card, a link made on its own, or a link with a
 *           |  snapshot behind it.
 *  How      |  `link` is the person choosing a folder. `propose` is
 *           |  everything else: it vets the folder (who asked, whether
 *           |  the run is tainted, the never-linked list, whether it
 *           |  is already the person's, whether it is private), asks
 *           |  `decideHow`, and stores an offer (linked at once for a
 *           |  read, or waiting). `answer` is the person's yes or no.
 *           |  `fromMessage`, `fromCode` and `fromDrop` find
 *           |  candidates; `blocked` turns a tool's refusal into a
 *           |  one-tap fix; `linkedFor` is what the gate and the file
 *           |  tools read; `beforeWrite` takes a snapshot first.
 *  Note     |  Reach widens only from the person's own words, actions
 *           |  or code: `source` must be `person` or `own_code`, and a
 *           |  run that has read outside text proposes nothing.
 *           |  Device-only: paths are never logged or put in events.
 * ------------------------------------------------------------------
 */

import { realpath, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type {
  BlockedReach,
  LinkedFolder,
  LinkMode,
  LinkOrigin,
  LinkSource,
  NotebookFolders,
  ReachOffer,
} from '@nvx/contracts';
import { canonicalPath } from '../files/canonical';
import { isCoveredPath, isInsidePath, isSamePath } from '../files/pathrules';
import { codePointers, folderMentions, folderOfDrop, labelOf, mentionsDownload } from './detect';
import { reachErrors } from './errors';
import { decideHow, patternOf, type ReachTier } from './policy';
import { refusal, type SafetyEnv } from './safety';
import type { ReachStore } from './store';

export interface ReachDeps {
  store: ReachStore;
  home: () => string;
  dataDir: string;
  downloadsDir?: () => string;
  systemDirs?: string[];
  platform?: NodeJS.Platform;
  isPrivate(notebookId: string): Promise<boolean>;
  /** The folders the notebook's limits name (null: no limit on folders). A link never goes outside them. */
  scopeFolders?(notebookId: string): Promise<string[] | null>;
  /** Did the person take this folder out of NVX Ancile's reach? */
  excluded?(path: string): Promise<boolean>;
  tierOf(a: { notebookId: string; threadId?: string | null }): Promise<ReachTier>;
  /** Has this run (or thread) read text from outside (a page, a tool's output, a file's instructions)? */
  tainted(a: { runId?: string | null; threadId?: string | null }): Promise<boolean>;
  /** Every notebook's main folder, as it is now (usable or not). */
  mainFolders(): Promise<{ notebookId: string; path: string }[]>;
  /** The folders this person already has: recent ones, linked repositories and Claude Code folders. */
  recent(notebookId: string): Promise<string[]>;
  /** A checkpoint of a folder before a run writes in it (the undo store's baseline). */
  snapshot?(a: { runId: string; folder: string }): Promise<void>;
  /** The checkpoint after a write in such a folder. */
  step?(a: { runId: string; folder: string; call: string; tool: string }): Promise<void>;
  /** The shared workspace: a thread's scratch folder lives in it. */
  workspaceDir?: string;
  onChanged?(notebookId: string): void;
}

/** Origins whose folder must already be one the person has; a chosen or dropped folder is their own action. */
const MUST_BE_KNOWN: ReadonlySet<LinkOrigin> = new Set(['message', 'code', 'claude_code', 'blocked']);

export interface Proposal {
  notebookId: string;
  threadId?: string | null;
  runId?: string | null;
  path: string;
  mode?: LinkMode;
  origin: LinkOrigin;
  source: LinkSource;
  reason: string;
}

export class ReachService {
  private readonly snapped = new Set<string>();

  constructor(private readonly d: ReachDeps) {}

  private get platform() {
    return this.d.platform ?? process.platform;
  }

  private env(): SafetyEnv {
    const downloads = this.d.downloadsDir?.();
    return {
      home: this.d.home(),
      dataDir: this.d.dataDir,
      ...(downloads && { downloads }),
      ...(this.d.systemDirs && { systemDirs: this.d.systemDirs }),
      ...(this.d.platform && { platform: this.d.platform }),
    };
  }

  /**
   * A folder as it really is, which is how a link is vetted (`realpath`): the folders it is compared with (the ones a
   * person has, the limits, the private ones) may be spelt with a Windows short name or through a link, and as text
   * the two would never match (files/canonical.ts).
   */
  private real = (p: string) => canonicalPath(resolve(p));

  private same = (a: string, b: string) => isSamePath(a, b, this.platform, 'unknown');
  private within = (child: string, root: string) => isCoveredPath(child, root, this.platform, 'unknown');

  /* ---- reading ------------------------------------------------------------------ */

  async links(notebookId: string): Promise<LinkedFolder[]> {
    return this.d.store.links(notebookId);
  }

  /** What the gate and the file tools read: the linked folders that are there now (a missing drive is left out, not removed). */
  async linkedFor(notebookId: string): Promise<{ path: string; mode: LinkMode }[]> {
    const out: { path: string; mode: LinkMode }[] = [];
    for (const l of await this.d.store.links(notebookId)) {
      const real = await realpath(l.path).catch(() => null);
      if (real && (await stat(real).catch(() => null))?.isDirectory()) out.push({ path: real, mode: l.mode });
    }
    return out;
  }

  async folders(notebookId: string, scratch: string | null = null): Promise<NotebookFolders> {
    const main = (await this.d.mainFolders()).find((m) => m.notebookId === notebookId)?.path ?? null;
    return {
      notebook_id: notebookId,
      main: main ? { path: main, label: labelOf(main) } : null,
      linked: await this.d.store.links(notebookId),
      offers: await this.d.store.offers(notebookId, 'offered'),
      scratch,
    };
  }

  /* ---- vetting ------------------------------------------------------------------ */

  private async known(notebookId: string): Promise<string[]> {
    const mains = (await this.d.mainFolders()).map((m) => m.path);
    return Promise.all([...(await this.d.recent(notebookId)), ...mains].map(this.real));
  }

  /** The folders of private notebooks: their main folders and what is linked to them. */
  private async privateFolders(): Promise<string[]> {
    const mains = await this.d.mainFolders();
    const links = await this.d.store.allLinks();
    const out: string[] = [];
    for (const e of [
      ...mains.map((m) => ({ nb: m.notebookId, path: m.path })),
      ...links.map((l) => ({ nb: l.notebook_id, path: l.path })),
    ])
      if (await this.d.isPrivate(e.nb)) out.push(await this.real(e.path));
    return out;
  }

  private async vet(a: Pick<Proposal, 'notebookId' | 'threadId' | 'runId' | 'path' | 'origin' | 'source'>) {
    if (a.source !== 'person' && a.source !== 'own_code') throw reachErrors.notYoursToWiden();
    if (await this.d.tainted({ runId: a.runId ?? null, threadId: a.threadId ?? null }))
      throw reachErrors.notYoursToWiden();
    const real = await realpath(resolve(a.path)).catch(() => resolve(a.path));
    // The never-linked list answers first, so a folder in it is refused whether or not it exists.
    const why = refusal(real, this.env());
    if (why) throw reachErrors.neverLinked(why);
    if (!(await stat(real).catch(() => null))?.isDirectory()) throw reachErrors.notAFolder();
    if (await this.d.excluded?.(real)) throw reachErrors.neverLinked('excluded');
    // A notebook whose limits name folders reaches only those: a link is never a way round them.
    const limits = (await this.d.scopeFolders?.(a.notebookId)) ?? null;
    const scoped = limits && (await Promise.all(limits.map(this.real)));
    if (scoped !== null && !scoped.some((s) => isInsidePath(real, s, this.platform, 'unknown')))
      throw reachErrors.outsideScope();
    if (!(await this.d.isPrivate(a.notebookId)))
      for (const p of await this.privateFolders())
        if (this.within(real, p) || this.within(p, real)) throw reachErrors.privateIntoOpen();
    if (
      MUST_BE_KNOWN.has(a.origin) &&
      !(await this.known(a.notebookId)).some(
        (k) => this.within(real, k) || isInsidePath(real, k, this.platform, 'unknown'),
      )
    )
      throw reachErrors.notYours();
    return { real, label: labelOf(real) };
  }

  /** Is this folder reachable already (inside the main folder), and how is it linked now? */
  private async state(notebookId: string, real: string) {
    const mainPath = (await this.d.mainFolders()).find((m) => m.notebookId === notebookId)?.path;
    const main = mainPath ? await this.real(mainPath) : undefined;
    const inMain = !!main && this.within(real, main);
    const link = (await this.d.store.links(notebookId)).find((l) => this.within(real, l.path));
    return { inMain, link };
  }

  /* ---- linking ------------------------------------------------------------------ */

  /** The person chose this folder: link it now. */
  async link(a: {
    notebookId: string;
    path: string;
    mode: LinkMode;
    origin: LinkOrigin;
    source: LinkSource;
    threadId?: string | null;
    runId?: string | null;
  }): Promise<LinkedFolder> {
    const { real, label } = await this.vet(a);
    const s = await this.state(a.notebookId, real);
    if (s.inMain) throw reachErrors.alreadyReachable();
    const row = await this.d.store.putLink({
      notebook_id: a.notebookId,
      path: real,
      label,
      mode: a.mode,
      origin: a.origin,
    });
    this.d.onChanged?.(a.notebookId);
    return row;
  }

  async unlink(notebookId: string, id: string): Promise<boolean> {
    const gone = await this.d.store.removeLink(notebookId, id);
    if (gone) this.d.onChanged?.(notebookId);
    return !!gone;
  }

  /** An offer made from something the person did. Returns null when there is nothing to offer. */
  async propose(a: Proposal): Promise<ReachOffer | null> {
    const { real, label } = await this.vet(a);
    const mode: LinkMode = a.mode ?? 'read';
    const s = await this.state(a.notebookId, real);
    if (s.inMain) return null;
    if (s.link && (s.link.mode === 'write' || mode === 'read')) return null;
    const pattern = patternOf(a.origin, mode, real.toLowerCase());
    const learned = await this.d.store.answers(a.notebookId, pattern);
    const how = decideHow({
      tier: await this.d.tierOf({ notebookId: a.notebookId, threadId: a.threadId ?? null }),
      mode,
      origin: a.origin,
      ...learned,
    });
    if (how === 'none') return null;
    const linkedNow = how === 'linked_read' || how === 'linked_write';
    // One card per folder and mode: asking again while it waits shows the same card, not a second one.
    if (!linkedNow) {
      const waiting = (await this.d.store.offers(a.notebookId, 'offered')).find(
        (o) => this.same(o.path, real) && o.mode === mode && o.how === how,
      );
      if (waiting) return waiting;
    }
    const offer = await this.d.store.putOffer({
      notebook_id: a.notebookId,
      thread_id: a.threadId ?? null,
      path: real,
      label,
      mode,
      origin: a.origin,
      reason: a.reason,
      how,
      state: linkedNow ? 'linked' : 'offered',
    });
    if (linkedNow) {
      await this.d.store.putLink({ notebook_id: a.notebookId, path: real, label, mode, origin: a.origin });
      this.d.onChanged?.(a.notebookId);
    }
    return offer;
  }

  /** The person's yes or no on an offer. A yes links (read, or read and write when `mode` says so). */
  async answer(
    offerId: string,
    answer: 'yes' | 'no',
    mode?: LinkMode,
    ctx: { threadId?: string | null; runId?: string | null } = {},
  ): Promise<{ offer: ReachOffer; link: LinkedFolder | null }> {
    const offer = await this.d.store.offer(offerId);
    if (offer?.state !== 'offered') throw reachErrors.offerGone();
    const asked = { threadId: ctx.threadId ?? offer.thread_id, runId: ctx.runId ?? null };
    if (await this.d.tainted(asked)) throw reachErrors.notYoursToWiden();
    const chosen = mode ?? offer.mode;
    await this.d.store.bump(
      offer.notebook_id,
      patternOf(offer.origin, offer.mode, offer.path.toLowerCase()),
      answer,
    );
    if (answer === 'no') {
      await this.d.store.setOfferState(offer.id, 'declined');
      return { offer: { ...offer, state: 'declined' }, link: null };
    }
    const link = await this.link({
      notebookId: offer.notebook_id,
      path: offer.path,
      mode: chosen,
      origin: offer.origin,
      source: 'person',
      ...asked,
    });
    await this.d.store.setOfferState(offer.id, 'linked', chosen);
    return { offer: { ...offer, mode: chosen, state: 'linked' }, link };
  }

  /* ---- finding candidates ------------------------------------------------------------ */

  /** Offer each folder, skipping the ones that cannot be offered (the reason is not interesting to the person). */
  private async offerAll(
    paths: string[],
    base: Omit<Proposal, 'path' | 'reason'>,
    reason: (label: string) => string,
  ) {
    const offers: ReachOffer[] = [];
    for (const path of paths) {
      try {
        const o = await this.propose({ ...base, path, reason: reason(labelOf(path)) });
        if (o) offers.push(o);
      } catch {
        // A refused folder is simply not offered; the refusal is already the answer.
      }
    }
    return offers;
  }

  /** The person's own message: folders and repositories it names, and whether it talks about a download. */
  async fromMessage(a: {
    notebookId: string;
    threadId?: string | null;
    runId?: string | null;
    text: string;
  }) {
    if (await this.d.tainted({ runId: a.runId ?? null, threadId: a.threadId ?? null }))
      return { offers: [], download: false };
    const named = folderMentions(a.text, await this.known(a.notebookId));
    const offers = await this.offerAll(
      named,
      {
        notebookId: a.notebookId,
        threadId: a.threadId ?? null,
        runId: a.runId ?? null,
        origin: 'message',
        source: 'person',
      },
      (l) => `You named ${l} in your message.`,
    );
    return { offers, download: mentionsDownload(a.text) };
  }

  /** What the person's own project files point at (a local dependency, a compose build path, a local submodule). */
  async fromCode(notebookId: string): Promise<ReachOffer[]> {
    const main = (await this.d.mainFolders()).find((m) => m.notebookId === notebookId)?.path;
    if (!main) return [];
    return this.offerAll(
      await codePointers(main),
      { notebookId, origin: 'code', source: 'own_code' },
      (l) => `Your project points at ${l}.`,
    );
  }

  /** Files the person dropped in: the folder each is in (a file in Downloads is brought in, not linked). */
  async fromDrop(a: {
    notebookId: string;
    threadId?: string | null;
    paths: string[];
  }): Promise<ReachOffer[]> {
    const folders: string[] = [];
    const downloads = this.d.downloadsDir?.();
    for (const p of a.paths) {
      const f = await folderOfDrop(p);
      if (!f || (downloads && this.within(f, downloads))) continue;
      if (!folders.some((x) => this.same(x, f))) folders.push(f);
    }
    return this.offerAll(
      folders,
      { notebookId: a.notebookId, threadId: a.threadId ?? null, origin: 'drag', source: 'person' },
      (l) => `You dropped a file from ${l}.`,
    );
  }

  /** Claude Code was opened in a folder for this notebook. */
  async fromClaudeCode(a: {
    notebookId: string;
    threadId?: string | null;
    cwd: string;
  }): Promise<ReachOffer | null> {
    try {
      return await this.propose({
        ...a,
        path: a.cwd,
        origin: 'claude_code',
        source: 'person',
        reason: `You opened Claude Code in ${labelOf(a.cwd)}.`,
      });
    } catch {
      return null;
    }
  }

  /* ---- a blocked reach ------------------------------------------------------------------ */

  /**
   * A tool could not reach `path`. If it is inside a folder the person already has, the answer is a card with a
   * one-tap link; otherwise it says so plainly. A thread that has read outside text gets the sentence and no card.
   */
  async blocked(a: {
    notebookId: string;
    threadId?: string | null;
    runId?: string | null;
    path: string;
    write?: boolean;
  }): Promise<BlockedReach> {
    const target = resolve(a.path);
    const known = (await this.known(a.notebookId)).filter((k) => this.within(target, k));
    known.sort((x, y) => y.length - x.length);
    const folder = known[0];
    const label = folder ? labelOf(folder) : labelOf(dirname(target));
    const tainted = await this.d.tainted({ runId: a.runId ?? null, threadId: a.threadId ?? null });
    if (!folder || tainted) {
      const why = tainted
        ? 'This thread has read outside text, so NVX Ancile will not offer to link it. Link it yourself from the notebook’s folders.'
        : 'It is not one of your folders yet. Link it yourself from the notebook’s folders.';
      return { text: `I can't reach ${label}. ${why}`, offer: null, known: !!folder };
    }
    const mode: LinkMode = a.write ? 'write' : 'read';
    let offer: ReachOffer | null = null;
    try {
      offer = await this.propose({
        notebookId: a.notebookId,
        threadId: a.threadId ?? null,
        runId: a.runId ?? null,
        path: folder,
        mode,
        origin: 'blocked',
        source: 'person',
        reason: `A tool needed ${label}.`,
      });
    } catch {
      offer = null;
    }
    if (!offer)
      return {
        text: `I can't reach ${label}. Link it yourself from the notebook’s folders.`,
        offer: null,
        known: true,
      };
    return {
      text: a.write
        ? `I can't change files in ${label} yet. Link it for writing?`
        : `I can't reach ${label} yet. Link it?`,
      offer,
      known: true,
    };
  }

  /* ---- writes: a snapshot first ------------------------------------------------------------ */

  /** The folder a write at `path` is covered in: a read and write link, or the thread's scratch folder; else none. */
  private async coveredFolder(notebookId: string, path: string): Promise<string | null> {
    const target = resolve(path);
    const link = (await this.d.store.links(notebookId)).find(
      (l) => l.mode === 'write' && this.within(target, l.path),
    );
    if (link) return link.path;
    const ws = this.d.workspaceDir;
    if (!ws) return null;
    const root = join(ws, 'scratch');
    if (!this.within(target, root) || this.same(target, root)) return null;
    const first = target.slice(root.length).split(/[\\/]/).find(Boolean);
    return first ? join(root, first) : null;
  }

  /** Before a run writes in a linked folder or scratch (once per run and folder): the undo store's baseline, so one click undoes it. */
  async beforeWrite(a: { runId: string; notebookId: string; path: string }): Promise<boolean> {
    if (!this.d.snapshot) return false;
    const folder = await this.coveredFolder(a.notebookId, a.path);
    if (!folder) return false;
    const key = `${a.runId}|${folder.toLowerCase()}`;
    if (this.snapped.has(key)) return false;
    this.snapped.add(key);
    await this.d.snapshot({ runId: a.runId, folder });
    return true;
  }

  /** After the write: the checkpoint that makes it one undo step. */
  async afterWrite(a: {
    runId: string;
    notebookId: string;
    path: string;
    call: string;
    tool: string;
  }): Promise<boolean> {
    const folder = await this.coveredFolder(a.notebookId, a.path);
    if (!folder || !this.d.step) return false;
    await this.d.step({ runId: a.runId, folder, call: a.call, tool: a.tool });
    return true;
  }
}

/** The folder a thread can always write: inside the shared workspace, so no reach rule ever stands in its way. */
export const scratchFolder = (workspaceDir: string, threadId: string): string =>
  join(workspaceDir, 'scratch', threadId);
