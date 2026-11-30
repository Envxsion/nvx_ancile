/**
 * ------------------------------------------------------------------
 *  Title    |  Test run
 *  Ref      |  DESIGN.md §13.6 (A3)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Show what an automation would do, without doing it.
 *  How      |  Reads names only (does the notebook, flow and model
 *           |  exist, is the plan allowed, would it wait for off-peak
 *           |  hours) and writes the steps in plain lines. It never
 *           |  starts a turn, writes a note or file, calls the network
 *           |  or sends a notification, so it is safe to press at any
 *           |  time. An event trigger is tried with a pinned sample
 *           |  event (events.ts SAMPLE_EVENTS), not a real one.
 *  Note     |  A note, webhook or export step asks `preview`, the
 *           |  same decision the real run will get on the same
 *           |  arguments (permissions/decide), but read only: no grant
 *           |  is used, no decision is logged, no ask is raised. So it
 *           |  never promises what the gate refuses, and says why.
 * ------------------------------------------------------------------
 */

import type { AutomationEvent, AutomationTestRun } from '@nvx/contracts';
import { type ActionDeps, askOf, plan } from './actionJobs';
import { cronWords } from './cron';
import { SAMPLE_EVENTS } from './events';

export interface TestRunDeps {
  notebookTitle?: (id: string) => Promise<string | null>;
  flowExists?: (id: string) => Promise<boolean>;
  interactiveOnly?: (modelId: string) => string | null;
  /** What the gate would answer on the real arguments (read only). */
  preview?: ActionDeps['preview'];
}

interface Subject {
  id?: string;
  kind: string;
  title: string;
  cron: string | null;
  enabled: boolean;
  config: Record<string, unknown>;
}

export async function testRun(
  a: Subject,
  deps: TestRunDeps,
  pin?: AutomationEvent,
): Promise<AutomationTestRun> {
  const steps: AutomationTestRun['steps'] = [];
  const add = (ok: boolean, text: string) => steps.push({ ok, text });
  const c = a.config;
  const trig = c.trigger as
    | { event?: AutomationEvent; notebook_id?: string | null; debounce_seconds?: number; daily_cap?: number }
    | undefined;

  let sample: AutomationTestRun['sample'] = null;
  if (a.cron) add(true, `Starts ${cronWords(a.cron)}.`);
  else if (trig?.event) {
    sample = SAMPLE_EVENTS[pin ?? trig.event];
    add(
      sample.event === trig.event,
      sample.event === trig.event
        ? `Starts when this happens: ${sample.what} Tried here with a made-up event.`
        : `It listens for another event than the one pinned here (${trig.event}).`,
    );
    add(
      true,
      `A burst of events becomes one run, ${trig.debounce_seconds ?? 60} seconds after the last. At most ${trig.daily_cap ?? 20} runs a day.`,
    );
  } else add(false, 'It has no schedule and no event, so it never starts.');
  if (!a.enabled) add(false, 'It is switched off, so it will not start by itself.');

  const nbId = typeof c.notebook_id === 'string' ? c.notebook_id : null;
  const out = c.output as { kind?: string; notebook_id?: string } | undefined;
  for (const id of new Set([nbId, out?.kind === 'notebook_note' ? (out.notebook_id ?? null) : null])) {
    if (!id || !deps.notebookTitle) continue;
    const t = await deps.notebookTitle(id);
    add(t !== null, t === null ? 'A notebook it uses no longer exists.' : `Uses the notebook ${t}.`);
  }

  if (a.kind === 'ask_model' || a.kind === 'run_flow') {
    if (a.kind === 'run_flow' && deps.flowExists) {
      const ok = await deps.flowExists(String(c.flow_id));
      add(ok, ok ? 'The flow it runs exists.' : 'The flow it runs no longer exists.');
    }
    const model = typeof c.model === 'string' ? c.model : null;
    const refusal = model ? (deps.interactiveOnly?.(model) ?? null) : null;
    add(
      refusal === null,
      refusal ?? `Would ask ${model ?? 'the default model'}, which can cost money. Test run does not.`,
    );
    const where =
      out?.kind === 'one_thread'
        ? 'in one thread every run adds to'
        : out?.kind === 'notebook_note'
          ? 'as a note'
          : 'in a new thread';
    add(
      true,
      `Would put the answer ${where}${c.only_if_changed ? ', and say nothing when it matches the last run' : ''}.`,
    );
    if (c.off_peak) add(true, "Would wait for the provider's off-peak hours.");
  } else if (a.kind === 'recheck_sources')
    add(true, "Would re-check the notebook's web sources for changes.");
  else if (a.kind === 'notify') add(true, `Would send the reminder "${String(c.title ?? '')}".`);
  else {
    const line = await plan(a.kind as never, c, deps, {
      event: sample?.event ?? 'schedule',
      notebook: sample?.notebook ?? '',
    });
    if (line) add(!line.startsWith('Would stop'), line);
    const ask = deps.preview
      ? askOf(a.kind as never, c, a.id ?? '', {
          event: sample?.event ?? 'schedule',
          notebook: sample?.notebook ?? '',
        })
      : null;
    if (ask && deps.preview && line && !line.startsWith('Would stop')) {
      const d = await deps.preview(ask);
      if (d.outcome === 'deny')
        add(false, d.reason ?? 'Permissions refuse this action, so it would not run.');
      else if (d.outcome === 'ask')
        add(
          false,
          'This needs your approval and nobody would be there to give it, so it would not run. Allow it in Permissions first.',
        );
    }
  }
  return { would_run: steps.every((s) => s.ok), steps, sample, changed_nothing: true };
}
