/**
 * ------------------------------------------------------------------
 *  Title    |  The compiler's hold on the memory pack
 *  Ref      |  M11 · memory/inject.ts (the packer) · memory/service.ts
 *           |  (`pack`, the one call site)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Decide which notes go into the memory block, by the
 *           |  section budgets, and write a line for every note
 *           |  looked at. The memory service calls this with the
 *           |  files it gathered and packs what comes back.
 *  How      |  A note's section follows its file (house rules and
 *           |  your preferences are rules; a notebook's notes, a
 *           |  model's quirks and retrieved lessons are facts; this
 *           |  thread's and task's notes are recent work). Its tier is
 *           |  your own words, then confirmed, then suggested, then
 *           |  disputed. `compile` picks; the files handed back hold
 *           |  only the picked notes, and the packer is given exactly
 *           |  the room they take, so it takes them all. When the
 *           |  Saver turns the pack into an index (a pack over its
 *           |  threshold), nothing is cut here: the index keeps every
 *           |  note within reach, and the receipt reads which lines it
 *           |  listed from the pack's own text.
 *  Note     |  Notes that were never offered (stale, refuted or
 *           |  superseded ones) are not in `files`; see `skipped`.
 * ------------------------------------------------------------------
 */

import type {
  ContextItem,
  ContextItemState,
  ContextLeftOut,
  ContextMode,
  ContextModeReason,
  ContextPart,
  ContextPartWrite,
  ContextSection,
} from '@nvx/contracts';
import { gistOf, idOf, indexPack } from '../memory/index-pack';
import {
  approxTokens,
  bulletOf,
  type InjectEntry,
  type InjectFile,
  memoryBudget,
  PACK_HEADER,
} from '../memory/inject';
import { DEFAULT_MEMORY_CONFIG } from '../memory/service';
import { type Candidate, compile } from './compile';
import { RANKED_SHARE_OF_FACTS, SECTIONS, sectionBudgets } from './table';

/** What `memory.pack` hands over and gets back (the service owns the type's one use). */
export type PackCompile = (
  files: InjectFile[],
  budget: number,
  indexOver?: number,
) => Promise<{ files: InjectFile[]; budget: number }>;

export interface MemoryPlan {
  mode: ContextMode;
  reason: ContextModeReason;
  window: number;
  room: number;
  /** Which read of the turn this is. */
  part: 'pinned' | 'ranked' | undefined;
}

export interface MemoryEnv {
  plan: MemoryPlan;
  sectionOf: (path: string) => ContextSection;
  record: (w: ContextPartWrite) => Promise<void>;
  /** Notes in these files that the memory service never offered, and why (stale, refuted, superseded). */
  skipped?: (paths: string[]) => { path: string; key: string; state: ContextItemState }[];
}

const SCOPE_SECTION: Record<string, ContextSection> = {
  global: 'rules',
  user: 'rules',
  notebook: 'facts',
  model: 'facts',
  retrieved: 'facts',
  thread: 'recent',
  task: 'recent',
};

/** A file's section from the memory types in config/memory.yaml (a path pattern and a scope each). */
export function sectionMap(
  types: Record<string, { path: string; scope: string }>,
): (path: string) => ContextSection {
  const rows = Object.values(types).map((t) => {
    const pattern = t.path
      .replace(/[.+^$()|[\]\\]/g, '\\$&')
      .replace(/\{(notebook|model|thread|task)\}|<(notebook|model|thread|task)>/g, '[^/]+')
      .replace(/\*/g, '[^/]*');
    return { re: new RegExp(`^${pattern}$`), section: SCOPE_SECTION[t.scope] ?? 'facts' };
  });
  return (path) => rows.find((r) => r.re.test(path))?.section ?? 'facts';
}

const stateOf = (e: InjectEntry): ContextItemState =>
  !e.note ? 'confirmed' : e.note.startsWith('disputed') ? 'disputed' : 'suggested';

/** The same sentence in two places is one note: this is the packer's own test for "the same". */
const sameWords = (text: string) =>
  text
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[.\s]+$/, '');

/** The sections' room for one read: retrieved notes share part of the facts room with the notes read first. */
export function callBudgets(plan: MemoryPlan): Record<ContextSection, number> {
  const b = sectionBudgets(plan.mode, plan.room);
  const ranked = Math.floor(b.facts * RANKED_SHARE_OF_FACTS);
  if (plan.part === 'ranked') return { rules: 0, facts: ranked, recent: 0, evidence: 0 };
  return {
    rules: b.rules,
    facts: plan.part === 'pinned' ? b.facts - ranked : b.facts,
    recent: b.recent,
    evidence: 0,
  };
}

export function candidatesOf(
  files: InjectFile[],
  sectionOf: (path: string) => ContextSection,
  part: ContextPart,
): Candidate[] {
  return files.flatMap((f) =>
    f.entries.map((e): Candidate => {
      const state = stateOf(e);
      const score = e.relevance ?? e.confidence ?? null;
      return {
        id: idOf(f.path, e.key),
        section: sectionOf(f.path),
        part,
        source: f.path,
        score,
        state,
        tokens: approxTokens(bulletOf(e)) + 1,
        tier: e.byYou ? 3 : state === 'confirmed' ? 2 : state === 'suggested' ? 1 : 0,
        priority: f.priority,
        rank: e.relevance ?? e.confidence ?? 0.5,
        ...(e.at && { at: e.at }),
        group: { id: f.path, tokens: approxTokens(`## ${f.title} (${f.path})`) + 2 },
        dupKey: sameWords(e.text),
      };
    }),
  );
}

/** The ids an index lists, read from the pack's own text (`- <id>: first words`). */
export function listedIds(text: string): Set<string> {
  const ids = new Set<string>();
  for (const m of text.matchAll(/^- (\S+?): /gm)) ids.add(m[1] as string);
  return ids;
}

/**
 * The memory sections' rooms, scaled by what the person asked of memory in config/memory.yaml. There the pack's
 * budget is `min(share × window, max_tokens)`; a budget left at its default changes nothing, one set lower or
 * higher moves every mode's memory room by the same share (at most fourfold). Passages have a room of their own
 * and are not scaled.
 */
export function scaledBudgets(
  base: Record<ContextSection, number>,
  asked: number,
  usual: number,
): Record<ContextSection, number> {
  if (!(asked >= 0) || !(usual > 0) || asked === usual) return base;
  const k = Math.min(asked / usual, 4);
  return Object.fromEntries(
    SECTIONS.map((s) => [s, s === 'evidence' ? base[s] : Math.floor(base[s] * k)]),
  ) as Record<ContextSection, number>;
}

export function memoryCompile(env: MemoryEnv): PackCompile {
  const { plan } = env;
  const header = approxTokens(PACK_HEADER);
  const part = plan.part === 'ranked' ? ('ranked' as const) : ('memory' as const);

  return async (files, asked, indexOver) => {
    const budgets = scaledBudgets(
      callBudgets(plan),
      asked,
      memoryBudget(plan.window, DEFAULT_MEMORY_CONFIG.budget),
    );
    const total = SECTIONS.reduce((n, s) => n + budgets[s], 0) + header;
    const write = (items: ContextItem[]) =>
      env.record({
        part,
        items,
        mode: plan.mode,
        mode_reason: plan.reason,
        window: plan.window,
        room: plan.room,
        budgets: { ...budgets },
      });
    // Notes the memory service never offered (stale, refuted, replaced), named for the receipt.
    const skippedLines = (): ContextItem[] =>
      (env.skipped?.(files.map((f) => f.path)) ?? []).map((s) => ({
        id: idOf(s.path, s.key),
        section: env.sectionOf(s.path),
        part,
        source: s.path,
        page: null,
        marker: null,
        score: null,
        state: s.state,
        tokens: 0,
        included: false,
        reason: 'state' as ContextLeftOut,
        form: 'full' as const,
      }));

    const cands = candidatesOf(files, env.sectionOf, part);
    // The Saver's index keeps every note within reach: nothing is cut here, and the receipt reads the lines.
    if (indexOver !== undefined && plan.part !== 'ranked') {
      const packed = indexPack(files, total, indexOver);
      if (packed) {
        const whole = new Set(packed.files.flatMap((f) => f.entries.map((k) => idOf(f.path, k))));
        const listed = listedIds(packed.text);
        const words = new Map(
          files.flatMap((f) => f.entries.map((e) => [idOf(f.path, e.key), e.text] as const)),
        );
        const items = cands.map((c): ContextItem => {
          const key = c.id.slice(c.id.indexOf('#') + 1);
          const line = !whole.has(c.id) && (listed.has(c.id) || listed.has(key));
          const kept = whole.has(c.id) || line;
          return {
            id: c.id,
            section: c.section,
            part,
            source: c.source,
            page: null,
            marker: null,
            score: c.score === null ? null : Math.round(c.score * 1000) / 1000,
            state: c.state,
            tokens: line ? approxTokens(`- ${c.id}: ${gistOf(words.get(c.id) ?? '')}`) + 1 : c.tokens,
            included: kept,
            reason: kept ? null : 'budget',
            form: line ? 'line' : 'full',
          };
        });
        await write([...items, ...skippedLines()]);
        return { files, budget: total };
      }
    }
    const got = compile(cands, budgets);
    const keep = new Set(got.chosen.map((c) => c.id));
    const picked = files
      .map((f) => ({ ...f, entries: f.entries.filter((e) => keep.has(idOf(f.path, e.key))) }))
      .filter((f) => f.entries.length > 0);
    await write([...got.items, ...skippedLines()]);
    // The packer is given the room the picked notes take: it takes them all, in its own order.
    return { files: picked, budget: total };
  };
}
