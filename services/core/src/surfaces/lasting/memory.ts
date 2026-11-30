/**
 * ------------------------------------------------------------------
 *  Title    |  The memory card: show it, keep it, choose, take it back
 *  Ref      |  roadmap DI1, GU1, M2 · DI3f
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Keep a line of memory only when the person presses Keep,
 *           |  and only through the memory module: its proposal, its
 *           |  decision, its git commit and its Undo. What a model or a
 *           |  tool says can only be proposed there, and so it is here.
 *  How      |  keep() works out where the line goes (the person's own
 *           |  file for every notebook, or the notebook's; a private
 *           |  notebook's memory stays in that notebook, whatever was
 *           |  asked), proposes it with `proposeOnly` (provenance
 *           |  tool_output when the run read outside content, so the
 *           |  card carries the outside mark and the module never
 *           |  applies it on its own) and, when the module finds no
 *           |  disagreement, decides it as the person's yes. A line
 *           |  that would replace one already kept is not written: the
 *           |  card shows both and choose() settles which stays. undo()
 *           |  reverts the commit. If memory learning is off, or the
 *           |  line is already kept, the card says so.
 *  Note     |  The module's own checks run as they always do (the
 *           |  reconcile, the scope check, the injection check); this
 *           |  file adds none of its own around them.
 * ------------------------------------------------------------------
 */

import {
  checkSurface,
  type LastingState,
  type MemoryCard,
  type MemoryKeepRequest,
  type MemoryScope,
  type MemorySpec,
  type Surface,
  surfaceProblemsText,
} from '@nvx/contracts';
import type { CaptureCandidate } from '../../memory/capture';
import { scopePath } from '../../memory/scopes';
import type { NotebookInfo } from '../../memory/service';
import type { LastingBase } from './base';
import { lastingAlreadyMade, lastingBadEdit, lastingNothingToUndo, lastingNotReady } from './errors';
import type { Effect } from './store';

const RESTRICTING = /^(?:never|don'?t|do not|must not|should not|shouldn'?t|avoid|stop|no longer)\b/i;

interface Where {
  path: string;
  section: string;
  scope: MemoryScope;
  /** In words, for the card ("every notebook", the notebook's name, "this thread only"). */
  label: string;
  /** Why this is not what the spec asked, or null. */
  note: string | null;
  notebook: NotebookInfo | null;
}

export class MemoryOps {
  constructor(private readonly b: LastingBase) {}

  private get mem() {
    const m = this.b.deps.hub.memory;
    if (!m) throw lastingNotReady('Memory');
    return m;
  }

  /** The stored spec with the person's edits on it, checked as the model's was. */
  private specOf(s: Surface, edits: MemoryKeepRequest = {}): MemorySpec {
    const merged = {
      ...s.spec,
      ...Object.fromEntries(Object.entries(edits).filter(([, v]) => v !== undefined)),
    };
    const c = checkSurface({ kind: 'memory', spec: merged }, { byPerson: true });
    if (!c.ok) throw lastingBadEdit([surfaceProblemsText(c)]);
    return c.call.spec as MemorySpec;
  }

  /** Where the line goes. A private notebook's memory never leaves it. */
  private async where(s: Surface, spec: MemorySpec): Promise<Where> {
    const nb = s.notebook_id ? await this.b.deps.notebook(s.notebook_id).catch(() => null) : null;
    const person = (): Where => ({
      path: 'USER.md',
      section: RESTRICTING.test(spec.line.trim()) ? 'Restrictions' : 'Preferences',
      scope: 'everywhere',
      label: 'every notebook',
      note: null,
      notebook: nb,
    });
    const inNotebook = (note: string | null): Where | null =>
      nb
        ? {
            path: `PROJECTS/${nb.slug}.md`,
            section: 'Decisions',
            scope: 'notebook',
            label: nb.title,
            note,
            notebook: nb,
          }
        : null;
    if (s.private) {
      const here = inNotebook(
        spec.scope === 'everywhere'
          ? 'This notebook keeps its data on this computer, so the line stays in it.'
          : null,
      );
      if (here) return here;
      const thread = s.thread_id ? scopePath('thread', s.thread_id) : null;
      if (thread)
        return {
          path: thread,
          section: 'Notes',
          scope: 'notebook',
          label: 'this thread only',
          note: 'This thread keeps its data on this computer, so the line stays in it.',
          notebook: null,
        };
      throw lastingBadEdit([
        'This thread is private and has nowhere of its own to keep a line. Open a notebook first.',
      ]);
    }
    if (spec.scope !== 'everywhere') {
      const here = inNotebook(null);
      if (here) return here;
      return { ...person(), note: 'This thread has no notebook, so the line applies to every notebook.' };
    }
    return person();
  }

  async card(id: string, e: Effect | null): Promise<MemoryCard> {
    const s = await this.b.load(id, 'memory');
    const spec = s.spec as unknown as MemorySpec;
    const w = await this.where(s, spec).catch(
      (): Where => ({
        path: '',
        section: '',
        scope: spec.scope ?? 'notebook',
        label: spec.scope === 'everywhere' ? 'every notebook' : 'this notebook',
        note: null,
        notebook: null,
      }),
    );
    const d = (e?.detail ?? {}) as {
      line?: string;
      path?: string;
      commit?: string | null;
      old?: string;
      note?: string;
      label?: string;
    };
    const state: LastingState = e ? (e.state === 'working' ? 'working' : e.state) : 'ready';
    return {
      kind: 'memory',
      state,
      line: d.line ?? spec.line,
      why: spec.why ?? null,
      target: d.label ?? w.label,
      scope: w.scope,
      scope_note: w.note,
      conflict: e?.state === 'conflict' && d.old ? { old: d.old, new: d.line ?? spec.line } : null,
      kept: e?.state === 'done' && d.path ? { commit: d.commit ?? null, path: d.path } : null,
      note: d.note ?? null,
      outside: s.tainted,
      private: s.private,
    };
  }

  /** The person pressed Keep. */
  async keep(id: string, edits: MemoryKeepRequest | undefined): Promise<MemoryCard> {
    const s = await this.b.load(id, 'memory');
    const spec = this.specOf(s, edits);
    const w = await this.where(s, spec);
    const mem = this.mem;
    await this.b.allow(s, 'memory.keep', { path: w.path, line: spec.line.slice(0, 200) });
    if (!(await this.b.deps.effects.claim(id, this.b.deps.surfaces.deps.workspaceId, 'memory')))
      throw lastingAlreadyMade();
    try {
      const candidate: CaptureCandidate = {
        // A preference: stated by the person's press, so it does not wait for a second sighting.
        kind: 'preference',
        targetPath: w.path,
        section: w.section,
        text: spec.line,
        confidence: 0.9,
        evidence: [
          {
            ...(s.thread_id && { threadId: s.thread_id }),
            ...(s.run_id && { runId: s.run_id }),
          },
        ],
        // What a model offered, or what came from outside content, can only ever be proposed.
        provenance: s.tainted ? 'tool_output' : 'run_outcome',
        proposeOnly: true,
        note: s.tainted ? 'Offered after reading outside content.' : 'Offered by the model, kept by you.',
      };
      const p = await mem.consider(candidate, { notebook: w.notebook });
      const base = { line: spec.line, path: w.path, label: w.label };
      if (!p) {
        if ((await mem.captureMode()) === 'off') {
          // Nothing was made: the press can be made again once learning is on.
          await this.b.deps.effects.release(id);
          return {
            ...(await this.card(id, null)),
            note: 'Memory learning is off, so nothing was kept. Turn it on in Settings, Memory, then press Keep again.',
          };
        }
        const same = await this.b.deps.effects.put(id, 'done', null, {
          ...base,
          commit: null,
          note: 'Already in memory, so nothing new was written.',
        });
        return this.card(id, same);
      }
      // Something already kept is about to be replaced: show both and let the person choose.
      if (p.op !== 'add' && p.target_text)
        return this.card(
          id,
          await this.b.deps.effects.put(id, 'conflict', p.id, { ...base, line: p.text, old: p.target_text }),
        );
      const done = await mem.decide(p.id, { decision: 'approve' });
      return this.card(
        id,
        await this.b.deps.effects.put(id, 'done', done.id, {
          ...base,
          line: done.text,
          commit: done.commit_sha,
        }),
      );
    } catch (err) {
      await this.b.deps.effects.release(id);
      throw err;
    }
  }

  /** The new line disagrees with one kept: which stays. */
  async choose(id: string, keepNew: boolean): Promise<MemoryCard> {
    await this.b.load(id, 'memory');
    const e = await this.b.deps.effects.get(id);
    if (e?.state !== 'conflict' || !e.ref) throw lastingNothingToUndo();
    const mem = this.mem;
    if (!keepNew) {
      await mem.decide(e.ref, { decision: 'reject' });
      return this.card(
        id,
        await this.b.deps.effects.put(id, 'declined', e.ref, { ...e.detail, note: 'Kept the line you had.' }),
      );
    }
    const done = await mem.decide(e.ref, { decision: 'approve' });
    return this.card(
      id,
      await this.b.deps.effects.put(id, 'done', done.id, {
        ...e.detail,
        line: done.text,
        commit: done.commit_sha,
        note: 'Replaced the line you had.',
      }),
    );
  }

  /** Undo: the module reverts its commit. */
  async undo(id: string): Promise<MemoryCard> {
    await this.b.load(id, 'memory');
    const e = await this.b.deps.effects.get(id);
    const commit = (e?.detail.commit as string | null | undefined) ?? null;
    if (e?.state !== 'done' || !e.ref || !commit) throw lastingNothingToUndo();
    await this.mem.decide(e.ref, { decision: 'undo' });
    return this.card(
      id,
      await this.b.deps.effects.put(id, 'undone', e.ref, { ...e.detail, commit: null, note: 'Taken back.' }),
    );
  }

  /** Not now: nothing is kept; a line that was waiting on a choice is turned down in the memory inbox too. */
  async decline(id: string): Promise<MemoryCard> {
    await this.b.load(id, 'memory');
    const e = await this.b.deps.effects.get(id);
    if (e?.state === 'done' || e?.state === 'working') throw lastingAlreadyMade();
    if (e?.state === 'conflict' && e.ref)
      await this.mem.decide(e.ref, { decision: 'reject' }).catch(() => undefined);
    return this.card(
      id,
      await this.b.deps.effects.put(id, 'declined', e?.ref ?? null, { ...(e?.detail ?? {}) }),
    );
  }
}
