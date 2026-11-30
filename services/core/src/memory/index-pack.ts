/**
 * ------------------------------------------------------------------
 *  Title    |  Memory as a one-line index
 *  Ref      |  TX1 (spec TX1b) · M11 · CA13 · MC4
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Memory over a budget was packed whole (or cut). With
 *           |  Saver on, the notes the person wrote themselves stay
 *           |  whole and every other note becomes one line, an id and
 *           |  its first words, that the model opens on demand with
 *           |  memory_open. A note the pack would have dropped is
 *           |  listed too, so nothing is out of reach.
 *  How      |  Pure. indexPack() totals the memory there is; if it is
 *           |  not over the budget it returns null (the pack stays as
 *           |  it was). Otherwise: the person's own notes (`by:you`,
 *           |  the notes they pinned by writing them) whole, then the
 *           |  index in a fixed order (file priority, then rank), so
 *           |  the same memory gives the same bytes and the cached
 *           |  start of the request holds, as MC4's tool index does.
 *  Note     |  The index rides in the pinned part, which is frozen per
 *           |  prompt epoch. A note edited mid-epoch reaches the model
 *           |  as a memory update, in the context block, as before.
 *           |  TODO(phase-5): older history offered the same way.
 * ------------------------------------------------------------------
 */

import {
  approxTokens,
  buildMemoryPack,
  type InjectEntry,
  type InjectFile,
  type MemoryPack,
  PACK_HEADER,
  rankEntries,
  type TokenCounter,
} from './inject';

/** Memory over this many tokens is offered as an index (Balanced). */
export const MEMORY_INDEX_OVER = 4_000;
/** The same, for Max. */
export const MEMORY_INDEX_OVER_MAX = 2_000;

export const MEMORY_OPEN = 'memory_open';

export const INDEX_HEADER = `Memory index: these notes are not shown in full. Read one with ${MEMORY_OPEN} {"id":"<id>"} when it bears on the question; the id is the text before the colon.`;

export interface IndexedPack extends MemoryPack {
  indexed: { entries: number; before_tokens: number; after_tokens: number };
}

const GIST = 56;

/** The first words of a note on one line, cut at a word. */
export function gistOf(text: string): string {
  const one = text.replace(/\s+/g, ' ').trim();
  if (one.length <= GIST) return one;
  const cut = one.slice(0, GIST);
  const at = cut.lastIndexOf(' ');
  return `${(at > 40 ? cut.slice(0, at) : cut).replace(/[.,;:\s]+$/, '')}…`;
}

export const idOf = (path: string, key: string) => `${path}#${key}`;

/** The share of the budget the index itself may take; the rest of the saving is the point. */
const ROOM = 0.6;

/**
 * The pack as an index when the full pack is over `over` tokens; null when it is not, or when the index
 * would not be smaller.
 */
export function indexPack(
  files: InjectFile[],
  budget: number,
  over: number,
  count: TokenCounter = approxTokens,
): IndexedPack | null {
  // "Over" is the memory there is, not what the budget would have kept: a note the pack would drop is
  // still worth a line, so it stays reachable.
  if (buildMemoryPack(files, Number.POSITIVE_INFINITY, count).tokens <= over) return null;
  const full = buildMemoryPack(files, budget, count);
  const mine = files.map((f) => ({ ...f, entries: f.entries.filter((e) => e.byYou === true) }));
  const whole = buildMemoryPack(mine, budget, count);
  const ordered = [...files].filter((f) => f.entries.length > 0).sort((a, b) => b.priority - a.priority);
  // A key that only one indexed note carries is its id; a key two files share is written with its path.
  const seen = new Map<string, number>();
  for (const f of ordered)
    for (const e of f.entries) if (e.byYou !== true) seen.set(e.key, (seen.get(e.key) ?? 0) + 1);
  const lines: string[] = [];
  let listed = 0;
  let spent = count(INDEX_HEADER);
  let more = 0;
  const room = Math.floor(over * ROOM);
  for (const f of ordered) {
    const rest = rankEntries(f.entries.filter((e) => e.byYou !== true));
    const head = `## ${f.title} (${f.path})`;
    let headed = false;
    for (const e of rest) {
      const id = (seen.get(e.key) ?? 0) > 1 ? idOf(f.path, e.key) : e.key;
      const line = `- ${id}: ${gistOf(e.text)}${e.note ? ` (${e.note.startsWith('disputed') ? 'disputed' : e.note})` : ''}`;
      const t = count(line) + 1 + (headed ? 0 : count(head) + 1);
      if (spent + t > room) {
        more++;
        continue;
      }
      if (!headed) {
        lines.push(head);
        headed = true;
      }
      lines.push(line);
      spent += t;
      listed++;
    }
  }
  if (listed === 0) return null;
  const index = [
    INDEX_HEADER,
    ...lines,
    ...(more ? [`(+${more} more ${more === 1 ? 'note' : 'notes'} not listed here)`] : []),
  ].join('\n');
  const text = whole.text ? `${whole.text}\n\n${index}` : `${PACK_HEADER}\n\n${index}`;
  const tokens = count(text);
  if (tokens >= full.tokens) return null;
  return {
    text,
    tokens,
    files: whole.files,
    truncated: more,
    indexed: { entries: listed, before_tokens: full.tokens, after_tokens: tokens },
  };
}
