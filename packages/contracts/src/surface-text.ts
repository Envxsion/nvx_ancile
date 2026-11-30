/**
 * ------------------------------------------------------------------
 *  Title    |  Surface text form
 *  Ref      |  roadmap DI1, GU1 · spec DI3 §2.5
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Say a surface in words: for a client that cannot draw
 *           |  (Claude Code, an MCP app), for an export, and as the one
 *           |  short line the context compiler keeps in history
 *           |  instead of the drawn surface or its data.
 *  How      |  surfaceText(call) writes the whole thing; surfaceLine
 *           |  (call) writes one line of at most 240 characters (about
 *           |  60 tokens). Both are plain text from the stored spec.
 *           |  A choice is named by its id in the answer; the line
 *           |  holds the question and how many options, never the
 *           |  options' wording, so a hostile label is not carried
 *           |  into later turns as if it were an instruction.
 *  Note     |  The line is not an answer: the person's reply comes back
 *           |  as ids and values in the tool result.
 * ------------------------------------------------------------------
 */

import type { CheckedSurface, SurfaceAnswer } from './surface';
import { canvasLine, canvasText } from './surface-kinds/canvas';
import { changesLine, changesText } from './surface-kinds/changes';
import { composeLine, composeText } from './surface-kinds/compose';
import { memoryLine, memoryText } from './surface-kinds/memory';
import { planLine, planText } from './surface-kinds/plan';
import { scheduleLine, scheduleText } from './surface-kinds/schedule';
import { surfaceViews } from './surface-views';

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 3)}...` : s);
const one = (s: string) => s.replace(/\s+/g, ' ').trim();

const KIND_WORD = { chart: 'Chart', table: 'Table', timeline: 'Timeline', figures: 'Figures' } as const;

/** What a data kind shows, from its view's own words ("Spend by model, last 30 days"), without any data. */
function viewWords(c: Extract<CheckedSurface, { kind: 'chart' | 'table' | 'timeline' | 'figures' }>): string {
  const def = surfaceViews.get(c.spec.view);
  return def ? def.describe({ ...(c.spec.params ?? {}) }) : one(c.spec.view);
}

/** The quiet line an action card carries when its run read outside content (a page, a file, a tool's output). */
export const SURFACE_TAINTED_LINE = 'Suggested after reading outside content';

/** The whole surface as plain text, for a client that cannot draw it. */
export function surfaceText(c: CheckedSurface): string {
  switch (c.kind) {
    case 'choices': {
      const s = c.spec;
      const rows = s.options.map(
        (o, i) => `${i + 1}. ${one(o.label)}${o.note ? ` (${one(o.note)})` : ''} [${o.id}]`,
      );
      return [one(s.ask), ...rows, s.other ? 'Or say something else.' : ''].filter(Boolean).join('\n');
    }
    case 'form': {
      const s = c.spec;
      return [
        one(s.ask),
        ...s.fields.map((f) => `- ${one(f.label)} (${f.type}) [${f.id}]`),
        `Then: ${one(s.submit)}.`,
      ].join('\n');
    }
    case 'compare': {
      const s = c.spec;
      const head = ['', ...s.attributes.map((a) => one(a.label))].join(' | ');
      const rows = s.items.map((it) => [one(it.label), ...it.cells.map(one)].join(' | '));
      return [s.title ? one(s.title) : '', head, ...rows].filter(Boolean).join('\n');
    }
    case 'action': {
      const s = c.spec;
      return [one(s.title), one(s.why), ...s.actions.map((a, i) => `${i + 1}. ${one(a.label)}`)].join('\n');
    }
    case 'diagram':
      return `Diagram: ${one(c.spec.title)}. ${c.spec.nodes.length} parts, ${c.spec.links.length} links.`;
    case 'plan':
      return planText(c.spec);
    case 'changes':
      return changesText(c.spec);
    case 'schedule':
      return scheduleText(c.spec); // DI3f
    case 'memory':
      return memoryText(c.spec); // DI3f
    case 'compose':
      return composeText(c.spec); // CMP1
    case 'canvas':
      return canvasText(c.spec); // CMP1b
    case 'chart':
    case 'table':
    case 'timeline':
    case 'figures':
      return `${KIND_WORD[c.kind]}: ${viewWords(c)}.${c.spec.note ? ` ${one(c.spec.note)}` : ''}`;
  }
}

/** One line for history: what was shown, never the drawn surface and never the option wording. */
export function surfaceLine(c: CheckedSurface, when?: string): string {
  const at = when ? `, as shown on ${when}` : '';
  switch (c.kind) {
    case 'choices':
      return cut(`Question: ${one(c.spec.ask)} (${c.spec.options.length} options${at})`, 240);
    case 'form':
      return cut(`Form: ${one(c.spec.ask)} (${c.spec.fields.length} fields${at})`, 240);
    case 'compare':
      return cut(
        `Comparison: ${c.spec.title ? one(c.spec.title) : `${c.spec.items.length} things`} (${c.spec.items.length} by ${c.spec.attributes.length}${at})`,
        240,
      );
    case 'action':
      return cut(`Offer: ${one(c.spec.title)} (${c.spec.actions.length} actions${at})`, 240);
    case 'diagram':
      return cut(`Diagram: ${one(c.spec.title)}${at}`, 240);
    case 'plan':
      return cut(planLine(c.spec, at), 240);
    case 'changes':
      return cut(changesLine(c.spec, at), 240);
    case 'schedule':
      return cut(scheduleLine(c.spec) + at, 240); // DI3f
    case 'memory':
      return cut(memoryLine(c.spec) + at, 240); // DI3f
    case 'compose':
      return cut(composeLine(c.spec, at), 240); // CMP1
    case 'canvas':
      return cut(canvasLine(c.spec, at), 240); // CMP1b
    case 'chart':
    case 'table':
    case 'timeline':
    case 'figures':
      // What was shown, never the data: a bound kind packs to well under 60 tokens (design 2.5).
      return cut(`${KIND_WORD[c.kind]}: ${viewWords(c)}${at}`, 200);
  }
}

/** The answer as the small result a model reads: ids and values, never labels. */
export function surfaceAnswerResult(a: SurfaceAnswer): Record<string, unknown> {
  return { ...a };
}
