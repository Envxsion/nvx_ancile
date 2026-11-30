/**
 * ------------------------------------------------------------------
 *  Title    |  Do not disturb
 *  Ref      |  UX2 · NT2 (the Free part) · settings row notifications.dnd
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Turn quiet on for an hour, until tomorrow, until you
 *           |  turn it off, or for hours of the day. While it is on,
 *           |  only approvals pop up or sound; the rest waits in the
 *           |  notification centre.
 *  How      |  One control for the centre and for Settings: it reads
 *           |  and writes the one preference (notifications.dnd, the
 *           |  value in @nvx/contracts/dnd) and says in words what is
 *           |  keeping it on and when that ends.
 *  Note     |  Nothing here ticks. The words are worked out when the
 *           |  control draws.
 * ------------------------------------------------------------------
 */

import { Button, Input } from '@nvx/aperture';
import {
  type Dnd,
  type DndState,
  dndForHours,
  dndOf,
  dndState,
  dndStop,
  dndUntilTomorrow,
} from '@nvx/contracts/dnd';

const SCHEDULE_DEFAULT = { from: '22:00', to: '07:00' };

const clock = (d: Date) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/** "Off", or what is keeping it on and when it stops. */
export function dndWords(state: DndState, now: Date = new Date()): string {
  if (!state.active) return 'Off';
  if (!state.ends) return 'On until you turn it off';
  const sameDay = state.ends.toDateString() === now.toDateString();
  const when = sameDay ? clock(state.ends) : `tomorrow ${clock(state.ends)}`;
  return state.why === 'schedule' ? `On until ${when}, by your hours` : `On until ${when}`;
}

export function DndControl({ value, onChange }: { value: Dnd | undefined; onChange: (next: Dnd) => void }) {
  const now = new Date();
  const state = dndState(value, now);
  const d = dndOf(value);
  const schedule = d.schedule;
  return (
    <div className="dnd">
      <p className="dnd__state" role="status" data-active={state.active || undefined}>
        {dndWords(state, now)}
      </p>
      <div className="dnd__row">
        <Button type="button" size="sm" onClick={() => onChange(dndForHours(value, 1, new Date()))}>
          For 1 hour
        </Button>
        <Button type="button" size="sm" onClick={() => onChange(dndUntilTomorrow(value, new Date()))}>
          Until tomorrow
        </Button>
        <Button type="button" size="sm" onClick={() => onChange({ ...d, on: true, until: null })}>
          Until I turn it off
        </Button>
        {state.active ? (
          <Button
            type="button"
            variant="quiet"
            size="sm"
            onClick={() => onChange(dndStop(value, new Date()))}
          >
            Turn off
          </Button>
        ) : null}
      </div>
      <div className="dnd__schedule">
        <Button
          type="button"
          size="sm"
          aria-pressed={!!schedule}
          onClick={() => onChange({ ...d, schedule: schedule ? null : SCHEDULE_DEFAULT, skip: null })}
        >
          {schedule ? 'Remove daily hours' : 'Set daily hours'}
        </Button>
        {schedule ? (
          <span className="dnd__hours">
            <label>
              <span className="mute">From</span>
              <Input
                type="time"
                size="sm"
                value={schedule.from}
                onChange={(e) =>
                  e.target.value && onChange({ ...d, schedule: { ...schedule, from: e.target.value } })
                }
              />
            </label>
            <label>
              <span className="mute">To</span>
              <Input
                type="time"
                size="sm"
                value={schedule.to}
                onChange={(e) =>
                  e.target.value && onChange({ ...d, schedule: { ...schedule, to: e.target.value } })
                }
              />
            </label>
          </span>
        ) : null}
      </div>
    </div>
  );
}
