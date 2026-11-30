/**
 * ------------------------------------------------------------------
 *  Title    |  Usage in the status bar: the fabric's instrument
 *  Ref      |  DESIGN.md §13.1 · roadmap FB1 · docs/claude-code.md (Usage)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A glance at how full every way of paying is (plan
 *           |  limits, credits, free allowances, nodes, local models),
 *           |  and the way to Settings → Models → Spend and limits.
 *  How      |  The fabric's tightest reading or limit: its meter and
 *           |  share, with the other lines in the tooltip. Without the
 *           |  fabric (an older Core), Claude Code's plan limits as
 *           |  before; with nothing to show, one quiet "Usage". A source
 *           |  reaching your limit claims the arbiter's value class,
 *           |  which moves it to this instrument: never a toast, never
 *           |  a glow. Which segments show is Settings → Layout.
 *  Note     |  No new always-visible words: the segment still reads
 *           |  "62%" and a short window tag, as it did. PX1: the meter
 *           |  is a needle on a half dial with a red zone (Meter, form
 *           |  "needle"); the same instrument, not a second one.
 * ------------------------------------------------------------------
 */

import { segmentClass } from '@nvx/aperture';
import type { FabricHealth } from '@nvx/contracts';
import { Link } from '@tanstack/react-router';
import { useFabric } from '../fabric/api';
import { settingsAt } from '../lib/settingsAt';
import { useClaim } from '../runtime/attention';
import { Icon } from '../ui/Icon';
import { Tip } from '../ui/primitives';
import { toneOf, usePlanLimits, windowLine } from './api';
import { Meter } from './Meter';

const LEVEL = { calm: 'ok', high: 'warn', over: 'critical' } as const;

export function UsageSegment() {
  const health = useFabric().data?.health;
  // A limit crossing is a value event: the arbiter moves it to this instrument.
  useClaim(
    health?.attention
      ? {
          id: 'fabric.limit',
          class: 'value',
          kind: 'badge',
          text: 'a payment source at its limit',
          how: 'the usage instrument',
        }
      : null,
  );
  if (health?.tightest) return <FabricInstrument health={health} />;
  return <PlanSegment />;
}

/** The fabric's instrument: the tightest allowance, the other lines in the tooltip. */
export function FabricInstrument({ health }: { health: FabricHealth }) {
  const t = health.tightest;
  if (!t) return null;
  const pct = Math.round(t.used * 100);
  const tone = t.state === 'exhausted' ? 'over' : t.state === 'approaching' ? 'high' : 'calm';
  const lines = health.lines.filter((l) => l.words).map((l) => l.words);
  // BG1: quiet unless a switch for money happened in the past day; then one more line, in the tooltip only.
  const moved = health.switched ? [health.switched.words.replace(/\.$/, '')] : [];
  const label = `${[t.words, ...lines.filter((l) => !t.words.startsWith(l)), ...moved].join('. ')}. Open usage`;
  return (
    <Tip label={label}>
      <Link
        {...settingsAt('models', 'planLimits')}
        className={segmentClass()}
        data-seg="fabric"
        data-level={LEVEL[tone]}
        aria-label={label}
      >
        <Meter form="needle" percent={pct} tone={tone} label={t.words} />
        <span data-num>{pct}%</span>
      </Link>
    </Tip>
  );
}

/** Claude Code's plan limits, as the segment showed them before the fabric. */
function PlanSegment() {
  const limits = usePlanLimits().data;
  const shown =
    limits?.available !== false
      ? (limits?.windows.find((w) => w.kind === 'session' && w.percent !== null) ??
        limits?.windows.find((w) => w.kind === 'week' && w.percent !== null))
      : undefined;
  const lines = (limits?.windows ?? []).filter((w) => w.kind !== 'other').map((w) => windowLine(w));
  const label = lines.length ? `${lines.join('. ')}. Open usage` : 'Open usage';
  return (
    <Tip label={label}>
      <Link
        {...settingsAt('models', 'planLimits')}
        className={segmentClass()}
        data-level={shown ? LEVEL[toneOf(shown.percent)] : undefined}
        aria-label={label}
      >
        {shown && shown.percent !== null ? (
          <>
            <Meter form="needle" percent={shown.percent} label={windowLine(shown)} />
            <span data-num>{Math.round(shown.percent)}%</span>
            <span className="mute">{shown.kind === 'session' ? '5h' : 'week'}</span>
          </>
        ) : (
          <>
            <Icon name="pulse" size={12} />
            <span className="mute">Usage</span>
          </>
        )}
      </Link>
    </Tip>
  );
}
