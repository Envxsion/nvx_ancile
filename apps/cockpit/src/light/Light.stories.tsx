/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the light cycle
 *  Ref      |  ST1 §13 (ST1e) · ST1e C · docs/testing.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Each phase of the day by Day and by Night (the Day
 *           |  theme alone and the Night theme alone, the world the
 *           |  gallery is in), the handover at its flip minute and a
 *           |  minute either side, a handover held still by a drag, an
 *           |  approval and Presentation mode, follow the sun with no
 *           |  place set, Reduced motion, and the lowest fidelity.
 *  How      |  Every state has its own fixed clock. The stage is a
 *           |  small workspace in the shape UO1 will give the app (a
 *           |  bar on top, a bar down the side, a tile, gutters
 *           |  between), registered with the light cycle the way the
 *           |  app registers its own bars and tiles, so the ground
 *           |  grade, the casts, the rims and the tint all show. The
 *           |  real engine runs on it; only the clock and the rails
 *           |  are the story's.
 *  Note     |  The standard states do not apply to light; the reason
 *           |  is given for each.
 * ------------------------------------------------------------------
 */

import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import '../styles/light-stage.css';
import { ScheduleControl } from '../routes/settings/WorldControls';
import { usePrefs } from '../state/prefs';
import { SkyDial } from './Dial';
import type { Engine } from './engine';
import { type EngineConfig, engineConfig } from './plan';
import { useLightTarget } from './targets';

interface Hold {
  /** Why nothing may change: a drag, an approval, Presentation mode. */
  reason: 'drag' | 'approval' | 'presentation';
}

interface StageProps {
  /** The first clock, in minutes after midnight. */
  at: number;
  /** Move the clock here once the light is on (a flip, or a hold) and tell it. */
  move?: { at: number; hold?: Hold; still?: boolean };
  /** Day and night on a schedule (the clock decides), or the theme the gallery is in all day. */
  two?: boolean;
  by?: EngineConfig['by'];
  fid?: 'performance' | 'balanced' | 'beautiful';
  reduced?: boolean;
  /** Day from, to (minutes). */
  day?: [number, number];
  /** UO1g: the app as a person sees it: Pro on, the tile a long thread scrolled to its end, the pointer over it. */
  thread?: boolean;
}

const at = (m: number) => new Date(2026, 9, 22, Math.floor(m / 60), m % 60, 0);

function LightStage(p: StageProps) {
  const top = useLightTarget('bar');
  const side = useLightTarget('bar');
  const tile = useLightTarget('tile');
  const [ready, setReady] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!p.thread) return;
    const root = document.documentElement;
    const was = root.dataset.edition;
    root.dataset.edition = 'pro';
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
    return () => {
      if (was === undefined) delete root.dataset.edition;
      else root.dataset.edition = was;
    };
  }, [p.thread]);
  const engine = useRef<Engine | null>(null);
  useEffect(() => {
    const root = document.documentElement;
    const was = { fid: root.dataset.fid, motion: root.dataset.motion };
    if (p.fid) root.dataset.fid = p.fid;
    if (p.reduced) root.dataset.motion = 'reduced';
    const clock = { now: at(p.at), held: null as string | null, still: true };
    const [from, to] = p.day ?? [420, 1110];
    const mode = p.two ? 'two' : root.dataset.theme === 'light' ? 'day' : 'night';
    const cfg = engineConfig({ v: 1, mode, by: p.by ?? 'times', from, to, day: 'lime', night: 'basalt' }, 60);
    let alive = true;
    void import('./runner').then(({ createEngine }) => {
      if (!alive) return;
      const e = createEngine(cfg, {
        rails: { busy: () => clock.held, idle: () => clock.still, stop: () => undefined },
        systemLight: () => true,
        now: () => clock.now,
      });
      engine.current = e;
      if (e && p.move) {
        clock.now = at(p.move.at);
        clock.held = p.move.hold?.reason ?? null;
        clock.still = p.move.still ?? true;
        e.sync('tick');
      }
      setReady(true);
    });
    return () => {
      alive = false;
      engine.current?.stop();
      engine.current = null;
      if (was.fid === undefined) root.removeAttribute('data-fid');
      else root.dataset.fid = was.fid;
      if (was.motion === undefined) root.removeAttribute('data-motion');
      else root.dataset.motion = was.motion;
    };
  }, [p.at, p.move, p.two, p.by, p.fid, p.reduced, p.day]);
  return (
    <div className="lcs" data-light-ready={ready ? '' : undefined}>
      <header ref={top} className="lcs__top">
        <strong>NVX Ancile</strong>
        <span className="lcs__spacer" />
        <small data-num>{p.at >= 0 ? clockOf(p.move?.at ?? p.at) : ''}</small>
        <SkyDial />
      </header>
      <nav ref={side} className="lcs__side" aria-label="Sample sidebar">
        <span title="Kingsford depot">Kingsford depot</span>
        <span title="Sodium-ion or LFP">Sodium-ion or LFP</span>
        <span title="Tariff modelling">Tariff modelling</span>
        <small>3 threads</small>
      </nav>
      <section
        ref={tile}
        className="lcs__tile"
        data-thread={p.thread ? '' : undefined}
        style={{ '--stage': 1 } as CSSProperties}
      >
        {p.thread ? (
          <div ref={scroller} className="lcs__scroll" data-scrollable>
            {Array.from({ length: 16 }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list of words
              <p key={i}>
                The supervisor graded each placement evaluation, and nothing goes live until you approve the
                redactions. It asked me to keep clear of the Operator and assessment files while it works.
              </p>
            ))}
          </div>
        ) : null}
        <h3 hidden={!!p.thread}>What are you working on?</h3>
        <p hidden={!!p.thread}>
          The sidebar and the bars are on the ground and take the tint of the light. This tile keeps its own
          surface all day.
        </p>
        <small hidden={!!p.thread}>Updated a minute ago, 12 sources</small>
      </section>
    </div>
  );
}

const clockOf = (m: number) => {
  const d = at(m);
  return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
};

const NA = (why: string) => na(why);
const light = 'The light has no data of its own: it follows the clock, so this state does not apply.';

/** The tile states: the stage is a tile the width of the cell. */
const stage = (props: StageProps) => ({ render: () => <LightStage {...props} /> });

const phase = (minute: number) => stage({ at: minute });

/** A schedule control, for follow the sun with no place set. */
function SunSchedule() {
  const set = usePrefs((s) => s.set);
  const a = usePrefs((s) => s.prefs.appearance);
  useEffect(() => {
    set(
      'appearance',
      { world: 'schedule', schedule: { by: 'sun', from: 420, to: 1110 }, place: null },
      { silent: true },
    );
  }, [set]);
  return (
    // As SettingRow draws it: a control sits in a fieldset of this class, which is where its target sizes are set.
    <fieldset className="st-ctl" style={{ padding: 12, maxWidth: 520 }}>
      <ScheduleControl
        value={a.schedule}
        onChange={(v) => set('appearance', { schedule: v as typeof a.schedule })}
      />
    </fieldset>
  );
}

export default defineStories({
  id: 'light.cycle',
  title: 'The light cycle',
  minTile: [240, 420],
  maturity: 'draft',
  meta: { layer: 0, intent: 'monitor', attention: 'none' },
  states: {
    loading: NA(light),
    empty: NA(light),
    error: NA(
      'The light cannot fail visibly: where it cannot run (forced colours, safe mode) the plain theme stays.',
    ),
    partial: NA(light),
    cancelled: NA(
      'A preview that is stopped puts the real time back at once: the same picture as the clock.',
    ),
    offline: NA('The light uses nothing from Core or the network.'),
    private: NA('A private notebook changes no colour: the light is the same.'),
    noKey: NA(light),
    overBudget: NA(light),
    modelUnavailable: NA(light),

    // The Day theme alone and the Night theme alone, as the gallery's world: one story per phase of the clock.
    'before-dawn': phase(5 * 60 + 48),
    'cloudy-morning': phase(7 * 60 + 30),
    'late-morning': phase(10 * 60),
    noon: phase(12 * 60 + 45),
    afternoon: phase(15 * 60 + 30),
    'golden-hour': phase(17 * 60 + 15),
    dusk: phase(18 * 60 + 50),
    evening: phase(20 * 60 + 30),
    midnight: phase(7),
    'small-hours': phase(3 * 60 + 50),

    // Day and night on a schedule, Day from 7:00 am to 6:30 pm: the clock decides the world.
    'dusk-window-start': stage({ at: 17 * 60 + 30, two: true }),
    'dusk-middle': stage({ at: 18 * 60 + 10, two: true }),
    'one-minute-before-the-flip': stage({ at: 18 * 60 + 29, two: true }),
    'the-flip-minute': stage({ at: 18 * 60 + 29, move: { at: 18 * 60 + 30 }, two: true }),
    'one-minute-after-the-flip': stage({ at: 18 * 60 + 29, move: { at: 18 * 60 + 31 }, two: true }),
    'dawn-flip-minute': stage({ at: 6 * 60 + 59, move: { at: 7 * 60 }, two: true }),
    'dawn-window-end': stage({ at: 7 * 60 + 30, two: true }),

    // The same handover, held still: it waits at the edge of the grey band, readable, until it is let go.
    'held-by-a-drag': stage({
      at: 18 * 60 + 5,
      move: { at: 18 * 60 + 40, hold: { reason: 'drag' } },
      two: true,
    }),
    'held-by-an-approval': stage({
      at: 18 * 60 + 5,
      move: { at: 18 * 60 + 40, hold: { reason: 'approval' } },
      two: true,
    }),
    'held-by-presentation-mode': stage({
      at: 18 * 60 + 5,
      move: { at: 18 * 60 + 40, hold: { reason: 'presentation' } },
      two: true,
    }),
    'waiting-for-a-still-hand': stage({
      at: 18 * 60 + 5,
      move: { at: 18 * 60 + 40, still: false },
      two: true,
    }),

    'follow-the-sun-no-place-set': { render: () => <SunSchedule /> },
    'reduced-motion-flip': stage({ at: 18 * 60 + 29, move: { at: 18 * 60 + 30 }, two: true, reduced: true }),
    // UO1g: the real app (a long scrolled thread, Pro on, the pointer over it), in the world the gallery is in.
    'real-app': {
      render: () => <LightStage at={12 * 60 + 45} thread />,
      play: [{ do: 'hover', target: '.lcs__tile' }],
    },
    'lowest-fidelity': stage({ at: 17 * 60 + 15, fid: 'performance' }),
    'lowest-fidelity-handover': stage({ at: 18 * 60 + 10, fid: 'performance', two: true }),
  },
});
