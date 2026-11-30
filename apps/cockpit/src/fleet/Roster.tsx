/**
 * ------------------------------------------------------------------
 *  Title    |  The usage roster in the status bar
 *  Ref      |  roadmap AB1 · packages/contracts/src/fleet.ts (rosterOf) · fabric/plans.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The plans you use (Claude Code, Codex and the rest) with
 *           |  what is left of each, quiet at rest and opening to the
 *           |  detail: each plan's tightest window, how much is left,
 *           |  when it resets, and a word when the figure is only
 *           |  NVX Ancile's own count.
 *  How      |  `rosterOf` works the list out from the plan cards the
 *           |  Plans screen already reads (GET /plans, kept fresh by
 *           |  the plan.allowance.changed event): no new request, no
 *           |  timer. The bar shows the two tightest as a short name
 *           |  and the share left, "Claude 62%"; the rest are in the
 *           |  popover. With no plan in use it draws nothing.
 *  Note     |  New always-visible words, one short line: the names and
 *           |  the share left of at most two plans, only while you use
 *           |  a plan. A plan near its limit says so in colour and in
 *           |  words ("nearly used up"), never by a toast or a glow.
 * ------------------------------------------------------------------
 */

import { Popover, segmentClass } from '@nvx/aperture';
import { type RosterPlan, roomLeft, rosterOf } from '@nvx/contracts';
import { Link } from '@tanstack/react-router';
import { usePlans } from '../fabric/plans';
import { settingsAt } from '../lib/settingsAt';
import { Icon } from '../ui/Icon';

/** "9:00 pm", or "Mon 9:00 pm" when it is not today. 12-hour, as everywhere in the app. */
export function resetWords(iso: string | null, now = Date.now()): string | null {
  if (!iso) return null;
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return null;
  const time = t.toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true });
  const today = new Date(now).toDateString() === t.toDateString();
  return today ? time : `${t.toLocaleDateString('en-GB', { weekday: 'short' })} ${time}`;
}

const STATE_WORDS: Record<RosterPlan['state'], string> = {
  ok: '',
  approaching: 'nearly used up',
  exhausted: 'used up',
  waiting: 'waiting for its next report',
};

/** One plan, as a sentence: "Claude: 62% of the week left, resets Mon 9:00 pm". */
export function planLine(p: RosterPlan, now = Date.now()): string {
  const left = roomLeft(p.used);
  const reset = resetWords(p.resets_at, now);
  if (left === null) return `${p.name}: ${STATE_WORDS[p.state] || 'no figure yet'}`;
  return [
    `${p.name}: ${left}% ${p.window ? `of the ${p.window} ` : ''}left${reset ? `, resets ${reset}` : ''}`,
    STATE_WORDS[p.state],
    p.may_be_lower ? 'may be lower: use outside NVX Ancile is not counted' : '',
  ]
    .filter(Boolean)
    .join('. ');
}

export interface RosterViewProps {
  plans: readonly RosterPlan[];
  now?: number;
}

/** The bar's segment and its popover. Draws nothing when no plan is in use. */
export function RosterView({ plans, now = Date.now() }: RosterViewProps) {
  if (plans.length === 0) return null;
  const shown = plans.slice(0, 2);
  const label = `Plans: ${plans.map((p) => planLine(p, now)).join('. ')}`;
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          className={segmentClass()}
          data-seg="roster"
          aria-label={`${label}. Open the detail`}
        >
          <span className="fl-roster">
            {shown.map((p) => (
              <span key={p.id} className="fl-roster__plan" data-state={p.state}>
                <span>{p.name}</span>
                <span data-num>{roomLeft(p.used) === null ? '–' : `${roomLeft(p.used)}%`}</span>
              </span>
            ))}
            {plans.length > shown.length ? (
              <span className="mute">+{plans.length - shown.length}</span>
            ) : null}
          </span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="fl-pop" side="top" align="start" aria-label="Your plans">
          <p className="fl-pop__head">Plans you use</p>
          <ul className="fl-pop__list">
            {plans.map((p) => {
              const left = roomLeft(p.used);
              return (
                <li key={p.id} className="fl-pop__plan" data-state={p.state}>
                  <div className="fl-pop__line">
                    <span>{p.name}</span>
                    <span data-num>{left === null ? 'No figure yet' : `${left}% left`}</span>
                  </div>
                  {left === null ? null : (
                    <div
                      className="fl-bar-fill"
                      role="img"
                      aria-label={`${Math.round((p.used ?? 0) * 100)}% used`}
                    >
                      <span style={{ width: `${Math.min(100, Math.round((p.used ?? 0) * 100))}%` }} />
                    </div>
                  )}
                  <span className="fl-pop__sub">{planLine(p, now).slice(p.name.length + 2)}</span>
                </li>
              );
            })}
          </ul>
          <Link {...settingsAt('models', 'planLimits')} className="fl-pop__sub">
            <Icon name="pulse" size={12} /> Open plan limits
          </Link>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** What the status bar holds. */
export function RosterSegment() {
  const cards = usePlans().data?.items ?? [];
  return <RosterView plans={rosterOf(cards)} />;
}
