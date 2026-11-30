/**
 * ------------------------------------------------------------------
 *  Title    |  A card's button answering back, for the model
 *  Ref      |  roadmap DI1 · surfaces/answerText.ts (CMP1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A button on a compose card that sends the person's
 *           |  choices back writes them as the model's next message
 *           |  and the person never sees it as a bubble: it starts
 *           |  with the same fixed mark a shown form's answer does,
 *           |  and the thread leaves that out.
 *  How      |  Walks the card for every block the person can change,
 *           |  reads its kept value and says it in a line: a ticked
 *           |  item, a toggle, a typed note, a chosen option, a
 *           |  slider's number, the cells of a tick grid. A card made
 *           |  from outside content sends ids and values only, so a
 *           |  label written by an attacker is never read back as an
 *           |  instruction.
 * ------------------------------------------------------------------
 */

import type { ComposeBlock, ComposeSpec } from '@nvx/contracts';
import { SURFACE_ANSWER_MARK } from '../../answerText';
import type { Keep } from './keep';

const one = (v: unknown, max = 400): string =>
  String(v ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

type Obj = Record<string, unknown>;
const asObj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});

function inputsOf(blocks: ComposeBlock[] | undefined, out: ComposeBlock[] = []): ComposeBlock[] {
  for (const b of blocks ?? []) {
    if (['checklist', 'tickgrid', 'toggle', 'input', 'select', 'slider'].includes(b.type)) out.push(b);
    inputsOf(b.children, out);
    for (const t of (b.tabs as { children?: ComposeBlock[] }[] | undefined) ?? []) inputsOf(t.children, out);
    if (b.type === 'accordion')
      for (const t of b.items as { children?: ComposeBlock[] }[]) inputsOf(t.children, out);
  }
  return out;
}

/** What the person has chosen on the card, one line for each block that holds a choice. */
export function chosenLines(spec: ComposeSpec, keep: Keep, tainted: boolean): string[] {
  const lines: string[] = [];
  for (const b of inputsOf(spec.blocks)) {
    const id = String(b.id);
    const v = keep.get(id);
    const name = tainted ? id : one(b.label ?? b.title ?? b.type, 80) || id;
    switch (b.type) {
      case 'checklist': {
        const ticks = asObj(v);
        const items = b.items as { id: string; text: string; done?: boolean }[];
        const done = items.filter((it) => (it.id in ticks ? ticks[it.id] === true : it.done === true));
        lines.push(
          `- ${name}: ${done.length} of ${items.length} ticked${done.length ? ` (${done.map((it) => (tainted ? it.id : one(it.text, 80))).join(', ')})` : ''}`,
        );
        break;
      }
      case 'tickgrid': {
        const ticks = asObj(v);
        const rows = b.rows as string[];
        const cols = b.cols as string[];
        const per = rows.map(
          (r, ri) =>
            `${tainted ? `row ${ri + 1}` : one(r, 60)} ${cols.filter((_, ci) => ticks[`${ri}.${ci}`] === true).length}/${cols.length}`,
        );
        lines.push(`- ${name}: ${per.join('; ')}`);
        break;
      }
      case 'toggle':
        lines.push(`- ${name}: ${(v === undefined ? b.value === true : v === true) ? 'on' : 'off'}`);
        break;
      case 'select': {
        const opts = b.options as { value: string; label: string }[];
        const val = v === undefined ? (b.value ?? opts[0]?.value) : v;
        const o = opts.find((x) => x.value === val);
        lines.push(`- ${name}: ${tainted ? one(val, 80) : one(o?.label ?? val, 80)}`);
        break;
      }
      case 'slider':
        lines.push(
          `- ${name}: ${one(v === undefined ? b.value : v, 40)}${b.unit ? ` ${one(b.unit, 12)}` : ''}`,
        );
        break;
      default: {
        const text = one(v === undefined ? b.value : v, 400);
        lines.push(`- ${name}: ${text || '(left empty)'}`);
      }
    }
  }
  return lines;
}

/** The hidden message a button sends: the mark, what was pressed, what they chose, and what to do next. */
export function composeAnswerText(
  surface: { id: string; spec: Record<string, unknown>; tainted?: boolean },
  label: string,
  keep: Keep,
): string {
  const spec = surface.spec as unknown as ComposeSpec;
  const tainted = surface.tainted === true;
  const head = `${SURFACE_ANSWER_MARK}${surface.id}]`;
  const where = spec.title && !tainted ? ` on your card "${one(spec.title, 120)}"` : ' on your card';
  const lines = chosenLines(spec, keep, tainted);
  return [
    `${head} The person pressed "${tainted ? 'a button' : one(label, 80)}"${where}.`,
    ...(lines.length ? ['What they chose:', ...lines] : []),
    'Carry on from here: do what you said you would with this, and do not ask for it again.',
  ].join('\n');
}
