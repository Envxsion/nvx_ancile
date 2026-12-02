/**
 * ------------------------------------------------------------------
 *  Title    |  One slice of the fused list for each model
 *  Ref      |  RX1 step 2 · table.ts (`roomOf`, `sectionBudgets`,
 *           |  `sliceRoom`) · conductor/epoch.ts (the cached start)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  In a run with several models, each gets the part of the
 *           |  one fused ranking that suits it: the tail of its
 *           |  request, sized to its window, its price and its job,
 *           |  and never holding what a hosted model must not see.
 *  How      |  Every slice starts from the same list and the same
 *           |  `opening`, the key of the cached start of the request
 *           |  (an epoch's frozen system prompt, tools and pinned
 *           |  memory). A slice holds only what varies per question,
 *           |  never a rule and nothing from the frozen start, so
 *           |  building one cannot move the cached start. For a model
 *           |  its mode comes from its own window (a small window is
 *           |  the minimal mode), its room from `sliceRoom` (mode,
 *           |  window, role, price), and the room is shared by
 *           |  `sectionBudgets`. Passages are chosen by the compiler's
 *           |  own `chooseEvidence`; notes, skills, lessons and
 *           |  other conversations by `compile`, in the facts room
 *           |  the retrieved notes already use (a third of facts) and
 *           |  half of the recent-work room. The single best item of
 *           |  the fused list always goes in, whatever the room, so a
 *           |  very small window is never left empty-handed.
 *           |  A hosted model's slice leaves out every private item,
 *           |  each with the reason `private`; a final check refuses
 *           |  a slice that still holds one, which empties it.
 *  Note     |  Deterministic: the same list and targets give the same
 *           |  slices in any order. Passage ordering inside a slice is
 *           |  the reranker's (the fused rank decides who survives
 *           |  duplicates, and which other items get room).
 *           |  TODO(phase-5): RX1 step 4 reads which items a slice's
 *           |  model cited or kept and feeds that back into scores.
 * ------------------------------------------------------------------
 */

import type {
  ContextItem,
  ContextMode,
  ContextModeReason,
  ContextSection,
  SearchHit,
  SliceRole,
} from '@nvx/contracts';
import { logFor } from '../obs/logger';
import type { FusedItem } from '../retrieval/fuse';
import { asCandidate } from './candidates';
import { type Candidate, compile } from './compile';
import { chooseEvidence } from './evidence';
import { MODES, RANKED_SHARE_OF_FACTS, sectionBudgets, sliceRoom, TAIL_SHARE_OF_RECENT } from './table';

const log = logFor('context-compiler.slices');

export interface SliceTarget {
  /** The model's id. */
  id: string;
  window: number;
  /** The model's prompts leave this computer. */
  hosted: boolean;
  role: SliceRole;
  /** Price per million input tokens; 0 for a local or free model. */
  inputPerMtok: number;
}

export interface SliceInput {
  fused: readonly FusedItem[];
  target: SliceTarget;
  mode: ContextMode;
  modeReason: ContextModeReason;
  /** The key of the cached start every slice of the run shares. */
  opening: string;
  /** A source passage by its candidate's chunk id (the fused item holds only its text). */
  hitOf: (chunkId: string) => SearchHit | undefined;
  limits: { k: number; perSource: number };
  via?: ReadonlyMap<string, unknown>;
}

export interface Slice {
  target: SliceTarget;
  mode: ContextMode;
  modeReason: ContextModeReason;
  opening: string;
  /** What the slice may hold in all, and how it is shared (rules are frozen in the opening: always 0). */
  room: number;
  budgets: Record<ContextSection, number>;
  /** The passages that fit this model's evidence room, strongest first, and why the rest did not. */
  evidence: ReturnType<typeof chooseEvidence> | null;
  /** The passages this model may see at all (duplicates and private ones already out), the fused order. */
  hits: SearchHit[];
  /** The best of everything this model may see: the item that goes in whatever the room. */
  best: FusedItem | undefined;
  /** The kept items that are not passages, in the order the compiler took them. */
  kept: FusedItem[];
  /** A line for every item that is not a passage: kept, or left out with its reason. */
  lines: ContextItem[];
  /** Private items kept out because this model is hosted (passages included). */
  heldPrivate: number;
}

const line = (f: FusedItem, c: Candidate, reason: ContextItem['reason'], included: boolean): ContextItem => ({
  // A note is `path#key` in every receipt line; the other stores' ids carry their store.
  id: f.c.store === 'memory' ? f.c.provenance.ref : f.c.id,
  section: c.section,
  part: c.part,
  source: c.source,
  page: c.page ?? null,
  marker: null,
  score: c.score === null ? null : Math.round(c.score * 1000) / 1000,
  state: c.state,
  tokens: c.tokens,
  included,
  reason: included ? null : reason,
  form: 'full',
});

/** A slice for one model. Pure. */
export function buildSlice(i: SliceInput): Slice {
  const room = sliceRoom(i.mode, i.target.window, i.target.role, i.target.inputPerMtok);
  const b = sectionBudgets(i.mode, room);
  const budgets: Record<ContextSection, number> = {
    rules: 0,
    facts: b.facts,
    recent: b.recent,
    evidence: b.evidence,
  };

  // What this model may see: a hosted model sees nothing private.
  const heldBack: FusedItem[] = [];
  const eligible: FusedItem[] = [];
  for (const f of i.fused) (i.target.hosted && f.c.private ? heldBack : eligible).push(f);
  const best = eligible[0];

  // Passages: the compiler's own choice, from the survivors.
  const hits = eligible
    .filter((f) => f.c.store === 'sources')
    .map((f) => i.hitOf(f.c.provenance.ref))
    .filter((h): h is SearchHit => !!h);
  const evidence = hits.length
    ? chooseEvidence(
        hits,
        i.limits,
        { mode: i.mode, room },
        i.via,
        best?.c.store === 'sources' ? best.c.provenance.ref : undefined,
      )
    : null;

  // Everything else competes in the rooms the retrieved notes already use.
  const others = eligible.filter((f) => f.c.store !== 'sources');
  const bestRel = others.reduce((m, f) => Math.max(m, f.relevance), 0);
  const cands = new Map<FusedItem, Candidate>();
  for (const f of others)
    cands.set(
      f,
      asCandidate(f.c, f.score, {
        // The best item is never held back as weak: it goes in whatever the room.
        ...(f !== best &&
          bestRel > 0 &&
          f.relevance < bestRel * MODES[i.mode].floor && { hold: 'low_score' as const }),
        ...(f === best && { must: true }),
      }),
    );
  const got = compile([...cands.values()], {
    rules: 0,
    facts: Math.floor(b.facts * RANKED_SHARE_OF_FACTS),
    recent: Math.floor(b.recent * TAIL_SHARE_OF_RECENT),
    evidence: 0,
  });
  const keptIds = new Set(got.chosen.map((c) => c.id));
  const left = new Map(got.items.filter((x) => !x.included).map((x) => [x.id, x.reason] as const));
  const kept = others.filter((f) => keptIds.has(f.c.id));
  const lines: ContextItem[] = [
    ...kept.map((f) => line(f, cands.get(f) as Candidate, null, true)),
    ...others
      .filter((f) => !keptIds.has(f.c.id))
      .map((f) => line(f, cands.get(f) as Candidate, left.get(f.c.id) ?? 'budget', false)),
    ...heldBack
      .filter((f) => f.c.store !== 'sources')
      .map((f) => line(f, asCandidate(f.c, f.score), 'private', false)),
  ];

  const slice: Slice = {
    target: i.target,
    mode: i.mode,
    modeReason: i.modeReason,
    opening: i.opening,
    room,
    budgets,
    evidence,
    hits,
    best,
    kept,
    lines,
    heldPrivate: heldBack.length,
  };
  return guardPrivate(slice, i.fused);
}

/**
 * The last check, read from what the slice holds rather than from the filter above: a hosted model's slice that
 * somehow carries a private note, passage or other item is emptied. The filter makes this unreachable; it is here
 * because a leak of a private notebook is the one mistake that cannot be taken back.
 */
export function guardPrivate(s: Slice, fused: readonly FusedItem[]): Slice {
  if (!s.target.hosted) return s;
  const priv = new Set(fused.filter((f) => f.c.private).map((f) => f.c.provenance.ref));
  const bad = s.kept.some((f) => f.c.private) || s.hits.some((h) => priv.has(h.chunk_id));
  if (!bad) return s;
  log.error({ model: s.target.id }, 'a private item reached a hosted slice; the slice was emptied');
  return { ...s, evidence: null, hits: [], best: undefined, kept: [], lines: [] };
}

/** One slice per model, from the same fused list and the same cached start. */
export function buildSlices(
  base: Omit<SliceInput, 'target' | 'mode' | 'modeReason'>,
  targets: readonly {
    target: SliceTarget;
    mode: ContextMode;
    modeReason: ContextModeReason;
  }[],
): Slice[] {
  return targets.map((t) => buildSlice({ ...base, ...t }));
}
