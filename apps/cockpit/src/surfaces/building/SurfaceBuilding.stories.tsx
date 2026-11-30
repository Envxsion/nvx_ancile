/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the wireframe a surface is built as
 *  Ref      |  GEN1 · LI1 (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The generic wireframe (until the kind is known) and
 *           |  each kind's own: form, choices, chart, table, plan,
 *           |  timeline, figures, comparison, diagram, changes,
 *           |  schedule, memory, action card and the composed grid;
 *           |  then the same drawing in a narrow pane, in higher
 *           |  contrast, with large targets, right to left, and in
 *           |  each motion setting (Performance, Reduced, Still).
 *           |  Night and Day come from the gallery, which draws every
 *           |  state in both.
 *  How      |  The real SurfaceBuilding in the frame a surface has
 *           |  (`.sf`), so what is drawn is what a person sees under
 *           |  a surface_emit step or in the bar.
 * ------------------------------------------------------------------
 */

import { type ReactNode, useEffect } from 'react';
import { defineStories, na } from '../../../testbed/gallery/define';
import { SurfaceBuilding } from './SurfaceBuilding';

function Attr({ name, value, children }: { name: string; value: string; children: ReactNode }) {
  useEffect(() => {
    const el = document.documentElement;
    const was = el.getAttribute(name);
    el.setAttribute(name, value);
    return () => (was === null ? el.removeAttribute(name) : el.setAttribute(name, was));
  }, [name, value]);
  return <>{children}</>;
}

const framed = (kind: string | null, size?: 'compact' | 'regular' | 'tall') => (
  <div style={{ padding: 8, minWidth: 0 }}>
    <figure className="sf" data-state="loading" aria-busy="true">
      <SurfaceBuilding kind={kind} {...(size ? { size } : {})} />
    </figure>
  </div>
);

const NONE = 'A wireframe holds the place of a surface that is on its way, so';

export default defineStories({
  id: 'surfaces.building',
  title: 'Surface being built',
  minTile: [300, 640],
  maturity: 'draft',
  meta: { layer: 1, intent: 'read', attention: 'low', loaded: 'small' },
  states: {
    loading: () => framed(null),
    empty: na(`${NONE} it is never empty.`),
    error: na('A call that fails or is refused ends the wireframe with no flash, and the words stand.'),
    partial: () => framed('chart', 'regular'),
    cancelled: na(`${NONE} stopping it only removes it.`),
    offline: na(`${NONE} it draws the same with no connection.`),
    private: na(`${NONE} nothing in it comes from a notebook, and it draws the same in a private one.`),
    noKey: na(`${NONE} no key is involved.`),
    overBudget: na(`${NONE} it spends nothing: it is drawn here and never generated.`),
    modelUnavailable: na(`${NONE} it does not depend on any model.`),

    generic: () => framed(null),
    form: () => framed('form'),
    choices: () => framed('choices'),
    chart: () => framed('chart'),
    table: () => framed('table'),
    plan: () => framed('plan'),
    timeline: () => framed('timeline'),
    figures: () => framed('figures'),
    compare: () => framed('compare'),
    diagram: () => framed('diagram'),
    changes: () => framed('changes'),
    schedule: () => framed('schedule'),
    memory: () => framed('memory'),
    action: () => framed('action'),
    compose: () => framed('compose'),
    canvas: () => framed('canvas'),
    'box-reserved': () => framed('form', 'tall'),
    narrow: () => <div style={{ width: 168 }}>{framed('table')}</div>,
    'high-contrast': () => (
      <Attr name="data-contrast" value="high">
        {framed('form')}
      </Attr>
    ),
    'large-targets': () => (
      <Attr name="data-targets" value="large">
        {framed('choices')}
      </Attr>
    ),
    rtl: () => <div dir="rtl">{framed('plan')}</div>,
    performance: () => (
      <Attr name="data-fid" value="performance">
        {framed('chart')}
      </Attr>
    ),
    reduced: () => (
      <Attr name="data-motion" value="reduced">
        {framed('form')}
      </Attr>
    ),
    still: () => (
      <Attr name="data-motion" value="still">
        {framed('table')}
      </Attr>
    ),
  },
});
