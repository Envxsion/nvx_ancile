/**
 * ------------------------------------------------------------------
 *  Title    |  Automation dialog
 *  Ref      |  packages/contracts/src/ops.ts (Create/UpdateAutomationRequest)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Make an automation of your own, or change one: what it
 *           |  does, when it runs, and for a built-in job its settings.
 *  How      |  One form for both. The schedule picker covers every N
 *           |  minutes or hours, daily, and weekly on chosen days, with
 *           |  Custom for any other cron; Core checks it again. A
 *           |  built-in job keeps its name and what it does; only its
 *           |  schedule (when it has one) and its own options change
 *           |  here, each option as a field of its type. The memory
 *           |  backup (its remote, its key, Test push and its switch)
 *           |  is Knowledge and memory › Memory backup, not here.
 * ------------------------------------------------------------------
 */

import { Button, Dialog, Input, Segmented, Select, Switch, TextArea } from '@nvx/aperture';
import type {
  AutomationOption,
  AutomationOutput,
  AutomationView,
  ModelInfo,
  UserAutomationKind,
} from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useId, useState } from 'react';
import { useFlows } from '../flows/api';
import { useLayer } from '../keys/dispatch';
import { ApiCallError, api } from '../lib/api';
import { useNotebooks } from '../lib/data';
import { toModelView } from '../lib/mappers';
import { queryClient } from '../lib/query';
import { billingTitle, billingWords, displayName, planTwinOf, sameModelBothWays } from '../models/billing';
import { LATEST_TAG, nowNote, offerable, retiredNote } from '../models/lines';
import { cronFromDraft, DEFAULT_DRAFT, draftFromCron, type ScheduleDraft } from '../schedule/draft';
import { fetchComingUp } from '../schedule/fetch';
import { COMING_UP_KEY } from '../schedule/keys';
import { SchedulePicker, scheduleBlocker } from '../schedule/SchedulePicker';
import { notify } from '../state/notify';
import {
  type ActionDraft,
  ActionFields,
  DEFAULT_EVENT,
  type EventDraft,
  EventFields,
  eventConfig,
  TestRun,
} from './AutomationEventFields';
import { AUTOMATIONS_KEY } from './builtins';
import { reportFailure } from './common';
import { OutputSetting, outputBlocker } from './OutputSetting';

/** SC3b: what the harm check said when it would not save (safety.harm_intent) or asks you (safety.harm_intent_ask). */
interface HarmState {
  code: 'safety.harm_intent' | 'safety.harm_intent_ask';
  title: string;
  hint: string;
  purposeGiven: boolean;
}

export function harmOf(err: unknown): HarmState | null {
  if (!(err instanceof ApiCallError)) return null;
  const e = err.body.error;
  if (e.code !== 'safety.harm_intent' && e.code !== 'safety.harm_intent_ask') return null;
  return {
    code: e.code,
    title: e.title,
    hint: e.hint,
    purposeGiven: (e.context as { purpose_given?: boolean } | undefined)?.purpose_given === true,
  };
}

export { AUTOMATIONS_KEY };

const KINDS: { value: UserAutomationKind; label: string; lede: string }[] = [
  {
    value: 'ask_model',
    label: 'Ask a model',
    lede: 'Sends your message on a schedule and keeps the answer where you choose.',
  },
  {
    value: 'run_flow',
    label: 'Run a flow',
    lede: 'Sends your message through a flow on a schedule and keeps the answer where you choose.',
  },
  {
    value: 'recheck_sources',
    label: 'Re-check links',
    lede: "Looks at a notebook's web sources again and marks the pages that changed.",
  },
  { value: 'notify', label: 'Remind me', lede: 'Puts a reminder in your notifications.' },
  { value: 'webhook', label: 'Send a webhook', lede: 'Sends a small message to a web address you choose.' },
  { value: 'append_note', label: 'Add to a note', lede: 'Adds a line to a note in a notebook.' },
  { value: 'export', label: 'Export a notebook', lede: 'Exports a notebook to your exports folder.' },
];

const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v : fallback);

/* ---- Built-in options ------------------------------------------------------ */

/** Why the settings can't be saved as they are (Core checks the same), or null. */
export function optionBlocker(options: AutomationOption[], values: Record<string, unknown>): string | null {
  for (const o of options) {
    const v = values[o.key];
    if (o.type !== 'integer') continue;
    if (typeof v !== 'number' || !Number.isInteger(v)) return `${o.label}: a whole number.`;
    if ((o.min !== null && v < o.min) || (o.max !== null && v > o.max))
      return `${o.label}: ${o.min ?? '…'} to ${o.max ?? '…'}.`;
  }
  const warn = values.warn_at_percent;
  const compact = values.compact_at_percent;
  if (typeof warn === 'number' && typeof compact === 'number' && warn >= compact)
    return 'The warning has to come before compacting.';
  return null;
}

type OptionValue = number | boolean | string;

export function OptionField({
  option,
  value,
  onChange,
}: {
  option: AutomationOption;
  value: OptionValue;
  onChange: (v: OptionValue) => void;
}) {
  const id = useId();
  // The hint describes the field; it is not part of its name.
  const hint = option.hint ? (
    <span id={`${id}-hint`} className="field__hint">
      {option.hint}
    </span>
  ) : null;
  const describedBy = option.hint ? `${id}-hint` : undefined;
  if (option.type === 'boolean')
    return (
      <div className="auto-opt auto-opt--switch">
        <div className="auto-opt__text">
          <span>{option.label}</span>
          {hint}
        </div>
        <Switch
          checked={value === true}
          onChange={onChange}
          label={option.label}
          {...(describedBy && { describedBy })}
        />
      </div>
    );
  return (
    <div className="auto-opt">
      <label htmlFor={id}>{option.label}</label>
      {option.type === 'choice' ? (
        <Select
          id={id}
          size="sm"
          value={String(value)}
          aria-describedby={describedBy}
          onChange={(e) => onChange(e.target.value)}
        >
          {(option.choices ?? []).map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </Select>
      ) : (
        <span className="sched__line">
          <Input
            id={id}
            size="sm"
            className="sched__num"
            type="number"
            min={option.min ?? undefined}
            max={option.max ?? undefined}
            value={typeof value === 'number' ? value : Number(option.default)}
            aria-describedby={describedBy}
            onChange={(e) => onChange(Number(e.target.value))}
          />
          {option.unit ? <span>{option.unit}</span> : null}
        </span>
      )}
      {hint}
    </div>
  );
}

/* ---- The dialog -------------------------------------------------------------- */

export function AutomationDialog({
  open,
  automation,
  onOpenChange,
}: {
  open: boolean;
  /** The one being changed; null makes a new one. */
  automation: AutomationView | null;
  onOpenChange: (open: boolean) => void;
}) {
  useLayer(open);
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay />
        <Dialog.Content className="auto-dialog" aria-describedby="auto-dialog-desc">
          {open ? (
            <AutomationForm
              key={automation?.id ?? 'new'}
              automation={automation}
              onDone={() => onOpenChange(false)}
            />
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function AutomationForm({ automation, onDone }: { automation: AutomationView | null; onDone: () => void }) {
  const isNew = automation === null;
  const builtin = automation?.origin === 'builtin';
  const c = automation?.config ?? {};
  const [kind, setKind] = useState<UserAutomationKind>(
    (automation?.kind as UserAutomationKind | undefined) ?? 'ask_model',
  );
  const [title, setTitle] = useState(builtin ? '' : (automation?.title ?? ''));
  const [schedule, setSchedule] = useState<ScheduleDraft>(
    automation?.cron ? draftFromCron(automation.cron) : DEFAULT_DRAFT,
  );
  const [prompt, setPrompt] = useState(str(c.prompt));
  const [notebook, setNotebook] = useState(str(c.notebook_id));
  const [model, setModel] = useState(str(c.model));
  const [flow, setFlow] = useState(str(c.flow_id));
  const [remindTitle, setRemindTitle] = useState(str(c.title));
  const [remindBody, setRemindBody] = useState(str(c.body));
  const [options, setOptions] = useState<Record<string, OptionValue>>(() =>
    Object.fromEntries(
      (automation?.options ?? []).map((o) => {
        const v = c[o.key];
        return [
          o.key,
          typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string' ? v : o.default,
        ];
      }),
    ),
  );
  const [output, setOutput] = useState<AutomationOutput>(
    (c.output as AutomationOutput | undefined) ?? { kind: 'new_thread' },
  );
  const [onlyIfChanged, setOnlyIfChanged] = useState(c.only_if_changed === true);
  // RF1c: wait for a provider's cheaper hours (Core says when; Run now never waits).
  const [offPeak, setOffPeak] = useState(c.off_peak === true);
  const trig = c.trigger as Partial<EventDraft> | undefined;
  const [when, setWhen] = useState<'schedule' | 'event'>(trig?.event ? 'event' : 'schedule');
  const [ev, setEv] = useState<EventDraft>({
    ...DEFAULT_EVENT,
    ...(trig?.event && {
      event: trig.event,
      notebook_id: trig.notebook_id ?? '',
      debounce_seconds: trig.debounce_seconds ?? 60,
      daily_cap: trig.daily_cap ?? 20,
    }),
  });
  const [act, setAct] = useState<ActionDraft>({
    url: str(c.url),
    body: str(c.body),
    noteTitle: str(c.note_title),
    noteText: str(c.text),
  });
  const [busy, setBusy] = useState(false);
  // SC3b: the harm check refused or is unsure (RT-20): its reason, your words, and then your decision.
  const [harm, setHarm] = useState<HarmState | null>(null);
  const [purpose, setPurpose] = useState('');
  const purposeId = useId();
  // The zone Core reads schedules in (its own, which may not be this computer's).
  const zone = useQuery({
    queryKey: COMING_UP_KEY,
    staleTime: 30_000,
    queryFn: fetchComingUp,
    select: (d) => d.zone,
  });
  // An event-driven built-in has no schedule to pick.
  const eventMode = !builtin && when === 'event';
  const scheduled = builtin ? automation.trigger === 'schedule' : !eventMode;

  const notebooks = useNotebooks();
  const flows = useFlows();
  const models = useQuery({
    queryKey: ['flows', 'models'],
    staleTime: 60_000,
    enabled: !builtin && kind === 'ask_model',
    queryFn: () => api.get<{ items: ModelInfo[] }>('/models').then((r) => r.items),
  });
  const chatModels = (models.data ?? []).filter(
    (m) => !m.capabilities.includes('embeddings') && !m.capabilities.includes('rerank'),
  );
  // Who pays for the chosen model (MD3): a plan or a key, and when a plan could do the same.
  const modelViews = chatModels.map(toModelView);
  const dupes = sameModelBothWays(modelViews);
  const chosenModel = modelViews.find((m) => m.id === model);
  const planTwin = planTwinOf(chosenModel, modelViews);
  const notebookList = notebooks.data ?? [];
  // A note's notebook decides what the run may use, so it is also what the answer is grounded in.
  const groundedIn = output.kind === 'notebook_note' ? output.notebook_id : notebook;
  const flowList = flows.data ?? [];
  // A required pick falls back to the first one there is.
  const recheckNotebook = notebook || notebookList[0]?.id || '';
  const flowId = flow || flowList[0]?.id || '';

  const blocker = (() => {
    const s = scheduled ? scheduleBlocker(schedule, zone.data) : null;
    if (s) return s;
    if (builtin) return optionBlocker(automation.options, options);
    if (!title.trim()) return 'Give it a name.';
    if ((kind === 'ask_model' || kind === 'run_flow') && !prompt.trim()) return 'Write the message to send.';
    if (kind === 'ask_model' || kind === 'run_flow') {
      const o = outputBlocker(output);
      if (o) return o;
    }
    if (kind === 'run_flow' && !flowId) return 'Make a flow first, in Flows.';
    if (kind === 'recheck_sources' && !recheckNotebook) return 'Make a notebook first.';
    if (kind === 'notify' && !remindTitle.trim()) return 'Write what the reminder says.';
    if (kind === 'webhook' && !/^https:\/\/\S+$/.test(act.url.trim())) return 'Type an https address.';
    if (kind === 'append_note' && (!act.noteTitle.trim() || !act.noteText.trim()))
      return 'Give the note a title and the line to add.';
    if ((kind === 'append_note' || kind === 'export') && !recheckNotebook) return 'Make a notebook first.';
    return null;
  })();

  const config = (): Record<string, unknown> => ({
    ...baseConfig(),
    ...(eventMode && { trigger: eventConfig(ev) }),
  });
  const baseConfig = (): Record<string, unknown> => {
    switch (kind) {
      case 'webhook':
        return { url: act.url.trim(), body: act.body };
      case 'append_note':
        return { notebook_id: recheckNotebook, note_title: act.noteTitle.trim(), text: act.noteText.trim() };
      case 'export':
        return { notebook_id: recheckNotebook };
      case 'ask_model':
        return {
          prompt: prompt.trim(),
          notebook_id: groundedIn || null,
          model: model || null,
          output,
          only_if_changed: onlyIfChanged,
          ...(offPeak && { off_peak: true }),
        };
      case 'run_flow':
        return {
          flow_id: flowId,
          prompt: prompt.trim(),
          notebook_id: groundedIn || null,
          output,
          only_if_changed: onlyIfChanged,
          ...(offPeak && { off_peak: true }),
        };
      case 'recheck_sources':
        return { notebook_id: recheckNotebook };
      case 'notify':
        return { title: remindTitle.trim(), body: remindBody.trim() };
    }
  };

  /** What goes with a save after the harm check spoke: your words, and "save it anyway" once it asks. */
  const safety = (confirmed: boolean) =>
    harm
      ? {
          safety: {
            ...(purpose.trim() && { purpose: purpose.trim() }),
            ...(confirmed && { confirmed: true }),
          },
        }
      : {};

  const submit = async (e: FormEvent | null, confirmed = false) => {
    e?.preventDefault();
    if (blocker || busy) return;
    setBusy(true);
    const cron = eventMode ? undefined : cronFromDraft(schedule);
    try {
      if (isNew) {
        await api.post<AutomationView>('/automations', {
          kind,
          title: title.trim(),
          ...(cron && { cron }),
          config: config(),
          ...safety(confirmed),
        });
        notify({ level: 'success', title: `${title.trim()} is set up` });
      } else if (builtin) {
        // Only what changed, so an untouched setting does not count as a change.
        const changed = Object.fromEntries(
          automation.options
            .filter((o) => options[o.key] !== (c[o.key] ?? o.default))
            .map((o) => [o.key, options[o.key]]),
        );
        const patch = {
          ...(scheduled && cron !== automation.cron && { cron }),
          ...(Object.keys(changed).length && { config: changed }),
        };
        if (Object.keys(patch).length)
          await api.patch<AutomationView>(`/automations/${automation.id}`, patch);
      } else {
        await api.patch<AutomationView>(`/automations/${automation.id}`, {
          title: title.trim(),
          ...(cron && { cron }),
          config: config(),
          ...safety(confirmed),
        });
      }
      await queryClient.invalidateQueries({ queryKey: AUTOMATIONS_KEY });
      onDone();
    } catch (err) {
      const h = harmOf(err);
      if (h) setHarm(h);
      else reportFailure(err, isNew ? 'Making the automation' : 'Saving it');
    } finally {
      setBusy(false);
    }
  };

  const lede = builtin ? automation.description : KINDS.find((k) => k.value === kind)?.lede;

  return (
    <>
      <Dialog.Title>
        {isNew ? 'New automation' : builtin ? automation.title : `Edit ${automation.title}`}
      </Dialog.Title>
      <p id="auto-dialog-desc" className="ap-dialog__lede">
        {lede}
      </p>
      <form className="auto-form" onSubmit={(e) => void submit(e)}>
        {isNew ? (
          <label className="field">
            <span>What it does</span>
            <Select value={kind} onChange={(e) => setKind(e.target.value as UserAutomationKind)}>
              {KINDS.map((k) => (
                <option key={k.value} value={k.value}>
                  {k.label}
                </option>
              ))}
            </Select>
          </label>
        ) : null}

        {!builtin ? (
          <label className="field">
            <span>Name</span>
            <Input
              value={title}
              maxLength={80}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={kind === 'notify' ? 'Weekly review' : 'Morning brief'}
              autoFocus
            />
          </label>
        ) : null}

        {!builtin && (kind === 'ask_model' || kind === 'run_flow') ? (
          <>
            {kind === 'run_flow' ? (
              <label className="field">
                <span>Flow</span>
                <Select value={flowId} onChange={(e) => setFlow(e.target.value)}>
                  {flowList.length === 0 ? <option value="">No flows yet</option> : null}
                  {flowList.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </Select>
              </label>
            ) : null}
            <label className="field">
              <span>Message</span>
              <TextArea
                rows={4}
                maxLength={8_000}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Summarise what changed in my sources this week."
              />
            </label>
            <div className="auto-form__pair">
              {output.kind === 'notebook_note' ? null : (
                <label className="field">
                  <span>Notebook</span>
                  <Select value={notebook} onChange={(e) => setNotebook(e.target.value)}>
                    <option value="">None</option>
                    {notebookList.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.title}
                      </option>
                    ))}
                  </Select>
                </label>
              )}
              {kind === 'ask_model' ? (
                <label className="field">
                  <span>Model</span>
                  <Select value={model} onChange={(e) => setModel(e.target.value)}>
                    <option value="">Default model</option>
                    {offerable(modelViews, [model]).map((m) => (
                      <option key={m.id} value={m.id}>
                        {displayName(m, dupes)}
                        {m.aliasOf ? ` (${LATEST_TAG}, ${nowNote(m, modelViews)})` : ''}
                        {m.lifecycle === 'retired' ? ` (${retiredNote(m, modelViews)})` : ''}
                      </option>
                    ))}
                  </Select>
                  {chosenModel?.billing ? (
                    <span className="field__hint">
                      {billingTitle(chosenModel.billing, chosenModel.price)}.
                      {planTwin?.billing
                        ? ` ${billingWords(planTwin.billing)} can run this as Claude Code instead, which uses its own tools.`
                        : ''}
                    </span>
                  ) : null}
                </label>
              ) : null}
            </div>
            <OutputSetting
              output={output}
              onOutput={setOutput}
              onlyIfChanged={onlyIfChanged}
              onOnlyIfChanged={setOnlyIfChanged}
              notebooks={notebookList}
            />
            <Switch checked={offPeak} onChange={setOffPeak} label="Wait for off-peak hours" />
            <p className="field__hint">
              Where a provider publishes cheaper hours, a scheduled run waits for them, for at most 12 hours.
              Run now never waits.
            </p>
            <p className="field__hint">
              Nobody is watching when it runs, so anything the answer wants to change waits for your yes.
            </p>
          </>
        ) : null}

        {!builtin && kind === 'webhook' ? (
          <ActionFields kind="webhook" value={act} onChange={setAct} />
        ) : null}
        {!builtin && kind === 'append_note' ? (
          <ActionFields kind="append_note" value={act} onChange={setAct} />
        ) : null}

        {!builtin && (kind === 'recheck_sources' || kind === 'append_note' || kind === 'export') ? (
          <label className="field">
            <span>Notebook</span>
            <Select value={recheckNotebook} onChange={(e) => setNotebook(e.target.value)}>
              {notebookList.length === 0 ? <option value="">No notebooks yet</option> : null}
              {notebookList.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.title}
                </option>
              ))}
            </Select>
          </label>
        ) : null}

        {!builtin && kind === 'notify' ? (
          <>
            <label className="field">
              <span>Reminder</span>
              <Input
                value={remindTitle}
                maxLength={120}
                onChange={(e) => setRemindTitle(e.target.value)}
                placeholder="Review this week's notes"
              />
            </label>
            <label className="field">
              <span>Details (optional)</span>
              <TextArea
                rows={2}
                maxLength={1_000}
                value={remindBody}
                onChange={(e) => setRemindBody(e.target.value)}
              />
            </label>
          </>
        ) : null}

        {!builtin ? (
          <Segmented
            label="Starts"
            value={when}
            onChange={setWhen}
            options={[
              { value: 'schedule', label: 'On a schedule' },
              { value: 'event', label: 'When something happens' },
            ]}
          />
        ) : null}
        {eventMode ? <EventFields value={ev} onChange={setEv} notebooks={notebookList} /> : null}
        {scheduled ? (
          <SchedulePicker value={schedule} onChange={setSchedule} {...(zone.data && { zone: zone.data })} />
        ) : null}

        {builtin && automation.options.length ? (
          <fieldset className="field auto-opts">
            <legend>Settings</legend>
            {automation.options.map((o) => (
              <OptionField
                key={o.key}
                option={o}
                value={options[o.key] ?? o.default}
                onChange={(v) => setOptions((prev) => ({ ...prev, [o.key]: v }))}
              />
            ))}
          </fieldset>
        ) : null}

        {harm ? (
          <section className="auto-form__harm" role="alert" aria-label="Why it was not saved">
            <p className="auto-form__harm-title">{harm.title}</p>
            <p className="auto-form__harm-hint">{harm.hint}</p>
            {harm.code === 'safety.harm_intent' || !harm.purposeGiven ? (
              <label className="field" htmlFor={purposeId}>
                <span>Say what it is for</span>
                <TextArea
                  id={purposeId}
                  rows={2}
                  maxLength={1_000}
                  value={purpose}
                  placeholder="In your own words: who it is for and why"
                  onChange={(e) => setPurpose(e.target.value)}
                />
              </label>
            ) : null}
            {harm.code === 'safety.harm_intent_ask' ? (
              <Button type="button" variant="quiet" disabled={busy} onClick={() => void submit(null, true)}>
                Save it anyway
              </Button>
            ) : null}
          </section>
        ) : null}

        {!builtin && !isNew ? <TestRun id={automation.id} {...(eventMode && { event: ev.event })} /> : null}

        <div className="ap-dialog__actions">
          {blocker ? <span className="auto-form__why mute">{blocker}</span> : null}
          <Dialog.Close asChild>
            <Button type="button">Cancel</Button>
          </Dialog.Close>
          <Button
            type="submit"
            variant="primary"
            disabled={!!blocker || busy || (harm?.code === 'safety.harm_intent' && purpose.trim().length < 3)}
          >
            {harm?.code === 'safety.harm_intent'
              ? busy
                ? 'Checking…'
                : 'Check again with my words'
              : isNew
                ? busy
                  ? 'Creating…'
                  : 'Create automation'
                : busy
                  ? 'Saving…'
                  : 'Save changes'}
          </Button>
        </div>
      </form>
    </>
  );
}
