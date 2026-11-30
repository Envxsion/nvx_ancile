/**
 * ------------------------------------------------------------------
 *  Title    |  Automation: events, actions and Test run
 *  Ref      |  DESIGN.md §13.6 (A3)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The parts of the automation form that A3 adds: what
 *           |  starts it (a schedule or an event), the fields of the
 *           |  webhook and note actions, and a Test run that lists
 *           |  what it would do.
 *  How      |  Controlled fields from @nvx/aperture. Test run asks Core
 *           |  (POST /automations/:id/test-run), which changes nothing.
 *  Note     |  Quiet by default: the event fields show only after
 *           |  "When something happens" is picked; Test run is a
 *           |  button, not a standing panel.
 * ------------------------------------------------------------------
 */
import { Button, Input, Select, TextArea } from '@nvx/aperture';
import type { AutomationEvent, AutomationTestRun } from '@nvx/contracts';
import { useState } from 'react';
import { api } from '../lib/api';
import { reportFailure } from './common';

export const EVENT_WORDS: Record<AutomationEvent, string> = {
  source_added: 'A source finished indexing',
  answer_finished: 'An answer finished',
  fact_check_failed: 'A fact-check did not hold',
  node_idle: 'A node went idle',
  note_changed: 'A note in the notebook changed',
};

export interface EventDraft {
  event: AutomationEvent;
  notebook_id: string;
  debounce_seconds: number;
  daily_cap: number;
}

export const DEFAULT_EVENT: EventDraft = {
  event: 'source_added',
  notebook_id: '',
  debounce_seconds: 60,
  daily_cap: 20,
};

export const eventConfig = (d: EventDraft) => ({
  event: d.event,
  notebook_id: d.notebook_id || null,
  debounce_seconds: d.debounce_seconds,
  daily_cap: d.daily_cap,
});

export function EventFields({
  value,
  onChange,
  notebooks,
}: {
  value: EventDraft;
  onChange: (d: EventDraft) => void;
  notebooks: { id: string; title: string }[];
}) {
  const set = (p: Partial<EventDraft>) => onChange({ ...value, ...p });
  return (
    <div className="auto-form__group">
      <label className="field">
        <span>When</span>
        <Select value={value.event} onChange={(e) => set({ event: e.target.value as AutomationEvent })}>
          {(Object.keys(EVENT_WORDS) as AutomationEvent[]).map((k) => (
            <option key={k} value={k}>
              {EVENT_WORDS[k]}
            </option>
          ))}
        </Select>
      </label>
      <label className="field">
        <span>In</span>
        <Select value={value.notebook_id} onChange={(e) => set({ notebook_id: e.target.value })}>
          <option value="">Any notebook</option>
          {notebooks.map((n) => (
            <option key={n.id} value={n.id}>
              {n.title}
            </option>
          ))}
        </Select>
      </label>
      <label className="field">
        <span>Wait for a quiet moment (seconds)</span>
        <Input
          type="number"
          min={5}
          max={3600}
          value={value.debounce_seconds}
          onChange={(e) => set({ debounce_seconds: Number(e.target.value) })}
        />
      </label>
      <label className="field">
        <span>Most runs a day</span>
        <Input
          type="number"
          min={1}
          max={500}
          value={value.daily_cap}
          onChange={(e) => set({ daily_cap: Number(e.target.value) })}
        />
      </label>
    </div>
  );
}

export interface ActionDraft {
  url: string;
  body: string;
  noteTitle: string;
  noteText: string;
}

export function ActionFields({
  kind,
  value,
  onChange,
}: {
  kind: 'webhook' | 'append_note';
  value: ActionDraft;
  onChange: (d: ActionDraft) => void;
}) {
  const set = (p: Partial<ActionDraft>) => onChange({ ...value, ...p });
  return kind === 'webhook' ? (
    <>
      <label className="field">
        <span>Address (https)</span>
        <Input
          value={value.url}
          maxLength={2000}
          onChange={(e) => set({ url: e.target.value })}
          placeholder="https://example.com/hook"
        />
      </label>
      <label className="field">
        <span>Message</span>
        <TextArea
          rows={3}
          maxLength={4000}
          value={value.body}
          onChange={(e) => set({ body: e.target.value })}
          placeholder="Use {{event}} and {{notebook}}. Never put a secret here."
        />
      </label>
    </>
  ) : (
    <>
      <label className="field">
        <span>Note title</span>
        <Input maxLength={120} value={value.noteTitle} onChange={(e) => set({ noteTitle: e.target.value })} />
      </label>
      <label className="field">
        <span>Line to add</span>
        <TextArea
          rows={3}
          maxLength={4000}
          value={value.noteText}
          onChange={(e) => set({ noteText: e.target.value })}
        />
      </label>
    </>
  );
}

/** Test run: what it would do, with a made-up event. Nothing is changed. */
export function TestRun({ id, event }: { id: string; event?: AutomationEvent }) {
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<AutomationTestRun | null>(null);
  const go = async () => {
    setBusy(true);
    try {
      setOut(await api.post<AutomationTestRun>(`/automations/${id}/test-run`, event ? { event } : {}));
    } catch (err) {
      reportFailure(err, 'Test run');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="auto-form__group" aria-live="polite">
      <Button type="button" busy={busy} onClick={() => void go()}>
        Test run
      </Button>
      {out ? <TestRunSteps out={out} /> : null}
    </section>
  );
}

/** What a Test run found, one plain line each. */
export function TestRunSteps({ out }: { out: AutomationTestRun }) {
  return (
    <ul className="auto-form__steps">
      {out.steps.map((s) => (
        <li key={s.text} className={s.ok ? undefined : 'mute'}>
          {s.ok ? '' : 'Would stop: '}
          {s.text}
        </li>
      ))}
      <li className="mute">Nothing was changed.</li>
    </ul>
  );
}
