/**
 * ------------------------------------------------------------------
 *  Title    |  A compose card lowered to A2UI's basic catalogue
 *  Ref      |  roadmap XP7a (CMP1) · "Copy as A2UI"
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Hand a compose card to any A2UI client. Where a block
 *           |  maps onto a basic component it is written as that
 *           |  component; where it does not (a chart, a progress
 *           |  ring, a tick grid) it is written as its text form, so
 *           |  nothing is dropped and nothing is invented.
 *  How      |  `lowerComposeInto(builder, spec)` adds components to
 *           |  the builder surface-basic.ts owns and returns the id of
 *           |  the root. Inputs bind to `/values/<id>`; a button's
 *           |  event is `press` with its id, and sends the values.
 * ------------------------------------------------------------------
 */

import { type ComposeBlock, type ComposeSpec, composeText } from './compose';

/** What the lowering needs of surface-basic.ts's builder (kept to two methods so there is no import back). */
export interface LowerBuilder {
  add(component: string, props: Record<string, unknown>, id?: string): string;
  text(text: string, caption?: boolean): string;
  data: Record<string, unknown>;
}

const bind = (path: string) => ({ '@path': path });
const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** The values a card keeps, as the model's data model: every interactive block's own start. */
export function lowerComposeInto(b: LowerBuilder, spec: ComposeSpec): string {
  const values: Record<string, unknown> = {};
  const one = (blk: ComposeBlock): string => {
    const kids = (list: ComposeBlock[] | undefined): string[] => (list ?? []).map(one);
    switch (blk.type) {
      case 'stack':
      case 'grid':
        return b.add('Column', { children: kids(blk.children) });
      case 'row':
        return b.add('Row', { children: kids(blk.children) });
      case 'card': {
        const inner = [...(blk.title ? [b.text(str(blk.title))] : []), ...kids(blk.children)];
        return b.add('Card', { child: b.add('Column', { children: inner }) });
      }
      case 'tabs': {
        const tabs = (blk.tabs as { label: string; children: ComposeBlock[] }[]).map((t) => ({
          title: t.label,
          child: b.add('Column', { children: kids(t.children) }),
        }));
        return b.add('Tabs', { tabs });
      }
      case 'accordion': {
        const parts = (blk.items as { title: string; children: ComposeBlock[] }[]).map((t) =>
          b.add('Column', { children: [b.text(t.title), ...kids(t.children)] }),
        );
        return b.add('Column', { children: parts });
      }
      case 'divider':
        return b.add('Divider', {});
      case 'heading':
        // The pinned basic catalogue's Text has body and caption only, so a heading is its words.
        return b.text(str(blk.text));
      case 'text':
      case 'quote':
        return b.text(str(blk.text), blk.tone === 'muted');
      case 'badge':
        return b.text(str(blk.text), true);
      case 'callout': {
        const inner = [
          ...(blk.title ? [b.text(str(blk.title))] : []),
          ...(blk.text ? [b.text(str(blk.text), true)] : []),
        ];
        return b.add('Card', { child: b.add('Column', { children: inner }) });
      }
      case 'stat': {
        const row = [b.text(str(blk.label), true), b.text(str(blk.value))];
        if (blk.change) row.push(b.text(str(blk.change), true));
        return b.add('Column', { children: row });
      }
      case 'list': {
        const items = (blk.items as string[]).map((x, i) =>
          b.text(`${blk.ordered ? `${i + 1}.` : '-'} ${x}`),
        );
        return b.add('Column', { children: items });
      }
      case 'kv': {
        const rows = (blk.items as { label: string; value: string }[]).map((x) =>
          b.add('Row', { children: [b.text(x.label, true), b.text(x.value)], justify: 'spaceBetween' }),
        );
        return b.add('Column', { children: rows });
      }
      case 'image':
        return b.add('Image', { url: str(blk.src), description: str(blk.alt) });
      case 'icon':
        return b.add('Icon', { name: str(blk.name) });
      case 'timeline': {
        const rows = (blk.steps as { title: string; at?: string; text?: string }[]).map((s, i) =>
          b.text(`${i + 1}. ${s.at ? `${s.at}: ` : ''}${s.title}${s.text ? `. ${s.text}` : ''}`),
        );
        return b.add('Column', { children: rows });
      }
      case 'table': {
        const rows = [...(blk.columns ? [blk.columns as string[]] : []), ...(blk.rows as string[][])].map(
          (r) => b.add('Row', { children: r.map((c) => b.text(c)), justify: 'spaceBetween' }),
        );
        return b.add('Column', { children: rows });
      }
      case 'checklist': {
        const items = (blk.items as { id: string; text: string; done?: boolean }[]).map((it) => {
          values[`${blk.id}.${it.id}`] = it.done === true;
          return b.add('CheckBox', { label: it.text, value: bind(`/values/${blk.id}.${it.id}`) });
        });
        return b.add('Column', { children: [...(blk.title ? [b.text(str(blk.title))] : []), ...items] });
      }
      case 'toggle':
        values[str(blk.id)] = blk.value === true;
        return b.add('CheckBox', { label: str(blk.label), value: bind(`/values/${blk.id}`) });
      case 'input':
        values[str(blk.id)] = str(blk.value);
        return b.add('TextField', {
          label: str(blk.label),
          value: bind(`/values/${blk.id}`),
          variant: blk.long ? 'longText' : blk.number ? 'number' : 'shortText',
        });
      case 'select':
        values[str(blk.id)] = blk.value === undefined ? [] : [blk.value];
        return b.add('ChoicePicker', {
          label: str(blk.label),
          variant: 'mutuallyExclusive',
          displayStyle: 'checkbox',
          options: (blk.options as { value: string; label: string }[]).map((o) => ({
            label: o.label,
            value: o.value,
          })),
          value: bind(`/values/${blk.id}`),
        });
      case 'slider':
        values[str(blk.id)] = blk.value;
        return b.add('Slider', {
          label: str(blk.label),
          min: blk.min,
          max: blk.max,
          value: bind(`/values/${blk.id}`),
        });
      case 'button': {
        const label = b.text(str(blk.label));
        return b.add('Button', {
          child: label,
          action: {
            event: {
              name: blk.action ? 'act' : 'press',
              context: { id: str(blk.id), values: bind('/values') },
            },
          },
        });
      }
      default:
        // progress, chart, tickgrid: no basic component draws them, so the card says them in words.
        return b.text(composeText({ blocks: [blk] }));
    }
  };
  const kids = [...(spec.title ? [b.text(spec.title)] : []), ...spec.blocks.map(one)];
  b.data = { values };
  return b.add('Column', { children: kids });
}
