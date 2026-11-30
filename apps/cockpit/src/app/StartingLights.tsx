/**
 * ------------------------------------------------------------------
 *  Title    |  Starting as light
 *  Ref      |  PX1 · DESIGN §13.14 · app/startingState.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  While NVX Ancile starts, show each service lighting as
 *           |  it comes online, in place of a progress bar. A service
 *           |  that fails stays dark, with the reason it gave and what
 *           |  to do.
 *  How      |  One lamp per service. lit: a filled lamp and a tick.
 *           |  coming: a hollow lamp and a clock. dark: a hollow lamp
 *           |  and a cross. The shape says it as well as the colour.
 *           |  A lamp lights with a short swell; Balanced and Beautiful
 *           |  add a soft glow, Performance draws it flat, and Reduced
 *           |  motion lights it at once. The list is a polite status,
 *           |  so a screen reader hears each service as it comes.
 *  Note     |  Nothing here blocks the app: "Open NVX Ancile" is always
 *           |  there. Copy: sentence case, no hype.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { SERVICE_NAME } from '../ops/serviceNames';
import { Icon } from '../ui/Icon';
import '../styles/px-start.css';
import type { Light, Row } from './startingState';

const WORDS: Record<Light, string> = { lit: 'Ready', coming: 'Starting', dark: 'Not running' };
const GLYPH = { lit: 'check', coming: 'clock', dark: 'close' } as const;

/** Core is the one the person is talking to; it has no probe of its own. */
const CORE = { title: 'Core', role: 'Runs your threads, memory and everything else' };

export const nameOf = (id: string): { title: string; role: string } =>
  id === 'core' ? CORE : (SERVICE_NAME[id] ?? { title: id, role: '' });

export function StartingLights({
  rows,
  onOpen,
  contained = false,
}: {
  rows: readonly Row[];
  onOpen: () => void;
  /** Drawn in a box of its own (the gallery) instead of over the whole window. */
  contained?: boolean;
}) {
  const lit = rows.filter((r) => r.light === 'lit').length;
  const dark = rows.filter((r) => r.light === 'dark').length;
  const summary =
    lit === rows.length
      ? 'Everything is ready.'
      : dark > 0
        ? `${dark} ${dark === 1 ? 'part is' : 'parts are'} not running. The rest is starting.`
        : `${lit} of ${rows.length} ready.`;
  return (
    <div
      className="px-start"
      data-contained={contained || undefined}
      role="dialog"
      aria-modal="true"
      aria-labelledby="px-start-title"
    >
      <section className="px-start__card">
        <h1 id="px-start-title" className="px-start__title">
          Starting NVX Ancile
        </h1>
        <p className="px-start__lede" role="status">
          {summary}
        </p>
        <ul className="px-start__list">
          {rows.map((r) => {
            const n = nameOf(r.id);
            return (
              <li key={r.id} className="px-start__row" data-light={r.light} data-service={r.id}>
                <span className="px-start__lamp" aria-hidden="true">
                  <Icon name={GLYPH[r.light]} size={12} />
                </span>
                <span className="px-start__words">
                  <span className="px-start__name">{n.title}</span>
                  {r.light === 'dark' ? (
                    <span className="px-start__why">
                      {r.reason ?? 'It did not answer.'}
                      {r.fix ? ` ${r.fix}` : ''}
                    </span>
                  ) : (
                    <span className="px-start__role mute">{n.role}</span>
                  )}
                </span>
                <span className="px-start__state" data-text="meta">
                  {WORDS[r.light]}
                </span>
              </li>
            );
          })}
        </ul>
        <div className="px-start__actions">
          <Button type="button" variant="primary" onClick={onOpen}>
            Open NVX Ancile
          </Button>
        </div>
      </section>
    </div>
  );
}
