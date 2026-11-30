/**
 * ------------------------------------------------------------------
 *  Title    |  Building blocks: layout (stack, row, grid, card, tabs, accordion, divider)
 *  Ref      |  roadmap DI1, XP7a (CMP1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The boxes a model puts other blocks in. The renderer
 *           |  owns every gap, line and tint; the model chooses only
 *           |  the order, the number of columns and a quiet tone.
 *  How      |  Tokens only, both worlds. A grid fits as many columns
 *           |  as the card has room for (a container query, never the
 *           |  window). Tabs are Aperture's; an accordion opens with
 *           |  an Aperture intent, which is still in Performance mode
 *           |  and under reduced motion.
 * ------------------------------------------------------------------
 */

import { Tabs } from '@nvx/aperture';
import { useEffect, useId, useRef, useState } from 'react';
import { play, useArrive } from './motion';
import type { BlockProps } from './types';
import { list, n, s } from './types';

export function Stack({ kids }: BlockProps) {
  return <div className="cb-stack">{kids}</div>;
}

export function Row({ b, kids }: BlockProps) {
  return (
    <div className="cb-inline" data-wrap={b.wrap === false ? 'no' : 'yes'}>
      {kids}
    </div>
  );
}

export function Grid({ b, kids }: BlockProps) {
  return (
    <div className="cb-grid" data-cols={n(b.cols, 2)}>
      {kids}
    </div>
  );
}

export function Card({ b, kids }: BlockProps) {
  const ref = useRef<HTMLElement>(null);
  useArrive(ref);
  return (
    <section ref={ref} className="cb-card" data-tone={s(b.tone) || undefined}>
      {s(b.title) ? <h4 className="cb-card__title">{s(b.title)}</h4> : null}
      {kids}
    </section>
  );
}

export function TabsBlock({ b, env }: BlockProps) {
  const tabs = list<{ label: string; children: never[] }>(b.tabs);
  const [at, setAt] = useState('0');
  const uid = useId();
  const i = Math.min(Number(at), Math.max(0, tabs.length - 1));
  const live = tabs[i];
  return (
    <div className="cb-tabs">
      <Tabs
        tabs={tabs.map((t, k) => ({ id: String(k), label: t.label }))}
        value={String(i)}
        onChange={setAt}
        label="Sections"
        form="top"
        panelId={(k) => `${uid}-p${k}`}
        tabId={(k) => `${uid}-t${k}`}
      />
      <div
        role="tabpanel"
        id={`${uid}-p${i}`}
        aria-labelledby={`${uid}-t${i}`}
        className="cb-tabs__panel"
        key={i}
      >
        {live ? env.render(live.children) : null}
      </div>
    </div>
  );
}

function Fold({ title, open, children }: { title: string; open: boolean; children: React.ReactNode }) {
  const [on, setOn] = useState(open);
  const body = useRef<HTMLDivElement>(null);
  const id = useId();
  const first = useRef(true);
  // The body arrives by intent when it opens; the first draw is the card's own, so nothing moves on load.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (on) play(body.current, 'arrive');
  }, [on]);
  return (
    <div className="cb-fold" data-open={on ? '' : undefined}>
      <button
        type="button"
        className="cb-fold__head"
        aria-expanded={on}
        aria-controls={id}
        onClick={() => setOn(!on)}
      >
        <span className="cb-fold__chev" aria-hidden="true" />
        {title}
      </button>
      {on ? (
        <div id={id} ref={body} className="cb-fold__body">
          {children}
        </div>
      ) : null}
    </div>
  );
}

export function Accordion({ b, env }: BlockProps) {
  const items = list<{ title: string; open?: boolean; children: never[] }>(b.items);
  return (
    <div className="cb-accordion">
      {items.map((it, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the model's items have no ids and never reorder
        <Fold key={i} title={it.title} open={it.open === true}>
          {env.render(it.children)}
        </Fold>
      ))}
    </div>
  );
}

export function Divider() {
  return <hr className="cb-divider" />;
}
