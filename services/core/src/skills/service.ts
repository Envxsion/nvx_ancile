/**
 * ------------------------------------------------------------------
 *  Title    |  Learned skills: sightings, review, patches and the cap
 *  Ref      |  M13a · DESIGN.md §6.5 and §11.7
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  When the person says a run went well, remember what
 *           |  kind of task it was, and when the same kind has gone
 *           |  well twice propose a skill from both runs. The person
 *           |  reviews it (publish, edit, reject); only then may an
 *           |  agent read it. A published skill can be patched, but
 *           |  only by a patch the person sees as a diff and applies.
 *  How      |  `rate` is the one way in: describe the run (a model
 *           |  when one may read it, else code), keep the sighting,
 *           |  and link or propose. Skills are never written from a
 *           |  tool's or a source's words: the only text an agent
 *           |  sends is a patch, held until a person applies it, and
 *           |  the new passage passes the secret cleaner first. A
 *           |  patch needs the exact old passage once, the revision
 *           |  the run read, a skill the person never edited, and a
 *           |  run the person started; the result must still read as a
 *           |  skill. Each notebook keeps at most SKILL_CAP skills:
 *           |  past it the least recently used one the person never
 *           |  edited goes first, and when every one was edited the
 *           |  new proposal is not made.
 *  Note     |  Nothing here reaches `permissions/decide`: a skill's
 *           |  words are never read by it, so they cannot allow
 *           |  anything. TODO(phase-5): stale skills and conflicting
 *           |  skills (the rest of the M13 row).
 * ------------------------------------------------------------------
 */

import {
  occurrences,
  parseSkillText,
  renderSkill,
  SKILL_CAP_PER_NOTEBOOK,
  SKILL_LIMITS,
  SKILL_PENDING_PATCHES,
  SKILL_SIGHTINGS_NEEDED,
  SKILL_WRITE_RUN_KINDS,
  type Skill,
  type SkillDetail,
  type SkillPatch,
  type SkillSightingResult,
  type SkillState,
  sameKind,
  type UpdateSkillRequest,
} from '@nvx/contracts';
import { ulid } from 'ulid';
import { redactText } from '../obs/redact';
import { type Describer, describeByCode, type RunFacts, tidySketch } from './describe';
import {
  badText,
  notEditable,
  notProposed,
  patchAmbiguous,
  patchBreaks,
  patchDecided,
  patchEdited,
  patchNotFound,
  patchNothing,
  patchNotPublished,
  patchSeenOther,
  patchStale,
  patchWaiting,
  readOnlyRun,
  runNotFound,
  skillNotFound,
} from './errors';
import type { Sighting, SkillStore, StoredSkill } from './store';

export interface SkillDeps {
  store: SkillStore;
  workspaceId: string;
  /** What is known about a run; null when there is no such run. */
  facts(runId: string): Promise<RunFacts | null>;
  /** A model's description (a private notebook's only on this computer). Absent or failing: code describes. */
  describe?: Describer;
  /** The first time a run is said to have gone well, for the signal layer. Never throws into the caller. */
  rated?(f: RunFacts): void;
  now?(): Date;
  newId?(prefix: string): string;
  cap?: number;
}

/** How recently an agent read a skill, or when it was made: what the cap goes by. */
const recency = (s: Pick<StoredSkill, 'last_used_at' | 'published_at' | 'created_at'>) =>
  s.last_used_at ?? s.published_at ?? s.created_at;

const upper = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

export class SkillService {
  private readonly now: () => Date;
  private readonly newId: (prefix: string) => string;
  private readonly cap: number;

  constructor(readonly deps: SkillDeps) {
    this.now = deps.now ?? (() => new Date());
    this.newId = deps.newId ?? ((p) => `${p}_${ulid()}`);
    this.cap = deps.cap ?? SKILL_CAP_PER_NOTEBOOK;
  }

  /**
   * Whether any skill is published: the skill tools are offered to a model only then, so a computer that never
   * publishes one carries nothing for them in any request. `offered` is synchronous, as `offerWhen` must be.
   */
  private anyPublished = false;
  readonly offered = (): boolean => this.anyPublished;
  /** Look again: at start-up, and when a skill stops being published or is given up. */
  async refreshOffer(): Promise<void> {
    this.anyPublished = (await this.store.skills(this.ws, { state: 'published' })).length > 0;
  }

  private get ws() {
    return this.deps.workspaceId;
  }
  private get store() {
    return this.deps.store;
  }
  private stamp() {
    return this.now().toISOString();
  }

  /* ---- item 1: sightings ---- */

  /** The person says this run went well. */
  async rate(runId: string): Promise<SkillSightingResult> {
    const f = await this.deps.facts(runId);
    if (!f) throw runNotFound();
    const earlier = await this.store.sightingOfRun(this.ws, runId);
    if (earlier)
      return {
        outcome: 'already',
        reason: null,
        skill_id: earlier.skill_id,
        described_by: earlier.described_by,
      };
    try {
      this.deps.rated?.(f);
    } catch {
      /* the signal layer is never a reason to refuse */
    }
    if (!f.notebookId) return declined('no_notebook');
    const nb = f.notebookId;

    // A model describes it when one may read it; otherwise (or when it cannot) the run's own record does.
    let sketch = this.deps.describe ? await this.deps.describe(f).catch(() => null) : null;
    sketch = sketch ?? describeByCode(f);
    const kept = sketch ? tidySketch(sketch, f) : null;
    if (!kept) return declined('no_steps');

    const sighting: Sighting = {
      id: this.newId('sgt'),
      notebook_id: nb,
      run_id: runId,
      reason: 'rated_well',
      label: kept.label,
      steps: kept.steps,
      tools: kept.tools,
      checks: kept.checks,
      described_by: kept.by,
      skill_id: null,
      created_at: this.stamp(),
    };
    if (!(await this.store.putSighting(this.ws, sighting)))
      return { outcome: 'already', reason: null, skill_id: null, described_by: kept.by };

    const skills = await this.store.skills(this.ws, { notebookId: nb });
    const match = skills.find((s) => sameKind(s, kept));
    if (match?.state === 'rejected') {
      await this.store.linkSighting(this.ws, sighting.id, match.id);
      return { outcome: 'declined', reason: 'rejected_before', skill_id: match.id, described_by: kept.by };
    }
    if (match) {
      await this.store.linkSighting(this.ws, sighting.id, match.id);
      // Only against the revision read: if you changed the skill meanwhile, your change stands and the link is lost.
      if (!match.runs.includes(runId))
        await this.store.putSkill(
          this.ws,
          { ...match, runs: [...match.runs, runId].slice(-SKILL_LIMITS.runs), updated_at: this.stamp() },
          match.rev,
        );
      return { outcome: 'linked', reason: null, skill_id: match.id, described_by: kept.by };
    }

    // The same kind of task, seen before and not yet made into a skill: with enough of them, propose one.
    const seen = (await this.store.sightings(this.ws, nb, 60)).filter(
      (g) => g.run_id !== runId && g.skill_id === null && sameKind(g, kept),
    );
    if (seen.length + 1 < SKILL_SIGHTINGS_NEEDED)
      return { outcome: 'noted', reason: null, skill_id: null, described_by: kept.by };

    if (!(await this.makeRoom(nb, skills)))
      return { outcome: 'declined', reason: 'full', skill_id: null, described_by: kept.by };
    const now = this.stamp();
    const skill: StoredSkill = {
      id: this.newId('skl'),
      notebook_id: nb,
      name: upper(kept.label).slice(0, SKILL_LIMITS.name),
      label: kept.label,
      steps: kept.steps,
      tools: kept.tools,
      checks: kept.checks,
      state: 'proposed',
      rev: 1,
      edited: false,
      runs: [...seen.map((g) => g.run_id).reverse(), runId].slice(-SKILL_LIMITS.runs),
      created_at: now,
      published_at: null,
      last_used_at: null,
      updated_at: now,
    };
    await this.store.putSkill(this.ws, skill);
    for (const g of [sighting, ...seen]) await this.store.linkSighting(this.ws, g.id, skill.id);
    return { outcome: 'proposed', reason: null, skill_id: skill.id, described_by: kept.by };
  }

  /* ---- item 4: the cap ---- */

  /** Room for one more in the notebook: when full, the least recently used skill nobody edited goes. False: none can. */
  private async makeRoom(notebookId: string, skills?: StoredSkill[]): Promise<boolean> {
    const live = (skills ?? (await this.store.skills(this.ws, { notebookId }))).filter(
      (s) => s.state !== 'rejected',
    );
    if (live.length < this.cap) return true;
    const out = live.filter((s) => !s.edited).sort((a, b) => recency(a).localeCompare(recency(b)))[0];
    if (!out) return false;
    await this.store.removeSkill(this.ws, out.id);
    if (out.state === 'published') await this.refreshOffer();
    return true;
  }

  /* ---- item 2: review and publish ---- */

  private async view(s: StoredSkill, pending?: Map<string, number>): Promise<Skill> {
    const { label: _label, ...rest } = s;
    const n = pending ? (pending.get(s.id) ?? 0) : (await this.store.patches(s.id, 'pending')).length;
    return { ...rest, pending_patches: n };
  }

  async list(q: { notebookId?: string; state?: SkillState } = {}) {
    const [rows, pending] = await Promise.all([
      this.store.skills(this.ws, q),
      this.store.pending(this.ws, q.notebookId),
    ]);
    return { skills: await Promise.all(rows.map((s) => this.view(s, pending))), cap: this.cap };
  }

  private async need(id: string): Promise<StoredSkill> {
    const s = await this.store.skill(this.ws, id);
    if (!s) throw skillNotFound();
    return s;
  }

  async get(id: string): Promise<SkillDetail> {
    const s = await this.need(id);
    return {
      skill: await this.view(s),
      text: renderSkill(s),
      patches: await this.store.patches(s.id),
    };
  }

  private async closePending(skillId: string) {
    for (const p of await this.store.patches(skillId, 'pending'))
      await this.store.putPatch({ ...p, state: 'rejected', decided_at: this.stamp() });
  }

  async publish(id: string): Promise<Skill> {
    const s = await this.need(id);
    if (s.state !== 'proposed') throw notProposed(s.state);
    const now = this.stamp();
    const next = { ...s, state: 'published' as const, published_at: now, updated_at: now };
    await this.store.putSkill(this.ws, next);
    this.anyPublished = true;
    return this.view(next);
  }

  async reject(id: string): Promise<Skill> {
    const s = await this.need(id);
    if (s.state === 'rejected') return this.view(s);
    const next = { ...s, state: 'rejected' as const, updated_at: this.stamp() };
    await this.store.putSkill(this.ws, next);
    await this.closePending(s.id);
    await this.refreshOffer();
    return this.view(next);
  }

  /** The person's own change to a proposed or published skill. An agent's patch never touches it afterwards. */
  async edit(id: string, req: UpdateSkillRequest): Promise<Skill> {
    const s = await this.need(id);
    if (s.state === 'rejected') throw notEditable();
    const body = {
      steps: req.steps ?? s.steps,
      tools: req.tools ?? s.tools,
      checks: req.checks ?? s.checks,
    };
    // Same shape as everything else: the text must read back as a skill.
    const parsed = parseSkillText(renderSkill(body));
    if (!parsed.ok) throw badText(parsed.why);
    const next: StoredSkill = {
      ...s,
      ...parsed.body,
      name: req.name ?? s.name,
      edited: true,
      rev: s.rev + 1,
      updated_at: this.stamp(),
    };
    if (!(await this.store.putSkill(this.ws, next, s.rev))) throw patchSeenOther();
    await this.closePending(s.id);
    return this.view(next);
  }

  /* ---- what agents see ---- */

  /** Published skills of a notebook, for an agent. Only these are ever offered. */
  async published(notebookId: string | null | undefined): Promise<StoredSkill[]> {
    if (!notebookId) return [];
    return this.store.skills(this.ws, { notebookId, state: 'published' });
  }

  /** A published skill by id or name, for an agent that reads it: counts as used. */
  async readPublished(notebookId: string | null | undefined, ref: string): Promise<StoredSkill | null> {
    const list = await this.published(notebookId);
    const want = ref.trim().toLowerCase();
    const hit = list.find((s) => s.id === ref.trim()) ?? list.find((s) => s.name.toLowerCase() === want);
    if (!hit) return null;
    const at = this.stamp();
    await this.store.touch(this.ws, hit.id, at);
    return { ...hit, last_used_at: at };
  }

  /* ---- item 3: patches ---- */

  /**
   * A run proposes a change to a published skill. Held for the person: nothing changes until they apply it. The run
   * must be one the person started; a background run or a helper can only read.
   */
  async proposePatch(a: {
    runId: string | undefined;
    notebookId: string | null | undefined;
    skill: string;
    base_rev: number;
    old: string;
    new: string;
  }): Promise<SkillPatch & { name: string }> {
    const run = a.runId ? await this.deps.facts(a.runId) : null;
    if (!run?.startedByYou || !(SKILL_WRITE_RUN_KINDS as readonly string[]).includes(run.kind))
      throw readOnlyRun();
    const nb = a.notebookId ?? run.notebookId;
    if (!nb || (run.notebookId && run.notebookId !== nb)) throw skillNotFound();
    const all = await this.store.skills(this.ws, { notebookId: nb });
    const want = a.skill.trim().toLowerCase();
    const s = all.find((x) => x.id === a.skill.trim()) ?? all.find((x) => x.name.toLowerCase() === want);
    if (!s) throw skillNotFound();
    if (s.state !== 'published') throw patchNotPublished();
    if (s.edited) throw patchEdited();
    if (a.base_rev !== s.rev) throw patchStale();
    const waiting = (await this.store.patches(s.id, 'pending')).length;
    if (waiting >= SKILL_PENDING_PATCHES) throw patchWaiting(waiting);

    const next = redactText(a.new);
    if (next === a.old) throw patchNothing();
    // It must hit one place and leave a skill; the same check runs again when it is applied.
    this.replaced(s, a.old, next);
    const patch: SkillPatch = {
      id: this.newId('skp'),
      skill_id: s.id,
      base_rev: s.rev,
      old: a.old,
      new: next,
      run_id: a.runId ?? null,
      state: 'pending',
      cleaned: next !== a.new,
      created_at: this.stamp(),
      decided_at: null,
    };
    await this.store.putPatch(patch);
    return { ...patch, name: s.name };
  }

  /** The skill's text with the one old passage replaced, or the reason it cannot be. */
  private replaced(s: StoredSkill, old: string, next: string) {
    const text = renderSkill(s);
    const n = occurrences(text, old);
    if (n === 0) throw patchNotFound();
    if (n > 1) throw patchAmbiguous(n);
    const at = text.indexOf(old);
    const out = text.slice(0, at) + next + text.slice(at + old.length);
    const parsed = parseSkillText(out);
    if (!parsed.ok) throw patchBreaks(parsed.why);
    return parsed.body;
  }

  /** The person applies a patch, having seen it against revision `seenRev`. */
  async applyPatch(skillId: string, patchId: string, seenRev: number): Promise<Skill> {
    const s = await this.need(skillId);
    const p = await this.store.patch(patchId);
    if (!p || p.skill_id !== s.id) throw skillNotFound();
    if (p.state !== 'pending') throw patchDecided();
    if (s.state !== 'published') throw patchNotPublished();
    if (s.edited) throw patchEdited();
    // What was read, what the person saw, and what is there now must be the same words.
    if (p.base_rev !== s.rev) throw patchStale();
    if (seenRev !== s.rev) throw patchSeenOther();
    const body = this.replaced(s, p.old, p.new);
    const next: StoredSkill = { ...s, ...body, rev: s.rev + 1, updated_at: this.stamp() };
    if (!(await this.store.putSkill(this.ws, next, s.rev))) throw patchSeenOther();
    const at = this.stamp();
    await this.store.putPatch({ ...p, state: 'applied', decided_at: at });
    // Every other waiting patch was written against words that are gone.
    await this.closePending(s.id);
    return this.view(next);
  }

  async rejectPatch(skillId: string, patchId: string): Promise<Skill> {
    const s = await this.need(skillId);
    const p = await this.store.patch(patchId);
    if (!p || p.skill_id !== s.id) throw skillNotFound();
    if (p.state !== 'pending') throw patchDecided();
    await this.store.putPatch({ ...p, state: 'rejected', decided_at: this.stamp() });
    return this.view(s);
  }
}

function declined(reason: 'no_steps' | 'no_notebook' | 'rejected_before' | 'full'): SkillSightingResult {
  return { outcome: 'declined', reason, skill_id: null, described_by: null };
}
