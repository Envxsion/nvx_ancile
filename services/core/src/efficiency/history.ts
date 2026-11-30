/**
 * ------------------------------------------------------------------
 *  Title    |  History without resending it: snapshots and lookup
 *  Ref      |  RF1c (CA13 merged into RF1)
 *           |  contracts/retro.ts HISTORY_RULES · threads/compact.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  After a long thread has been summarised, the turns the
 *           |  summary replaced are still findable: when the new
 *           |  message points back at them, a few short snapshots of
 *           |  the matching turns are added to the turn's context
 *           |  note. Nothing is resent and no model is asked.
 *  How      |  A snapshot is a fixed-length line made without a
 *           |  model: who spoke, the first words, and the names of
 *           |  the tools used. The index is built from the thread's
 *           |  own messages at the turn (nothing is stored, so it can
 *           |  never be stale). A message's words are matched against
 *           |  the snapshots; the best few that share at least two
 *           |  words come back, within a small token budget.
 *  Note     |  Complements RF1b's planned compaction (which decides
 *           |  when to summarise) and HO1's summary levels (which say
 *           |  what the summary holds); this finds what they left
 *           |  out. A model-written summary stays the last resort and
 *           |  is not part of this file. Tool arguments and results
 *           |  never enter a snapshot.
 * ------------------------------------------------------------------
 */

import { HISTORY_RULES } from '@nvx/contracts';

/** The parts of a message this file reads, so it needs no import from the thread code. */
export interface SnapshotSource {
  id: string;
  role: string;
  parts: ReadonlyArray<{ type: string; text?: string; tool?: string; name?: string }>;
}

export interface Snapshot {
  id: string;
  text: string;
  words: ReadonlySet<string>;
}

const STOP = new Set(
  'about above after again also been before being between could does doing done each from have having here into just like more most much must only other over said same should since some such than that their them then there these they this those through very want what when where which while will with would your you earlier before previously remember'.split(
    ' ',
  ),
);

export function wordsOf(text: string): Set<string> {
  const out = new Set<string>();
  for (const w of text.toLowerCase().match(/[a-z0-9_]{4,}/g) ?? []) if (!STOP.has(w)) out.add(w);
  return out;
}

/** One fixed-length line for a turn, or null for a message with nothing to say. */
export function snapshotOf(m: SnapshotSource): Snapshot | null {
  if (m.role !== 'user' && m.role !== 'assistant') return null;
  const text = m.parts
    .filter((p) => p.type === 'text' && p.text)
    .map((p) => p.text as string)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  const tools = [
    ...new Set(m.parts.filter((p) => p.type === 'tool_call' && p.tool).map((p) => p.tool as string)),
  ];
  if (!text && !tools.length) return null;
  const head = `${m.role === 'user' ? 'You' : 'Assistant'}: `;
  const tail = tools.length ? ` [${tools.slice(0, 4).join(', ')}]` : '';
  const room = HISTORY_RULES.snapshotChars - head.length - tail.length;
  const body = text.length > room ? `${text.slice(0, Math.max(0, room - 1)).trimEnd()}…` : text;
  const line = `${head}${body}${tail}`;
  return { id: m.id, text: line, words: wordsOf(`${text} ${tools.join(' ')}`) };
}

export const snapshotsOf = (msgs: readonly SnapshotSource[]): Snapshot[] =>
  msgs.map(snapshotOf).filter((s): s is Snapshot => s !== null);

/**
 * The snapshots that match a message, best first, within the hit and token limits. A message too short to
 * mean anything ("yes", "go on") looks nothing up. Ties keep the later turn.
 */
export function recall(snaps: readonly Snapshot[], query: string, limits = HISTORY_RULES): Snapshot[] {
  if (query.trim().length < limits.minQueryChars) return [];
  const q = wordsOf(query);
  if (!q.size) return [];
  // A short message with few keywords needs only one shared word; a longer one needs two.
  const need = q.size < 3 ? 1 : limits.minShared;
  const scored = snaps
    .map((s, i) => {
      let shared = 0;
      for (const w of q) if (s.words.has(w)) shared++;
      return { s, i, shared };
    })
    .filter((x) => x.shared >= need)
    .sort((a, b) => b.shared - a.shared || b.i - a.i);
  const out: Snapshot[] = [];
  let tokens = 0;
  for (const x of scored) {
    const t = Math.ceil(x.s.text.length / 4);
    if (out.length >= limits.maxHits || tokens + t > limits.maxTokens) break;
    out.push(x.s);
    tokens += t;
  }
  // Read in the order they were said.
  return out.sort((a, b) => snaps.indexOf(a) - snaps.indexOf(b));
}

export const RECALL_HEADER =
  'Earlier in this thread (found again by matching your message, not summarised; the full turns are in the thread):';

export function recallNote(hits: readonly Snapshot[]): string {
  return hits.length ? `${RECALL_HEADER}\n${hits.map((h) => `- ${h.text}`).join('\n')}` : '';
}
