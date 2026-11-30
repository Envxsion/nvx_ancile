/**
 * ------------------------------------------------------------------
 *  Title    |  Meters
 *  Ref      |  DESIGN.md §8.4, §13.1 · docs/claude-code.md (Usage)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One meter for everything that fills up: a thread's
 *           |  context (Ancile's estimate or Claude Code's own count)
 *           |  and a Claude plan's limits.
 *  How      |  A thin track, its fill scaled with a transform, and a
 *           |  tick where compaction happens. Neutral, then --warn
 *           |  near the line, then --fail at it. ContextGauge is the
 *           |  status bar's and the Claude Code line's: "62%" with a
 *           |  tooltip "62% of context: compacts at 95%".
 *           |  PX1: form="needle" reads the same value as a needle on a
 *           |  half dial with a red zone from the "over" line, where a
 *           |  bare number says less (plan allowances and limits). The
 *           |  needle swings on a spring-like ease; with Reduced motion
 *           |  or Performance it jumps. No value: no needle is drawn.
 *  Note     |  Never violet (that is for live state) and never gold
 *           |  (gold means kept, not a warning). The red zone is also a
 *           |  different shape (a thick arc), so it is not colour alone.
 * ------------------------------------------------------------------
 */

import { type MeterTone, toneOf } from './api';
import '../styles/usage.css';

export function Meter({
  percent,
  tone,
  mark,
  size = 'small',
  label,
  form = 'bar',
  over = 90,
}: {
  percent: number | null;
  tone?: MeterTone;
  /** A tick, as a percent: where compaction happens. */
  mark?: number | null;
  size?: 'small' | 'large';
  label: string;
  /** PX1: a needle on a half dial instead of a bar. */
  form?: 'bar' | 'needle';
  /** Where the red zone starts, as a percent (the same line as the "over" tone). */
  over?: number;
}) {
  const p = percent === null ? 0 : Math.max(0, Math.min(100, percent));
  if (form === 'needle')
    return <Needle percent={percent} tone={tone ?? toneOf(percent, over)} label={label} over={over} />;
  // A meter with no value is not a meter: say it is not reported, and leave the empty track decorative.
  if (percent === null)
    return (
      <span className="u-meter" data-size={size} data-tone={tone ?? toneOf(percent)}>
        <span className="sr-only">{label}: not reported</span>
        <span className="u-meter__fill" aria-hidden="true" style={{ transform: 'scaleX(0)' }} />
      </span>
    );
  return (
    <span
      className="u-meter"
      data-size={size}
      data-tone={tone ?? toneOf(percent)}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(p)}
    >
      <span className="u-meter__fill" style={{ transform: `scaleX(${p / 100})` }} />
      {mark ? <span className="u-meter__mark" style={{ left: `${Math.min(100, mark)}%` }} /> : null}
    </span>
  );
}

/** How a context's fill reads: the tone steps sit just under and at the compaction line. */
export function contextTone(percent: number, compactsAt: number | null): MeterTone {
  const line = compactsAt ?? 95;
  return percent >= line - 0.5 ? 'over' : percent >= Math.min(80, line - 10) ? 'high' : 'calm';
}

export function contextWords(percent: number, compactsAt: number | null): string {
  const used = `${Math.round(percent)}% of context`;
  return compactsAt ? `${used}: compacts at ${Math.round(compactsAt)}%` : used;
}

/** The context meter, the same for a normal thread and a Claude Code one. */
export function ContextGauge({ percent, compactsAt }: { percent: number; compactsAt: number | null }) {
  return (
    <span className="u-gauge">
      <Meter
        percent={percent}
        tone={contextTone(percent, compactsAt)}
        mark={compactsAt}
        label={contextWords(percent, compactsAt)}
      />
      <span className="u-gauge__num" data-num>
        {Math.round(percent)}%
      </span>
    </span>
  );
}

/* ---- the needle (PX1) ------------------------------------------------------------------- */

/** The half dial: 0 at the left, 100 at the right, a point on the arc at `pct`. */
const R = 11;
const CX = 14;
const CY = 14;
export function arcPoint(pct: number, r = R): { x: number; y: number } {
  const a = Math.PI * (1 - Math.max(0, Math.min(100, pct)) / 100);
  return { x: +(CX + r * Math.cos(a)).toFixed(2), y: +(CY - r * Math.sin(a)).toFixed(2) };
}
export function arcPath(from: number, to: number, r = R): string {
  const a = arcPoint(from, r);
  const b = arcPoint(to, r);
  return `M${a.x} ${a.y}A${r} ${r} 0 0 1 ${b.x} ${b.y}`;
}
/** The needle's turn, in degrees from straight up: -90 at 0, +90 at 100. */
export const needleDeg = (pct: number): number =>
  Math.round((Math.max(0, Math.min(100, pct)) / 100) * 180 - 90);

function Needle({
  percent,
  tone,
  label,
  over,
}: {
  percent: number | null;
  tone: MeterTone;
  label: string;
  over: number;
}) {
  const known = percent !== null;
  const p = known ? Math.max(0, Math.min(100, percent)) : 0;
  return (
    <span
      className="u-needle"
      data-tone={tone}
      data-known={known || undefined}
      {...(known
        ? {
            role: 'meter',
            'aria-label': label,
            'aria-valuemin': 0,
            'aria-valuemax': 100,
            'aria-valuenow': Math.round(p),
          }
        : {})}
    >
      {known ? null : <span className="sr-only">{label}: not reported</span>}
      <svg className="u-needle__dial" width="28" height="16" viewBox="0 0 28 16" aria-hidden="true">
        <path className="u-needle__track" d={arcPath(0, over)} />
        <path className="u-needle__zone" d={arcPath(over, 100)} />
        {known ? (
          <g className="u-needle__hand" style={{ transform: `rotate(${needleDeg(p)}deg)` }}>
            <path d={`M${CX} ${CY}L${CX} ${CY - R + 1}`} />
          </g>
        ) : null}
        <circle className="u-needle__hub" cx={CX} cy={CY} r="1.6" />
      </svg>
    </span>
  );
}
