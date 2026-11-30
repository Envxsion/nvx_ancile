/**
 * ------------------------------------------------------------------
 *  Title    |  Handoff packs: reading the words from a task state
 *  Ref      |  ROADMAP.md CC5
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Turn a thread's task state (or a summary of the
 *           |  thread, or what the person typed) into the words of a
 *           |  pack, and mask secrets in them before they are kept.
 *  How      |  Pure functions. `fromState` reads the goal, decisions,
 *           |  open questions, open to-dos, the next step, what must
 *           |  not be repeated (an edit that was declined or reverted)
 *           |  and the sources. `withFields` lets the person's own
 *           |  words win, part by part. `mask` runs the redactor over
 *           |  every line and counts what it changed. No model is
 *           |  called here.
 *  Note     |  The vocabulary of "avoid" follows rta-smriti-brain's
 *           |  failed_approach and prohibited_repetition (ideas only,
 *           |  nothing copied). A line written from outside text
 *           |  (web, tool, extension) marks the whole pack, so it is
 *           |  loaded as data.
 * ------------------------------------------------------------------
 */

import {
  PACK_LIMITS,
  type PackBody,
  type PackFields,
  type PackSource,
  type StateTrust,
  type TaskState,
} from '@nvx/contracts';
import { redactText } from '../obs/redact';

const clip = (s: string, max: number): string => {
  const flat = s.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
};

/** A line that came from the agent or the person; anything else was written from text that came from outside. */
const OWN: ReadonlySet<StateTrust | undefined> = new Set<StateTrust | undefined>([
  undefined,
  'own',
  'person',
  'person_inferred',
]);

export interface FromState {
  body: PackBody;
  /** Some line carries the trust of outside text. */
  outside: boolean;
  /** Closed to-do items, the checkpoint mark. */
  closed: number;
}

/** To-do items closed so far, counting the ones the state folded away. */
export const closedTodos = (s: TaskState): number =>
  s.items.filter((i) => i.kind === 'todo' && !i.open).length + s.folded.closed_items;

/** The sources a state leans on, with the titles the caller could find. */
export function sourcesOf(s: TaskState, titles: ReadonlyMap<string, string>): PackSource[] {
  const out: PackSource[] = [];
  for (const x of s.sources)
    out.push({ kind: 'source', id: x.id, title: clip(titles.get(`source:${x.id}`) ?? '', 200) });
  for (const n of s.notes)
    if (!out.some((o) => o.kind === 'note' && o.id === n.note_id))
      out.push({ kind: 'note', id: n.note_id, title: clip(titles.get(`note:${n.note_id}`) ?? '', 200) });
  return out.slice(0, PACK_LIMITS.sources);
}

export function fromState(
  s: TaskState,
  o: { title: string; titles?: ReadonlyMap<string, string> },
): FromState {
  const goal = s.goal && s.goal.source !== 'title' ? s.goal.text : o.title;
  const avoid = s.files
    .filter((f) => f.status === 'declined' || f.status === 'reverted')
    .map((f) => `The change to ${f.path} was ${f.status}. Do not apply it again without asking.`);
  // The most recent decisions when there are more than a pack holds.
  const decisions = s.decisions.slice(-PACK_LIMITS.decisions).map((d) => ({
    what: clip(d.what, 300),
    why: clip(d.why, 300),
  }));
  const outside =
    (!!s.goal && s.goal.source !== 'title' && !OWN.has(s.goal.trust)) ||
    s.decisions.some((d) => !OWN.has(d.trust));
  return {
    body: {
      goal: clip(goal || 'Work in this thread', 600),
      decisions,
      open_questions: s.items
        .filter((i) => i.open && i.kind === 'question')
        .map((i) => clip(i.text, 300))
        .slice(0, PACK_LIMITS.questions),
      left_to_do: s.items
        .filter((i) => i.open && i.kind === 'todo')
        .map((i) => clip(i.text, 300))
        .slice(0, PACK_LIMITS.questions),
      done: s.items
        .filter((i) => !i.open && i.kind === 'todo')
        .map((i) => clip(i.text, 300))
        .slice(-10),
      avoid: avoid.map((a) => clip(a, 300)).slice(0, PACK_LIMITS.avoid),
      next_step: clip(s.next ?? '', 400),
      recap: '',
      sources: sourcesOf(s, o.titles ?? new Map()),
    },
    outside,
    closed: closedTodos(s),
  };
}

/** A body that says nothing but its goal: the start for a pack the person writes alone, or from a summary. */
export const emptyBody = (goal: string, recap = ''): PackBody => ({
  goal: clip(goal, 600),
  decisions: [],
  open_questions: [],
  left_to_do: [],
  done: [],
  avoid: [],
  next_step: '',
  recap: clip(recap, PACK_LIMITS.recap),
  sources: [],
});

/** The person's own words win, part by part: what they give replaces what was read. */
export function withFields(body: PackBody, f: PackFields | undefined): PackBody {
  if (!f) return body;
  return {
    ...body,
    ...(f.goal !== undefined && { goal: clip(f.goal, 600) }),
    ...(f.decisions !== undefined && {
      decisions: f.decisions.slice(0, PACK_LIMITS.decisions).map((d) => ({
        what: clip(d.what, 300),
        why: clip(d.why ?? '', 300),
      })),
    }),
    ...(f.open_questions !== undefined && {
      open_questions: f.open_questions.slice(0, PACK_LIMITS.questions).map((x) => clip(x, 300)),
    }),
    ...(f.left_to_do !== undefined && {
      left_to_do: f.left_to_do.slice(0, PACK_LIMITS.questions).map((x) => clip(x, 300)),
    }),
    ...(f.avoid !== undefined && { avoid: f.avoid.slice(0, PACK_LIMITS.avoid).map((x) => clip(x, 300)) }),
    ...(f.next_step !== undefined && { next_step: clip(f.next_step, 400) }),
  };
}

/** Does the person's input say anything at all? */
export const saysSomething = (f: PackFields | undefined): boolean =>
  !!f && Object.values(f).some((v) => (Array.isArray(v) ? v.length > 0 : !!v));

/** Run the redactor over every line of the pack. Returns the masked body and how many lines it changed. */
export function mask(body: PackBody): { body: PackBody; changed: number } {
  let changed = 0;
  const m = (s: string): string => {
    const out = redactText(s);
    if (out !== s) changed++;
    return out;
  };
  const out: PackBody = {
    goal: m(body.goal),
    decisions: body.decisions.map((d) => ({ what: m(d.what), why: m(d.why) })),
    open_questions: body.open_questions.map(m),
    left_to_do: body.left_to_do.map(m),
    done: body.done.map(m),
    avoid: body.avoid.map(m),
    next_step: m(body.next_step),
    recap: m(body.recap),
    sources: body.sources.map((s) => ({ ...s, title: m(s.title) })),
  };
  return { body: out, changed };
}
