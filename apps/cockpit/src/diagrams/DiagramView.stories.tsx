/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the diagram viewer
 *  Ref      |  roadmap DI1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The viewer in each state it can be in: a small diagram,
 *           |  a large one folded by group, every kind of node and
 *           |  link, a link that is live, text from right to left, a
 *           |  diagram that fails its checks, one that could not be
 *           |  read, one still being written, and the same under high
 *           |  contrast and reduced motion. Night and Day come from the gallery
 *           |  itself, which draws every state in both.
 *  How      |  The real DiagramView on fixed specs. In the hard data
 *           |  set the labels are the gallery's awkward strings (one
 *           |  unbroken word, a compound, stacked marks), cut to the
 *           |  label limit: the viewer must still hold its text in
 *           |  its boxes and keep every box apart.
 * ------------------------------------------------------------------
 */

import { checkDiagram, DIAGRAM_LINK_KINDS, DIAGRAM_NODE_KINDS, type DiagramSpec } from '@nvx/contracts';
import { type ReactNode, useEffect } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { Strings } from '../../testbed/gallery/types';
import { DiagramGone, DiagramPlaceholder, DiagramProblems } from './DiagramBlock';
import { DiagramView } from './DiagramView';
import { clip } from './fromChain';
import { NODE_KINDS } from './kinds';

/** Set an attribute on the page for as long as a state is drawn (high contrast, reduced motion). */
function Attr({ name, value, children }: { name: string; value: string; children: ReactNode }) {
  useEffect(() => {
    const el = document.documentElement;
    const was = el.getAttribute(name);
    el.setAttribute(name, value);
    return () => (was === null ? el.removeAttribute(name) : el.setAttribute(name, was));
  }, [name, value]);
  return <>{children}</>;
}

const frame = (children: ReactNode) => <div style={{ padding: 8, minWidth: 0 }}>{children}</div>;
const label = (hard: boolean, plain: string, awkward: string) => (hard ? clip(awkward, 46) : plain);

/** The spec of a stored diagram: checked, as the viewer is only ever given. */
function checked(spec: unknown): DiagramSpec {
  const c = checkDiagram(spec);
  if (!c.ok) throw new Error(`A story fixture did not pass its checks: ${c.problems[0]?.message}`);
  return c.spec;
}

/** Awkward text drawn as it is: the checker would refuse some of it, and the viewer must still hold it. */
const raw = (spec: unknown): DiagramSpec => spec as DiagramSpec;

const small = (hard: boolean, s: Strings): DiagramSpec => {
  const nodes = [
    {
      id: 'web',
      label: label(hard, 'Cockpit', s.model),
      kind: 'service',
      group: 'ui',
      detail: 'The browser app.',
    },
    { id: 'state', label: label(hard, 'Client state', s.german), kind: 'component', group: 'ui' },
    { id: 'core', label: label(hard, 'Core', s.unbroken), kind: 'service' },
    { id: 'db', label: label(hard, 'Postgres', s.marks), kind: 'store' },
  ];
  const spec = {
    title: label(hard, 'How a message is answered', s.title),
    nodes,
    links: [
      { from: 'web', to: 'state', kind: 'reads' },
      { from: 'web', to: 'core', kind: 'calls', label: label(hard, 'HTTP', s.slug) },
      { from: 'core', to: 'db', kind: 'writes' },
    ],
    groups: [{ id: 'ui', label: label(hard, 'In the browser', s.label) }],
  };
  return hard ? raw(spec) : checked(spec);
};

const large = (): DiagramSpec => {
  const nodes = Array.from({ length: 160 }, (_, i) => ({
    id: `n${i}`,
    label: `Part ${i} of the system`,
    kind: DIAGRAM_NODE_KINDS[i % DIAGRAM_NODE_KINDS.length],
    group: `g${i % 5}`,
  }));
  return checked({
    title: 'A large system, folded by group',
    nodes,
    links: nodes.slice(1).map((n, i) => ({ from: `n${Math.floor(i / 2)}`, to: n.id })),
    groups: Array.from({ length: 5 }, (_, i) => ({ id: `g${i}`, label: `Area ${i + 1}` })),
  });
};

/** Every node kind and every link kind once. */
const kinds = (): DiagramSpec =>
  checked({
    title: 'Every kind of node and link',
    nodes: DIAGRAM_NODE_KINDS.map((k) => ({ id: k, label: NODE_KINDS[k].word, kind: k })),
    links: DIAGRAM_NODE_KINDS.slice(1).map((k, i) => ({
      from: DIAGRAM_NODE_KINDS[i] as string,
      to: k,
      kind: DIAGRAM_LINK_KINDS[i % DIAGRAM_LINK_KINDS.length],
    })),
  });

const rtl = (): DiagramSpec =>
  checked({
    title: 'تدفق الرسالة',
    nodes: [
      { id: 'a', label: 'שלום עולם', kind: 'actor' },
      { id: 'b', label: 'مرحبا بالعالم', kind: 'service' },
      { id: 'c', label: 'Postgres', kind: 'store' },
    ],
    links: [
      { from: 'a', to: 'b', label: 'שולח' },
      { from: 'b', to: 'c', kind: 'writes' },
    ],
  });

export default defineStories({
  id: 'diagrams.view',
  title: 'Diagram',
  // A diagram is a picture with pan and zoom: it needs room for its height, and shows its title and controls above it.
  minTile: [240, 540],
  maturity: 'draft',
  meta: { layer: 1, intent: 'inspect', attention: 'low', loaded: 'small' },
  states: {
    loading: () => frame(<DiagramPlaceholder note="Drawing the diagram" />),
    empty: na('A diagram has at least one node: the checker refuses one with none, and it is never drawn.'),
    error: () => {
      const bad = checkDiagram({
        title: 'A diagram that fails',
        nodes: [
          { id: 'a', label: 'One' },
          { id: 'b', label: 'Two' },
          { id: 'c', label: 'x'.repeat(60) },
        ],
        links: [{ from: 'a', to: 'nowhere' }],
      });
      return frame(bad.ok ? null : <DiagramProblems problems={bad.problems} more={bad.more} />);
    },
    partial: () => frame(<DiagramPlaceholder note="Drawing the diagram" />),
    cancelled: na(
      'A diagram is read from a stored copy; stopping an answer leaves the block as it was written.',
    ),
    offline: () => frame(<DiagramGone onRetry={() => undefined} />),
    private: na(
      'A private notebook gets the same picture: it is drawn on this computer from stored text, and no model writes or checks it.',
    ),
    noKey: na('Drawing and checking a diagram calls no model, so there is no key to be missing.'),
    overBudget: na('Drawing and checking a diagram calls no model, so it spends nothing.'),
    modelUnavailable: na('Drawing and checking a diagram calls no model, so no model can be unavailable.'),

    small: (ctx) => frame(<DiagramView spec={small(ctx.hard, ctx.str)} />),
    'large-folded': () => frame(<DiagramView spec={large()} />),
    kinds: () => frame(<DiagramView spec={kinds()} />),
    'live-link': (ctx) => frame(<DiagramView spec={small(ctx.hard, ctx.str)} live={new Set(['web>core'])} />),
    'right-to-left': () => frame(<DiagramView spec={rtl()} />),
    nudged: (ctx) =>
      frame(
        <DiagramView
          spec={small(ctx.hard, ctx.str)}
          nudges={{ core: { dx: 24, dy: 40 }, db: { dx: -30, dy: 0 } }}
        />,
      ),
    'high-contrast': (ctx) =>
      frame(
        <Attr name="data-contrast" value="high">
          <DiagramView spec={small(ctx.hard, ctx.str)} live={new Set(['web>core'])} />
        </Attr>,
      ),
    'reduced-motion': (ctx) =>
      frame(
        <Attr name="data-motion" value="reduced">
          <DiagramView spec={small(ctx.hard, ctx.str)} live={new Set(['web>core'])} />
        </Attr>,
      ),
  },
});
