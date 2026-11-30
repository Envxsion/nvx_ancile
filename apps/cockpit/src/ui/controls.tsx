/**
 * ------------------------------------------------------------------
 *  Title    |  Controls
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Range and Ticker: a slider with its value beside it,
 *           |  and a number that rolls to its new value.
 *  How      |  Range is a native range input styled in base.css; the
 *           |  ticker is Aperture's NumberTicker (Transform intent).
 *  Note     |  Switch, Checkbox, Radio and Segmented are Aperture's
 *           |  toggles family (UO1a): import them from @nvx/aperture.
 * ------------------------------------------------------------------
 */

import { NumberTicker } from '@nvx/aperture';
import type { CSSProperties } from 'react';

export function Range({
  value,
  min,
  max,
  step = 1,
  onChange,
  label,
  format = (v) => String(v),
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (next: number) => void;
  label: string;
  format?: (v: number) => string;
}) {
  const fill = `${((value - min) / (max - min)) * 100}%`;
  return (
    <span className="range-field">
      <input
        type="range"
        className="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        aria-valuetext={format(value)}
        style={{ '--fill': fill } as CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <output className="range-field__value" data-num>
        {format(value)}
      </output>
    </span>
  );
}

/**
 * A number that rolls to its new value instead of jumping: costs, counts,
 * percentages in the status bar. Tabular figures keep it from wobbling.
 * The one shared ticker is Aperture's NumberTicker (D11): it moves on the
 * Transform intent and jumps when motion is reduced or still.
 */
export function Ticker({
  value,
  format = (v) => Math.round(v).toLocaleString('en-GB'),
  className,
}: {
  value: number;
  format?: (v: number) => string;
  className?: string;
}) {
  return <NumberTicker value={value} format={format} className={className} />;
}
