/**
 * ------------------------------------------------------------------
 *  Title    |  Day and night: the schedule, the themes, the place
 *  Ref      |  ST1 §13 (ST1e) · ST1e A1, A2, A7
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The controls for the three Look rows that need more
 *           |  than a choice or a switch. Schedule: set times (Day from
 *           |  7:00 am to 6:30 pm, in the person's own clock format),
 *           |  follow the sun, or follow the system, and "Preview a
 *           |  day". Themes: the Day theme and the Night theme.
 *           |  Location: a city or a latitude and longitude for the
 *           |  sun, kept on this computer.
 *  How      |  Each control gets its row's value and a way to change
 *           |  it, so a change is recorded in the timeline, with Undo,
 *           |  like any other (RowControl.tsx). The cities are a lazy
 *           |  chunk (light/places.ts); nothing here asks the browser
 *           |  where it is or looks anything up.
 *  Note     |  The schedule is dimmed while World is not "Day and
 *           |  night", and says so, so the row never looks broken.
 * ------------------------------------------------------------------
 */

import { Button, buttonClass, Input, Segmented, Select } from '@nvx/aperture';
import { LOOK_PAIRS, LOOKS, lookLabel } from '@nvx/contracts/looks';
import type { AppearancePrefs } from '@nvx/contracts/prefs';
import { Link } from '@tanstack/react-router';
import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react';
import { clockWords } from '../../light/plan';
import { previewDay, sunFor } from '../../light/world';
import { usePref } from '../../state/prefs';
import { LOOK_SWATCHES } from './lookSwatches';

type Schedule = AppearancePrefs['schedule'];
type Place = NonNullable<AppearancePrefs['place']>;

const MIN_DAY = 240;

/** A time of day in quarter hours, in the person's own clock format. */
function useTimeOptions() {
  return useMemo(() => {
    const out: { value: number; label: string }[] = [];
    for (let m = 0; m < 1440; m += 15) out.push({ value: m, label: clockWords(m) });
    return out;
  }, []);
}

const asSchedule = (v: unknown): Schedule => {
  const o = (v ?? {}) as Partial<Schedule>;
  return { by: o.by ?? 'system', from: o.from ?? 420, to: o.to ?? 1110 };
};

/** Sunrise and sunset today for this choice, worked out here with no lookup; null until they are. */
function useSun(a: Pick<AppearancePrefs, 'place' | 'schedule'>, wanted: boolean) {
  const [sun, setSun] = useState<Awaited<ReturnType<typeof sunFor>> | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    void sunFor(a).then((d) => {
      if (live) setSun(d);
    });
    return () => {
      live = false;
    };
  }, [wanted, a]);
  return sun;
}

/** "Preview a day": 24 hours in about 20 seconds, so the person sees what they chose. */
function PreviewButton({ disabled }: { disabled: boolean }) {
  const [state, setState] = useState<'idle' | 'starting' | 'playing' | 'unavailable'>('idle');
  const handle = useRef<{ stop(): void } | null>(null);
  const endedAt = useRef(0);
  useEffect(() => () => handle.current?.stop(), []);
  const start = async () => {
    // Any press ends a preview, this button's included: do not begin another from the same press.
    if (Date.now() - endedAt.current < 400) return;
    setState('starting');
    const p = await previewDay();
    if (!p) {
      setState('unavailable');
      return;
    }
    handle.current = p;
    setState('playing');
    void p.done.then(() => {
      endedAt.current = Date.now();
      handle.current = null;
      setState('idle');
    });
  };
  return (
    <div className="st-world__preview">
      <Button
        type="button"
        size="sm"
        onClick={() => void start()}
        disabled={disabled || state === 'starting' || state === 'playing'}
      >
        {state === 'playing' ? 'Playing a day' : 'Preview a day'}
      </Button>
      <span className="st-world__note" aria-live="polite">
        {state === 'playing'
          ? 'Press any key or click to stop.'
          : state === 'unavailable'
            ? 'The light is not running in this window (forced colours, or safe mode).'
            : ''}
      </span>
    </div>
  );
}

export function ScheduleControl({ value, onChange }: { value: unknown; onChange: (v: unknown) => void }) {
  const a = usePref('appearance');
  const sched = asSchedule(value);
  const times = useTimeOptions();
  const on = a.world === 'schedule';
  const sun = useSun(a, sched.by === 'sun');

  const set = (patch: Partial<Schedule>) => onChange({ ...sched, ...patch });
  // Day is never shorter than four hours: moving one end past the other drags it along.
  const setFrom = (from: number) => {
    const to = (((sched.to - from) % 1440) + 1440) % 1440 < MIN_DAY ? (from + MIN_DAY) % 1440 : sched.to;
    set({ from, to });
  };
  const setTo = (to: number) => {
    const from =
      (((to - sched.from) % 1440) + 1440) % 1440 < MIN_DAY ? (to - MIN_DAY + 1440) % 1440 : sched.from;
    set({ from, to });
  };

  return (
    <div className="st-world" data-off={on ? undefined : ''}>
      <Segmented
        label="What Day and night follow"
        value={sched.by}
        onChange={(by) => set({ by })}
        options={[
          { value: 'times', label: 'Set times' },
          { value: 'sun', label: 'Sun' },
          { value: 'system', label: 'System' },
        ]}
      />
      {sched.by === 'times' ? (
        <div className="st-world__row st-world__detail">
          <label className="st-world__field">
            <span>Day from</span>
            <Select
              size="sm"
              className="st-select"
              value={sched.from}
              onChange={(e) => setFrom(Number(e.target.value))}
            >
              {times.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </Select>
          </label>
          <label className="st-world__field">
            <span>to</span>
            <Select
              size="sm"
              className="st-select"
              value={sched.to}
              onChange={(e) => setTo(Number(e.target.value))}
            >
              {times.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </Select>
          </label>
        </div>
      ) : null}
      {sched.by === 'sun' ? (
        <p className="st-world__note st-world__detail">
          {sun
            ? sun.polar
              ? `The sun does not rise or set at ${sun.place.name} today, so the times of your last schedule stand. `
              : `Sunrise ${clockWords(sun.from)}, sunset ${clockWords(sun.to)}, worked out for ${sun.place.name}${sun.place.from === 'set' ? '' : ' from your time zone'}. `
            : 'Working out the sun. '}
          <Link
            to="/settings/$group"
            params={{ group: 'look' }}
            hash="location"
            className={buttonClass({ variant: 'link' })}
          >
            Set my location
          </Link>
        </p>
      ) : null}
      {sched.by === 'system' ? (
        <p className="st-world__note st-world__detail">
          Day when your system is light, Night when it is dark. The light still follows the clock.
        </p>
      ) : null}
      {on ? null : <p className="st-world__note">Used when World is Day and night.</p>}
      <PreviewButton disabled={false} />
    </div>
  );
}

/** A theme's swatch: its ground, a tile on it, the ink, and the colour of its light. Drawn from the contract, so it needs no chunk. */
function Swatch({ id }: { id: string }) {
  const [ground = '', surface = '', ink = '', light = ''] = LOOK_SWATCHES[id] ?? [];
  const vars = { '--sw-ground': ground, '--sw-surface': surface, '--sw-ink': ink, '--sw-light': light };
  return <span className="st-theme__sw" style={vars as CSSProperties} aria-hidden="true" />;
}

/** One world's themes, as a group of radio buttons with a swatch each. Arrow keys move through them. */
function ThemeGroup({
  world,
  label,
  current,
  onPick,
}: {
  world: 'day' | 'night';
  label: string;
  current: string | undefined;
  onPick: (id: string) => void;
}) {
  return (
    <fieldset className="st-themes__group">
      <legend className="st-themes__legend">{label}</legend>
      <div className="st-themes__list">
        {LOOKS.filter((l) => l.world === world).map((l) => (
          <label key={l.id} className="st-theme" data-checked={current === l.id ? '' : undefined}>
            <input
              type="radio"
              className="st-theme__input"
              name={`theme-${world}`}
              value={l.id}
              checked={current === l.id}
              onChange={() => onPick(l.id)}
            />
            <Swatch id={l.id} />
            <span className="st-theme__name">{l.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function ThemesControl({ value, onChange }: { value: unknown; onChange: (v: unknown) => void }) {
  const v = (value ?? {}) as { day?: string; night?: string };
  const day = v.day ?? 'lime';
  const night = v.night ?? 'basalt';
  return (
    <div className="st-world st-themes">
      <ThemeGroup world="day" label="Day theme" current={day} onPick={(id) => onChange({ day: id, night })} />
      <ThemeGroup
        world="night"
        label="Night theme"
        current={night}
        onPick={(id) => onChange({ day, night: id })}
      />
      <div className="st-themes__pairs" role="group" aria-label="Suggested pairs">
        {LOOK_PAIRS.map((p) => (
          <Button
            key={`${p.day}/${p.night}`}
            type="button"
            size="sm"
            aria-pressed={day === p.day && night === p.night}
            onClick={() => onChange({ day: p.day, night: p.night })}
          >
            {lookLabel(p.day)} with {lookLabel(p.night)}
          </Button>
        ))}
      </div>
    </div>
  );
}

/** A city for the sun, or a latitude and longitude, kept on this computer. */
export function LocationControl({ value, onChange }: { value: unknown; onChange: (v: unknown) => void }) {
  const place = (value ?? null) as Place | null;
  const [cities, setCities] = useState<{ zone: string; label: string; lat: number; lon: number }[] | null>(
    null,
  );
  const [zoneLabel, setZoneLabel] = useState('');
  const [lat, setLat] = useState(place ? String(place.lat) : '');
  const [lon, setLon] = useState(place ? String(place.lon) : '');
  useEffect(() => {
    let live = true;
    void import('../../light/places').then((p) => {
      if (!live) return;
      setCities(p.cityList().map((c) => ({ zone: c.zone, label: p.cityLabel(c), lat: c.lat, lon: c.lon })));
      setZoneLabel(p.placeFor(null).name);
    });
    return () => {
      live = false;
    };
  }, []);
  const latN = Number(lat);
  const lonN = Number(lon);
  const valid = lat.trim() !== '' && lon.trim() !== '' && Math.abs(latN) <= 90 && Math.abs(lonN) <= 180;
  const chosen = place ? (cities?.find((c) => c.lat === place.lat && c.lon === place.lon)?.zone ?? '') : '';

  return (
    <div className="st-world">
      <p className="st-world__note">
        {place
          ? `Using ${place.name ?? `${place.lat}, ${place.lon}`}.`
          : `Using your time zone’s city${zoneLabel ? `: ${zoneLabel}` : ''}.`}
      </p>
      <label className="st-world__field">
        <span>City</span>
        <Select
          size="sm"
          className="st-select"
          value={chosen}
          disabled={!cities}
          onChange={(e) => {
            const c = cities?.find((x) => x.zone === e.target.value);
            if (!c) return onChange(null);
            setLat(String(c.lat));
            setLon(String(c.lon));
            onChange({ lat: c.lat, lon: c.lon, name: c.label });
          }}
        >
          <option value="">{place && !chosen ? 'Numbers below' : 'Your time zone’s city'}</option>
          {cities?.map((c) => (
            <option key={c.zone} value={c.zone}>
              {c.label}
            </option>
          ))}
        </Select>
      </label>
      <div className="st-world__row">
        <label className="st-world__field">
          <span>Latitude</span>
          <Input
            size="sm"
            mono
            inputMode="decimal"
            value={lat}
            onChange={(e) => setLat(e.target.value)}
            aria-invalid={lat !== '' && !(Math.abs(latN) <= 90)}
          />
        </label>
        <label className="st-world__field">
          <span>Longitude</span>
          <Input
            size="sm"
            mono
            inputMode="decimal"
            value={lon}
            onChange={(e) => setLon(e.target.value)}
            aria-invalid={lon !== '' && !(Math.abs(lonN) <= 180)}
          />
        </label>
        <Button type="button" size="sm" disabled={!valid} onClick={() => onChange({ lat: latN, lon: lonN })}>
          Use these numbers
        </Button>
        {place ? (
          <Button
            type="button"
            variant="link"
            onClick={() => {
              setLat('');
              setLon('');
              onChange(null);
            }}
          >
            Use my time zone instead
          </Button>
        ) : null}
      </div>
    </div>
  );
}
