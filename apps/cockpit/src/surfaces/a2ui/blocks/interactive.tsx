/**
 * ------------------------------------------------------------------
 *  Title    |  Building blocks: interactive (checklist, tick grid, toggle, input, select, slider, button)
 *  Ref      |  roadmap DI1, XP7a (CMP1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The parts of a card the person changes. Every value is
 *           |  theirs: kept on the card and saved, so a reload finds
 *           |  a tick where it was left. A button has one of two
 *           |  results: it answers back to the model with what they
 *           |  chose (the hidden structured answer a shown form
 *           |  sends), or it runs a registry action, which the
 *           |  permission gate decides on the real arguments.
 *  How      |  Aperture's Checkbox, Switch, Input, TextArea, Select
 *           |  and Button. Focus rings are theirs; targets grow under
 *           |  large targets in the stylesheet. A tick plays the
 *           |  `acknowledge` intent, silent under Reduced motion.
 * ------------------------------------------------------------------
 */

import { Button, buttonClass, Checkbox, Input, Select, Switch, TextArea } from '@nvx/aperture';
import { useEffect, useId, useRef, useState } from 'react';
import { SafeLink } from '../../../ui/SafeLink';
import { useKept } from './keep';
import { play } from './motion';
import type { BlockProps } from './types';
import { list, n, s } from './types';

type Item = { id: string; text: string; done?: boolean };

export function Checklist({ b, env }: BlockProps) {
  const id = s(b.id);
  const items = list<Item>(b.items);
  const [ticks, setTicks] = useKept<Record<string, boolean>>(env.keep, id, {});
  const at = (it: Item) => (it.id in ticks ? ticks[it.id] === true : it.done === true);
  const done = items.filter(at).length;
  const pct = items.length ? Math.round((done / items.length) * 100) : 0;
  const rows = useRef<Record<string, HTMLElement | null>>({});
  const fill = useRef<HTMLDivElement>(null);
  const seen = useRef(done);
  // The bar moves by intent when a tick changes it; not on the first draw.
  useEffect(() => {
    if (seen.current !== done) play(fill.current, 'transform', { from: { scaleX: 0.9 } });
    seen.current = done;
  }, [done]);
  const title = s(b.title);
  return (
    <div className="cb-checklist" role="group" aria-label={title || 'Checklist'}>
      <div className="cb-checklist__head">
        {title ? <p className="cb-checklist__title">{title}</p> : <span />}
        <p className="cb-checklist__count" aria-live="polite">{`${done} of ${items.length}`}</p>
      </div>
      <div
        className="cb-bar"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Done so far"
      >
        <div ref={fill} className="cb-bar__fill" style={{ width: `${pct}%` }} />
      </div>
      <ul className="cb-checklist__items">
        {items.map((it) => (
          <li
            key={it.id}
            ref={(el) => {
              rows.current[it.id] = el;
            }}
            className="cb-checklist__item"
            data-done={at(it) ? '' : undefined}
          >
            <Checkbox
              checked={at(it)}
              onChange={(next) => {
                setTicks({ ...ticks, [it.id]: next });
                if (next) play(rows.current[it.id], 'acknowledge');
              }}
            >
              {it.text}
            </Checkbox>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function TickGrid({ b, env }: BlockProps) {
  const id = s(b.id);
  const rows = list<string>(b.rows);
  const cols = list<string>(b.cols);
  const [ticks, setTicks] = useKept<Record<string, boolean>>(env.keep, id, {});
  return (
    <div
      className="cb-ticks"
      role="group"
      aria-label="Tick grid"
      style={{ '--cb-cols': cols.length } as React.CSSProperties}
    >
      <div className="cb-ticks__row cb-ticks__row--head" aria-hidden="true">
        <span />
        {cols.map((c, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: columns never reorder
          <span key={i}>{c}</span>
        ))}
      </div>
      {rows.map((r, ri) => {
        const count = cols.filter((_, ci) => ticks[`${ri}.${ci}`]).length;
        return (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: rows never reorder
            key={ri}
            className="cb-ticks__row"
            role="group"
            aria-label={`${r}: ${count} of ${cols.length}`}
          >
            <span className="cb-ticks__name">{r}</span>
            {cols.map((c, ci) => {
              const on = ticks[`${ri}.${ci}`] === true;
              return (
                <button
                  // biome-ignore lint/suspicious/noArrayIndexKey: cells never reorder
                  key={ci}
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  aria-label={`${r}, ${c}`}
                  className="cb-ticks__cell"
                  data-on={on ? '' : undefined}
                  onClick={(e) => {
                    setTicks({ ...ticks, [`${ri}.${ci}`]: !on });
                    if (!on) play(e.currentTarget, 'acknowledge');
                  }}
                />
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

export function Toggle({ b, env }: BlockProps) {
  const [on, setOn] = useKept<boolean>(env.keep, s(b.id), b.value === true);
  return (
    <label className="cb-field cb-field--inline">
      <Switch checked={on} onChange={setOn} label={s(b.label)} />
      <span>{s(b.label)}</span>
    </label>
  );
}

export function InputBlock({ b, env }: BlockProps) {
  const uid = useId();
  const [v, setV] = useKept<string>(env.keep, s(b.id), s(b.value));
  return (
    <div className="cb-field">
      <label htmlFor={uid}>{s(b.label)}</label>
      {b.long === true ? (
        <TextArea
          id={uid}
          rows={3}
          value={v}
          placeholder={s(b.placeholder)}
          onChange={(e) => setV(e.target.value)}
        />
      ) : (
        <Input
          id={uid}
          type={b.number === true ? 'number' : 'text'}
          value={v}
          placeholder={s(b.placeholder)}
          onChange={(e) => setV(e.target.value)}
        />
      )}
    </div>
  );
}

export function SelectBlock({ b, env }: BlockProps) {
  const uid = useId();
  const options = list<{ value: string; label: string }>(b.options);
  const [v, setV] = useKept<string>(env.keep, s(b.id), s(b.value) || (options[0]?.value ?? ''));
  return (
    <div className="cb-field">
      <label htmlFor={uid}>{s(b.label)}</label>
      <Select id={uid} value={v} onChange={(e) => setV(e.target.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Select>
    </div>
  );
}

export function SliderBlock({ b, env }: BlockProps) {
  const uid = useId();
  const [v, setV] = useKept<number>(env.keep, s(b.id), n(b.value, n(b.min)));
  const unit = s(b.unit);
  return (
    <div className="cb-field">
      <div className="cb-field__head">
        <label htmlFor={uid}>{s(b.label)}</label>
        <output htmlFor={uid}>{`${v}${unit ? ` ${unit}` : ''}`}</output>
      </div>
      <input
        id={uid}
        type="range"
        className="cb-range"
        min={n(b.min)}
        max={n(b.max, 100)}
        step={n(b.step, 1)}
        value={v}
        onChange={(e) => setV(Number(e.target.value))}
      />
    </div>
  );
}

export function ButtonBlock({ b, env }: BlockProps) {
  const label = s(b.label);
  const [sent, setSent] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const look = b.primary === true ? 'primary' : 'secondary';
  // A link: through the same guard every link in an answer follows.
  if (s(b.href))
    return (
      <SafeLink href={s(b.href)} className={buttonClass({ variant: look, size: 'sm' })}>
        {label}
      </SafeLink>
    );
  const action = s(b.action);
  return (
    <Button
      type="button"
      variant={look}
      size="sm"
      disabled={env.busy || (!action && !env.canSend)}
      title={!action && !env.canSend ? 'Open this in a thread to send your choices back.' : undefined}
      onClick={() => {
        if (action) env.act(s(b.id), action);
        else {
          env.send(label);
          setSent(true);
          timer.current = setTimeout(() => setSent(false), 2500);
        }
      }}
    >
      {sent ? 'Sent' : label}
    </Button>
  );
}
