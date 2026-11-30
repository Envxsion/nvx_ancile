/**
 * ------------------------------------------------------------------
 *  Title    |  Schedule picker
 *  Ref      |  packages/contracts/src/schedule.ts · ROADMAP SD1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The one way to say when something runs: your own
 *           |  automations, the built-in ones (stale checks, backups)
 *           |  and node schedules all use it. Pick how often, or type
 *           |  it in plain words ("weekdays at 9"), and see the next
 *           |  runs and the time zone before you save.
 *  How      |  A segmented choice (minutes, hours, daily, weekly,
 *           |  custom) with the fields each needs, a words box that
 *           |  fills the same fields (rules, not a model; a phrase it
 *           |  cannot read says what to write instead), then one line
 *           |  with the next run and the zone, and the next five behind
 *           |  "Next 5 runs". When the schedule is read in a zone other
 *           |  than this computer's, both are named and each run shows
 *           |  your own time too. `modes` narrows the choice (node
 *           |  schedules have no every-5-minutes); Custom is always
 *           |  there, because the words box can need it.
 *  Note     |  QU1: the words box and the zone line are new always-visible
 *           |  words. The box is the feature (typing beats clicking), and
 *           |  the zone line is there because a schedule read in the
 *           |  wrong zone runs at the wrong hour without any error.
 *           |  TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import { Button, Input, Segmented } from '@nvx/aperture';
import { describeCron, localZone, nextRuns, parsePhrase } from '@nvx/contracts';
import { useId, useMemo, useState } from 'react';
import {
  cronFromDraft,
  cronProblem,
  draftFromCron,
  MIN_MINUTES,
  type ScheduleDraft,
  type ScheduleMode,
  WEEKDAYS,
} from './draft';
import { clockOf, timeOnly, whenWords, zoneNote } from './format';

const ALL_MODES: { value: ScheduleMode; label: string }[] = [
  { value: 'minutes', label: 'Minutes' },
  { value: 'hours', label: 'Hours' },
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'custom', label: 'Custom' },
];

/** What stops the schedule being saved, or null. */
export function scheduleBlocker(d: ScheduleDraft, zone?: string, now?: Date): string | null {
  if (d.mode === 'custom') return cronProblem(d.cron, zone, now);
  if (d.mode === 'weekly' && d.days.length === 0) return 'Pick at least one day.';
  if (d.mode === 'minutes' && (d.every < MIN_MINUTES || d.every > 59))
    return `Pick ${MIN_MINUTES} to 59 minutes.`;
  if (d.mode === 'hours' && (d.every < 1 || d.every > 23)) return 'Pick 1 to 23 hours.';
  if ((d.mode === 'daily' || d.mode === 'weekly') && !/^\d{1,2}:\d{2}$/.test(d.time)) return 'Pick a time.';
  return null;
}

export function SchedulePicker({
  value,
  onChange,
  zone,
  modes,
  legend = 'When it runs',
  now,
  locale,
  here,
}: {
  value: ScheduleDraft;
  onChange: (next: ScheduleDraft) => void;
  /** The zone the schedule is read in: the server's for automations, the rule's for a node schedule. */
  zone?: string;
  /** The ways to pick, in order. Custom is always kept. */
  modes?: ScheduleMode[];
  legend?: string;
  /** The moment the next runs are counted from (tests and the gallery fix it). */
  now?: Date;
  locale?: string;
  /** The zone this computer is in (tests and the gallery fix it). */
  here?: string;
}) {
  const at = useMemo(() => now ?? new Date(), [now]);
  const readIn = zone ?? localZone();
  const [phrase, setPhrase] = useState('');
  const [showRuns, setShowRuns] = useState(false);
  const phraseId = useId();
  const options = ALL_MODES.filter((m) => m.value === 'custom' || !modes || modes.includes(m.value));
  const set = (patch: Partial<ScheduleDraft>) => {
    setPhrase('');
    onChange({ ...value, ...patch });
  };
  const switchMode = (mode: ScheduleMode) => {
    setPhrase('');
    // Carry the schedule over so Custom opens on what was picked.
    const next = { ...value, mode };
    if (mode === 'custom') next.cron = cronFromDraft(value);
    if (mode === 'minutes' && (value.every < MIN_MINUTES || value.every > 59)) next.every = 15;
    if (mode === 'hours' && value.every > 23) next.every = 1;
    onChange(next);
  };
  const toggleDay = (d: number) =>
    set({ days: value.days.includes(d) ? value.days.filter((x) => x !== d) : [...value.days, d] });

  const read = phrase.trim() ? parsePhrase(phrase) : null;
  const onPhrase = (text: string) => {
    setPhrase(text);
    const r = text.trim() ? parsePhrase(text) : null;
    if (!r?.ok) return;
    const draft = draftFromCron(r.cron);
    // A way the picker was narrowed from shows as Custom, with the schedule word for word.
    onChange(
      draft.mode !== 'custom' && modes && !modes.includes(draft.mode)
        ? { ...draft, mode: 'custom', cron: r.cron }
        : draft,
    );
  };

  const blocker = scheduleBlocker(value, readIn, at);
  const customError = value.mode === 'custom' ? blocker : null;
  const cron = blocker ? null : cronFromDraft(value);
  const runs = useMemo(() => (cron ? nextRuns(cron, readIn, at, 5) : []), [cron, readIn, at]);
  const note = zoneNote(readIn, at, here);
  const clock = clockOf(locale);

  return (
    <fieldset className="field sched">
      <legend>{legend}</legend>
      <div className="sched__modes">
        <Segmented size="sm" label="How often" value={value.mode} onChange={switchMode} options={options} />
      </div>
      {value.mode === 'minutes' || value.mode === 'hours' ? (
        <label className="sched__line">
          <span>Every</span>
          <Input
            size="sm"
            className="sched__num"
            type="number"
            min={value.mode === 'minutes' ? MIN_MINUTES : 1}
            max={value.mode === 'minutes' ? 59 : 23}
            value={value.every}
            aria-label={value.mode === 'minutes' ? 'Minutes between runs' : 'Hours between runs'}
            onChange={(e) => set({ every: Number(e.target.value) })}
          />
          <span>{value.mode === 'minutes' ? 'minutes' : value.every === 1 ? 'hour' : 'hours'}</span>
        </label>
      ) : null}
      {value.mode === 'weekly' ? (
        <div className="sched__days" role="group" aria-label="Days">
          {WEEKDAYS.map((d) => (
            <button
              key={d.value}
              type="button"
              className="chip sched__day"
              aria-pressed={value.days.includes(d.value)}
              aria-label={d.name}
              onClick={() => toggleDay(d.value)}
            >
              {d.short}
            </button>
          ))}
        </div>
      ) : null}
      {value.mode === 'daily' || value.mode === 'weekly' ? (
        <label className="sched__line">
          <span>At</span>
          <Input
            size="sm"
            className="sched__time"
            type="time"
            value={value.time}
            aria-label="Time of day"
            onChange={(e) => set({ time: e.target.value || value.time })}
          />
        </label>
      ) : null}
      {value.mode === 'custom' ? (
        <>
          <Input
            mono
            value={value.cron}
            aria-label="Cron schedule"
            aria-invalid={customError ? true : undefined}
            placeholder="0 9 * * 1-5"
            spellCheck={false}
            onChange={(e) => set({ cron: e.target.value })}
          />
          <span className={customError ? 'field__error' : 'field__hint'}>
            {customError ?? 'Minute, hour, day of month, month and weekday.'}
          </span>
        </>
      ) : null}

      <label className="sched__words" htmlFor={phraseId}>
        <span className="sched__words-label">Or say it in words</span>
        <Input
          id={phraseId}
          size="sm"
          value={phrase}
          placeholder="weekdays at 9"
          spellCheck={false}
          autoComplete="off"
          aria-invalid={read && !read.ok ? true : undefined}
          aria-describedby={`${phraseId}-says`}
          onChange={(e) => onPhrase(e.target.value)}
        />
      </label>
      <span
        id={`${phraseId}-says`}
        className={read && !read.ok ? 'field__error' : 'field__hint'}
        aria-live="polite"
      >
        {read ? (read.ok ? `Reads as: ${describeCron(read.cron, { clock })}.` : read.hint) : null}
      </span>

      {runs.length ? (
        <div className="sched__next">
          <span>
            Next: <strong>{whenWords(runs[0] as Date, readIn, locale)}</strong>
          </span>
          <Button
            type="button"
            variant="link"
            className="sched__more"
            aria-expanded={showRuns}
            aria-controls={`${phraseId}-runs`}
            onClick={() => setShowRuns((v) => !v)}
          >
            Next 5 runs
          </Button>
          {showRuns ? (
            <ol id={`${phraseId}-runs`} className="sched__runs">
              {runs.map((d) => (
                <li key={d.toISOString()}>
                  {whenWords(d, readIn, locale)}
                  {note.differs ? (
                    <span className="mute"> · {timeOnly(d, note.here, locale)} for you</span>
                  ) : null}
                </li>
              ))}
            </ol>
          ) : null}
        </div>
      ) : null}
      <span className="field__hint">
        {note.line}
        {note.other ? ` ${note.other}` : ''}
      </span>
    </fieldset>
  );
}
