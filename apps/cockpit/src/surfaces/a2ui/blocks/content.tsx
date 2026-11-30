/**
 * ------------------------------------------------------------------
 *  Title    |  Building blocks: content (heading ... table)
 *  Ref      |  roadmap DI1, XP7a (CMP1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The things a card says: headings, words, lists, quotes,
 *           |  badges, callouts, a stat with its change, a progress
 *           |  bar or ring, key and value pairs, an image, an icon,
 *           |  a timeline of steps and a small table.
 *  How      |  Text is a text node, always (never HTML). Tone is
 *           |  colour from the tokens plus a word for a screen
 *           |  reader, so colour is never the only signal. An image
 *           |  goes through the thread's image frame (a remote one
 *           |  asks first and comes through Core) and is not loaded
 *           |  at all in a private notebook. A link goes through the
 *           |  link guard.
 * ------------------------------------------------------------------
 */

import { Table, Tbody, Td, Th, Thead, Tr } from '@nvx/aperture';
import { useEffect, useRef } from 'react';
import { ThreadImage } from '../../../images/ThreadImage';
import { Icon, isIconName } from '../../../ui/Icon';
import { SafeLink } from '../../../ui/SafeLink';
import { play, useArrive } from './motion';
import type { BlockProps } from './types';
import { list, n, s } from './types';

export function Heading({ b }: BlockProps) {
  const level = Math.min(3, Math.max(1, n(b.level, 2)));
  return (
    <p className="cb-heading" data-level={level} role="heading" aria-level={level + 1}>
      {s(b.text)}
    </p>
  );
}

export function Text({ b }: BlockProps) {
  const href = s(b.href);
  const body = href ? (
    <SafeLink href={href} className="cb-link">
      {s(b.text)}
    </SafeLink>
  ) : (
    s(b.text)
  );
  return (
    <p
      className="cb-text"
      data-tone={s(b.tone) || undefined}
      data-problem={b.problem === true ? '' : undefined}
    >
      {body}
    </p>
  );
}

export function List({ b }: BlockProps) {
  const Tag = b.ordered === true ? 'ol' : 'ul';
  return (
    <Tag className="cb-list">
      {list<string>(b.items).map((x, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the model's list items never reorder
        <li key={i}>{x}</li>
      ))}
    </Tag>
  );
}

export function Quote({ b }: BlockProps) {
  return (
    <figure className="cb-quote">
      <blockquote>{s(b.text)}</blockquote>
      {s(b.by) ? <figcaption>{s(b.by)}</figcaption> : null}
    </figure>
  );
}

const TONE_WORD: Record<string, string> = {
  info: 'Note',
  success: 'Good',
  warn: 'Careful',
  danger: 'Problem',
};

export function Badge({ b }: BlockProps) {
  const tone = s(b.tone);
  return (
    <span className="cb-badge" data-tone={tone || undefined}>
      {tone ? <span className="cb-sr">{TONE_WORD[tone]}: </span> : null}
      {s(b.text)}
    </span>
  );
}

export function Callout({ b }: BlockProps) {
  const tone = s(b.tone) || 'info';
  const ref = useRef<HTMLDivElement>(null);
  useArrive(ref);
  return (
    <div ref={ref} className="cb-callout" data-tone={tone} role="note">
      <span className="cb-sr">{TONE_WORD[tone]}: </span>
      {s(b.title) ? <p className="cb-callout__title">{s(b.title)}</p> : null}
      {s(b.text) ? <p className="cb-callout__text">{s(b.text)}</p> : null}
    </div>
  );
}

/** The direction a change reads in: a leading minus, "down", "fell" or an arrow is down; a plus or "up" is up. */
function direction(change: string): 'up' | 'down' | 'flat' {
  const t = change.trim().toLowerCase();
  if (/^(-|−|–|↓|down|fell|drop|less|lower)/.test(t)) return 'down';
  if (/^(\+|↑|up|rose|more|higher|gain)/.test(t)) return 'up';
  return 'flat';
}

export function Stat({ b }: BlockProps) {
  const change = s(b.change);
  const dir = change ? direction(change) : null;
  return (
    <div className="cb-stat">
      <p className="cb-stat__label">{s(b.label)}</p>
      <p className="cb-stat__value">{s(b.value)}</p>
      {change ? (
        <p className="cb-stat__change" data-dir={dir}>
          <span className="cb-sr">{dir === 'up' ? 'Up: ' : dir === 'down' ? 'Down: ' : 'Change: '}</span>
          <span aria-hidden="true" className="cb-stat__mark" />
          {change}
        </p>
      ) : null}
      {s(b.hint) ? <p className="cb-stat__hint">{s(b.hint)}</p> : null}
    </div>
  );
}

export function Progress({ b }: BlockProps) {
  const max = n(b.max, 100) || 100;
  const value = Math.min(max, Math.max(0, n(b.value)));
  const pct = Math.round((value / max) * 100);
  const fill = useRef<HTMLDivElement>(null);
  const ring = useRef<SVGSVGElement>(null);
  const label = s(b.label);
  const words = s(b.text) || `${pct}%`;
  // The fill grows from the start when the block arrives, and again as the value moves.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the value is the trigger
  useEffect(() => {
    if (fill.current) play(fill.current, 'transform', { from: { scaleX: 0 } });
    if (ring.current) play(ring.current, 'arrive');
  }, [pct]);
  if (b.ring === true) {
    const r = 15.9155;
    return (
      <div className="cb-progress cb-progress--ring">
        <svg
          ref={ring}
          viewBox="0 0 36 36"
          className="cb-ring"
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={label || 'Progress'}
        >
          <circle className="cb-ring__track" cx="18" cy="18" r={r} />
          <circle className="cb-ring__fill" cx="18" cy="18" r={r} strokeDasharray={`${pct} ${100 - pct}`} />
        </svg>
        <div className="cb-progress__words">
          {label ? <p className="cb-progress__label">{label}</p> : null}
          <p className="cb-progress__value">{words}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="cb-progress">
      <div className="cb-progress__head">
        {label ? <p className="cb-progress__label">{label}</p> : <span />}
        <p className="cb-progress__value">{words}</p>
      </div>
      <div
        className="cb-bar"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label || 'Progress'}
      >
        <div ref={fill} className="cb-bar__fill" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function Kv({ b }: BlockProps) {
  return (
    <dl className="cb-kv">
      {list<{ label: string; value: string }>(b.items).map((x, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: pairs never reorder
        <div key={i} className="cb-kv__row">
          <dt>{x.label}</dt>
          <dd>{x.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ImageBlock({ b, env }: BlockProps) {
  const alt = s(b.alt);
  // A private notebook keeps everything here: the picture is not asked for, whoever it came from.
  if (env.isPrivate)
    return (
      <p
        className="cb-text"
        data-tone="muted"
      >{`Image not loaded in a private notebook${alt ? `: ${alt}` : ''}.`}</p>
    );
  return (
    <figure className="cb-image">
      <ThreadImage src={s(b.src)} alt={alt} />
      {alt ? <figcaption>{alt}</figcaption> : null}
    </figure>
  );
}

export function IconBlock({ b }: BlockProps) {
  const name = s(b.name);
  const label = s(b.label);
  return (
    <span className="cb-icon">
      {isIconName(name) ? <Icon name={name} size={16} {...(label ? { label } : {})} /> : null}
      {label ? <span>{label}</span> : null}
    </span>
  );
}

export function Timeline({ b }: BlockProps) {
  return (
    <ol className="cb-timeline">
      {list<{ title: string; text?: string; at?: string; state?: string }>(b.steps).map((x, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: steps never reorder
        <li key={i} className="cb-timeline__step" data-state={x.state}>
          <span className="cb-timeline__dot" aria-hidden="true" />
          <div>
            <p className="cb-timeline__title">
              {x.at ? <span className="cb-timeline__at">{x.at}</span> : null}
              {x.title}
              {x.state ? (
                <span className="cb-sr">{` (${x.state === 'doing' ? 'in progress' : x.state})`}</span>
              ) : null}
            </p>
            {x.text ? <p className="cb-timeline__text">{x.text}</p> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

export function TableBlock({ b }: BlockProps) {
  const cols = list<string>(b.columns);
  const rows = list<string[]>(b.rows);
  const width = Math.max(cols.length, ...rows.map((r) => r.length), 1);
  return (
    <Table label={s(b.title) || 'Table'} columns={width} wrapClassName="cb-table">
      {cols.length ? (
        <Thead>
          <Tr>
            {cols.map((c, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: columns never reorder
              <Th key={i} scope="col">
                {c}
              </Th>
            ))}
          </Tr>
        </Thead>
      ) : null}
      <Tbody>
        {rows.map((r, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows never reorder
          <Tr key={i}>
            {Array.from({ length: width }, (_, k) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: cells never reorder
              <Td key={k}>{r[k] ?? ''}</Td>
            ))}
          </Tr>
        ))}
      </Tbody>
    </Table>
  );
}
