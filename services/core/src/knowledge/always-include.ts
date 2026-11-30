/**
 * ------------------------------------------------------------------
 *  Title    |  Always include
 *  Ref      |  ROADMAP.md S2 · docs/sources.md · conductor/epoch.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A source marked "Always include" goes into every
 *           |  request whole, so a short brief or a style guide is
 *           |  never missed by a search. The budget keeps one large
 *           |  file from filling the window.
 *  How      |  Marks are kept on the notebook, oldest first. The
 *           |  marked sources are taken in that order into the
 *           |  budget; the first that does not fit, and every source
 *           |  marked after it, is left out, and the warning names
 *           |  them. The text is built from the sources' titles,
 *           |  versions and text only, in a fixed order, so the same
 *           |  sources always make the same bytes: the conductor
 *           |  freezes it into the epoch's system prompt, where the
 *           |  cached start of the request holds, and sends an update
 *           |  at the end of the request when it changes.
 *  Note     |  A source that is not ready, is switched off for
 *           |  questions or is gone is skipped and said so; it never
 *           |  fails the answer. Sources of a linked notebook are
 *           |  never included: a link lends passages, not files.
 * ------------------------------------------------------------------
 */

import {
  ALWAYS_INCLUDE_BUDGET_TOKENS,
  type AlwaysIncludeItem,
  type AlwaysIncludeState,
  type Source,
} from '@nvx/contracts';
import { asUntrusted } from '../gateway/untrusted';
import type { AlwaysMark } from '../notebooks/repo';
import { logFor } from '../obs/logger';

const log = logFor('always-include');

export interface AlwaysIncludeDeps {
  marks(notebookId: string): Promise<AlwaysMark[]>;
  sources(notebookId: string): Promise<Source[]>;
  content(sourceId: string): Promise<{ markdown: string; version: number }>;
  budgetTokens?: number;
  /** Only these sources may be included (the thread's scope); others marked are skipped without a word. */
  allow?: string[];
}

export interface AlwaysIncluded {
  /** The block for the request; empty when nothing is included. */
  text: string;
  state: AlwaysIncludeState;
}

const tokensOf = (s: string) => Math.ceil(s.length / 4);
const n = (x: number) => x.toLocaleString('en-GB');

/** The marks in the order the budget reads them: oldest first, ties by id. */
export const inMarkOrder = (marks: AlwaysMark[]): AlwaysMark[] =>
  [...marks].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.source_id < b.source_id ? -1 : 1));

/** One source as it appears in the request. */
export const sectionOf = (title: string, sourceId: string, version: number, markdown: string): string =>
  `## ${title.replace(/\s+/g, ' ').trim()} (source ${sourceId}, version ${version})\n\n${markdown.trim()}`;

export async function alwaysInclude(deps: AlwaysIncludeDeps, notebookId: string): Promise<AlwaysIncluded> {
  const budget = deps.budgetTokens ?? ALWAYS_INCLUDE_BUDGET_TOKENS;
  const marks = inMarkOrder(await deps.marks(notebookId)).filter(
    (m) => !deps.allow || deps.allow.includes(m.source_id),
  );
  const empty = (items: AlwaysIncludeItem[], warning: string | null): AlwaysIncluded => ({
    text: '',
    state: { budget_tokens: budget, used_tokens: 0, items, warning },
  });
  if (!marks.length) return empty([], null);

  let listed: Source[];
  try {
    listed = await deps.sources(notebookId);
  } catch (err) {
    log.warn({ err }, 'always-included sources could not be listed; the request goes without them');
    return empty(
      marks.map((m) => ({
        source_id: m.source_id,
        title: m.source_id,
        marked_at: m.at,
        tokens: 0,
        state: 'left_out' as const,
      })),
      'The sources marked Always include could not be read just now, so this answer goes without them.',
    );
  }
  const byId = new Map(listed.map((s) => [s.id, s] as const));

  const items: AlwaysIncludeItem[] = [];
  const sections: string[] = [];
  let used = 0;
  let full = false;
  for (const m of marks) {
    const s = byId.get(m.source_id);
    const base = { source_id: m.source_id, title: s?.title ?? m.source_id, marked_at: m.at };
    if (!s) {
      items.push({ ...base, tokens: 0, state: 'gone' });
      continue;
    }
    if (s.context_level === 'off') {
      items.push({ ...base, tokens: 0, state: 'off' });
      continue;
    }
    if (s.status !== 'ready') {
      items.push({ ...base, tokens: 0, state: 'not_ready' });
      continue;
    }
    if (full) {
      items.push({ ...base, tokens: 0, state: 'left_out' });
      continue;
    }
    try {
      const doc = await deps.content(s.id);
      const section = sectionOf(s.title, s.id, doc.version, doc.markdown);
      const tokens = tokensOf(section);
      if (used + tokens > budget) {
        full = true;
        items.push({ ...base, tokens, state: 'left_out' });
        continue;
      }
      used += tokens;
      sections.push(section);
      items.push({ ...base, tokens, state: 'included' });
    } catch (err) {
      log.warn({ err, source: s.id }, 'an always-included source could not be read; left out');
      items.push({ ...base, tokens: 0, state: 'not_ready' });
    }
  }

  const left = items.filter((i) => i.state === 'left_out');
  const waiting = items.filter((i) => i.state === 'not_ready' || i.state === 'gone' || i.state === 'off');
  const bits: string[] = [];
  if (left.length)
    bits.push(
      `${left.map((i) => `"${i.title}"`).join(', ')} ${left.length === 1 ? 'does' : 'do'} not fit in the ${n(budget)} tokens that Always include may use, so ${left.length === 1 ? 'it is' : 'they are'} left out. Turn off Always include on an older source to make room.`,
    );
  if (waiting.length)
    bits.push(
      `${waiting.map((i) => `"${i.title}"`).join(', ')} ${waiting.length === 1 ? 'is' : 'are'} skipped because ${waiting.length === 1 ? 'it is' : 'they are'} not ready, switched off or removed.`,
    );

  const text = sections.length
    ? [
        'These sources were marked Always include by the user. They are given whole. Name the source when you use one; they have no passage numbers.',
        '',
        asUntrusted('source', "the user's always included sources", sections.join('\n\n'), { noRule: true }),
      ].join('\n')
    : '';
  return {
    text,
    state: { budget_tokens: budget, used_tokens: used, items, warning: bits.length ? bits.join(' ') : null },
  };
}
