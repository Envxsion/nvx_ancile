/**
 * ------------------------------------------------------------------
 *  Title    |  compose: the text form, the history line and the wire root
 *  Ref      |  roadmap DI1, GU1 (CMP1)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  A client that cannot draw a card is given its words; a
 *           |  later turn of the model is given one short line; our own
 *           |  wire is given the root it binds the blocks to.
 *  How      |  Each block says itself in a line or two. Nothing in the
 *           |  line for history carries the card's wording.
 * ------------------------------------------------------------------
 */

import type { ComposeBlock, ComposeSpec } from './compose';
import { sketchWords } from './compose-sketch';

const one = (s: string) => s.replace(/\s+/g, ' ').trim();
const str = (b: ComposeBlock, k: string): string => (typeof b[k] === 'string' ? one(b[k] as string) : '');

/** The card as plain text, for a client that cannot draw it (and for "Copy as A2UI" where a block does not map). */
export function composeText(spec: ComposeSpec): string {
  const out: string[] = [];
  if (spec.title) out.push(one(spec.title));
  const walk = (bs: ComposeBlock[] | undefined, pad: string): void => {
    for (const b of bs ?? []) {
      switch (b.type) {
        case 'heading':
        case 'text':
        case 'quote':
          out.push(`${pad}${str(b, 'text')}`);
          break;
        case 'badge':
          out.push(`${pad}[${str(b, 'text')}]`);
          break;
        case 'callout':
          out.push(`${pad}${[str(b, 'title'), str(b, 'text')].filter(Boolean).join(': ')}`);
          break;
        case 'list': {
          let n = 0;
          for (const x of b.items as string[]) out.push(`${pad}${b.ordered ? `${++n}.` : '-'} ${one(x)}`);
          break;
        }
        case 'stat':
          out.push(
            `${pad}${str(b, 'label')}: ${str(b, 'value')}${str(b, 'change') ? ` (${str(b, 'change')})` : ''}`,
          );
          break;
        case 'progress':
          out.push(
            `${pad}${str(b, 'label') || 'Progress'}: ${Math.round(((b.value as number) / (b.max as number)) * 100)}%`,
          );
          break;
        case 'kv':
          for (const x of b.items as { label: string; value: string }[])
            out.push(`${pad}${one(x.label)}: ${one(x.value)}`);
          break;
        case 'checklist':
          for (const x of b.items as { text: string; done?: boolean }[])
            out.push(`${pad}[${x.done ? 'x' : ' '}] ${one(x.text)}`);
          break;
        case 'chart':
          out.push(
            `${pad}${str(b, 'title') || 'Chart'}: ${(b.data as { label: string; value: number }[]).map((p) => `${p.label} ${p.value}`).join(', ')}`,
          );
          break;
        case 'timeline': {
          let n = 0;
          for (const x of b.steps as { title: string; at?: string }[])
            out.push(`${pad}${++n}. ${x.at ? `${x.at}: ` : ''}${one(x.title)}`);
          break;
        }
        case 'table':
          if (b.columns) out.push(`${pad}${(b.columns as string[]).join(' | ')}`);
          for (const r of b.rows as string[][]) out.push(`${pad}${r.join(' | ')}`);
          break;
        case 'sketch': {
          const w = sketchWords(b);
          out.push(`${pad}${str(b, 'title') || 'Drawing'}${w.length ? `: ${w.map(one).join(', ')}` : ''}`);
          break;
        }
        case 'tickgrid':
          out.push(`${pad}${(b.rows as string[]).join(', ')} across ${(b.cols as string[]).length} columns`);
          break;
        case 'toggle':
        case 'input':
        case 'select':
        case 'slider':
          out.push(`${pad}${str(b, 'label')}`);
          break;
        case 'button':
          out.push(`${pad}(${str(b, 'label')})`);
          break;
        case 'image':
          out.push(`${pad}Image: ${str(b, 'alt') || 'no description'}`);
          break;
        case 'tabs':
          for (const t of b.tabs as { label: string; children: ComposeBlock[] }[]) {
            out.push(`${pad}${t.label}`);
            walk(t.children, `${pad}  `);
          }
          break;
        case 'accordion':
          for (const t of b.items as { title: string; children: ComposeBlock[] }[]) {
            out.push(`${pad}${t.title}`);
            walk(t.children, `${pad}  `);
          }
          break;
        default:
          if (str(b, 'title')) out.push(`${pad}${str(b, 'title')}`);
      }
      walk(b.children, b.type === 'card' ? `${pad}  ` : pad);
    }
  };
  walk(spec.blocks, '');
  return out.join('\n');
}

/** How many blocks a card holds, nested ones included. */
export function composeCount(bs: ComposeBlock[] | undefined): number {
  let n = 0;
  for (const b of bs ?? []) {
    n += 1 + composeCount(b.children);
    for (const t of (b.tabs as { children: ComposeBlock[] }[] | undefined) ?? [])
      n += composeCount(t.children);
    if (b.type === 'accordion')
      for (const t of b.items as { children: ComposeBlock[] }[]) n += composeCount(t.children);
  }
  return n;
}

/** One line for history: the card's title and how many blocks, never its words. */
export function composeLine(spec: ComposeSpec, at: string): string {
  return `Card: ${spec.title ? one(spec.title) : 'a custom card'} (${composeCount(spec.blocks)} blocks${at})`;
}

/** The root component and data model a compose card compiles to on our own wire (the Cockpit draws the tree itself). */
export function composeWire(spec: Record<string, unknown>): {
  root: { component: string; [prop: string]: unknown };
  data: Record<string, unknown>;
} {
  const s = spec as unknown as ComposeSpec;
  return {
    root: { component: 'Compose', ...(s.title && { title: s.title }), blocks: { '@path': '/blocks' } },
    data: { blocks: s.blocks },
  };
}
