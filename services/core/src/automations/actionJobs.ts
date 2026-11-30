/**
 * ------------------------------------------------------------------
 *  Title    |  Automation actions that are not a model turn
 *  Ref      |  DESIGN.md §13.6 (A3) · docs/errors.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Send a webhook, add a line to a note, export a
 *           |  notebook. Each also has a `plan`, what it would do,
 *           |  which Test run shows without doing it.
 *  How      |  Each action asks the permission gate first, on its
 *           |  real arguments (the actual address and body, the
 *           |  notebook), exactly as a tool call would. Nobody is
 *           |  there to answer an ask, so a run that would ask does
 *           |  not run: it says what it needed and sends a
 *           |  notification. A deny is a deny. `plan` never calls the
 *           |  gate's effects, the network or a store: it reads
 *           |  names only.
 *  Note     |  A webhook leaves the computer: the gate's outbound and
 *           |  private-notebook floors apply to it as to any send.
 * ------------------------------------------------------------------
 */

import type { AppendNoteConfig, ExportConfig, UserAutomationKind, WebhookConfig } from '@nvx/contracts';
import { type JobContext, type JobHandler, type JobResult, TargetGone } from './runner';

export type Fired = { event: string; notebook: string };

export interface GateAsk {
  action: string;
  resource: string;
  tool: string;
  args: unknown;
  automationId: string;
  notebookId: string | null;
  destructive: boolean;
  /** QF15e: the notebook the automation belongs to (an append there needs no yes: ownNote.ts). */
  ownNotebookId?: string | null;
}

export interface ActionDeps {
  /** The permission gate on the real arguments (main.ts passes gate.check with `automation: true`). */
  gate?: (a: GateAsk) => Promise<'allow' | 'ask' | 'deny'>;
  /** The one outbound call (resilience, address checks). Returns the HTTP status. */
  send?: (url: string, body: string, signal: AbortSignal) => Promise<{ status: number }>;
  /**
   * Test run: what the gate would answer for this ask, on the real arguments. Read only: no grant is used up,
   * nothing is recorded and no ask is raised (main.ts passes permissions/decide with the live policy and grants).
   */
  preview?: (a: GateAsk) => Promise<{ outcome: 'allow' | 'ask' | 'deny'; reason?: string }>;
  appendNote?: (n: {
    notebook_id: string;
    title: string;
    text: string;
  }) => Promise<{ id: string; created: boolean }>;
  exportNotebook?: (notebookId: string) => Promise<{ path: string }>;
  notebookTitle?: (id: string) => Promise<string | null>;
  notify?: (n: { id: string; title: string; body: string }) => Promise<void>;
}

export const ACTION_KINDS = [
  'webhook',
  'append_note',
  'export',
] as const satisfies readonly UserAutomationKind[];

/** The host of a web address, for words; never the path or query (they can carry a token). */
export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'an invalid address';
  }
}

/** Fill {{event}} and {{notebook}} in a body. Anything else stays as written. */
export function fillBody(body: string, v: { event: string; notebook: string }): string {
  return body.replaceAll('{{event}}', v.event).replaceAll('{{notebook}}', v.notebook);
}

const firedOf = (ctx: JobContext, nb: string | null): Fired => ({
  event: ctx.event?.event ?? 'schedule',
  notebook: nb ?? ctx.event?.notebook_id ?? '',
});

/**
 * The ask each action puts to the gate, built once so the real run and Test run cannot drift apart.
 * Null for a kind that does not ask (it is not an action).
 */
export function askOf(
  kind: UserAutomationKind,
  config: Record<string, unknown>,
  automationId: string,
  fired: Fired,
  notebookId: string | null = null,
): GateAsk | null {
  if (kind === 'webhook') {
    const c = config as unknown as WebhookConfig;
    return {
      action: 'net.send',
      resource: c.url,
      tool: 'automation.webhook',
      args: { url: c.url, body: fillBody(c.body ?? '', fired) },
      automationId,
      notebookId,
      destructive: false,
    };
  }
  if (kind === 'append_note') {
    const c = config as unknown as AppendNoteConfig;
    return {
      action: 'note.write',
      resource: `notebook:${c.notebook_id}`,
      tool: 'automation.append_note',
      args: { notebook_id: c.notebook_id, title: c.note_title, text: c.text },
      automationId,
      notebookId: c.notebook_id,
      destructive: false,
      // QF15e: the notebook this automation belongs to: its trigger's. A line added to a note there is its one
      // exemption from asking (permissions/ownNote.ts); a note in any other notebook asks.
      ownNotebookId: c.trigger?.notebook_id ?? null,
    };
  }
  if (kind === 'export') {
    const c = config as unknown as ExportConfig;
    return {
      action: 'file.write',
      resource: `export:${c.notebook_id}`,
      tool: 'automation.export',
      args: { notebook_id: c.notebook_id },
      automationId,
      notebookId: c.notebook_id,
      destructive: false,
    };
  }
  return null;
}

/** What the action would do, in a sentence, with no side effect. `sample` is the pinned event of a test run. */
export async function plan(
  kind: UserAutomationKind,
  config: Record<string, unknown>,
  deps: Pick<ActionDeps, 'notebookTitle'>,
  sample: Fired,
): Promise<string | null> {
  if (kind === 'webhook') {
    const c = config as unknown as WebhookConfig;
    const body = fillBody(c.body ?? '', sample);
    return `Would send ${body.length} characters to ${hostOf(c.url)}${body ? `: "${body.slice(0, 120)}"` : ''}.`;
  }
  if (kind === 'append_note') {
    const c = config as unknown as AppendNoteConfig;
    const nb = (await deps.notebookTitle?.(c.notebook_id)) ?? null;
    return nb === null
      ? 'Would stop: the notebook no longer exists.'
      : `Would add a line to the note "${c.note_title}" in ${nb} (the note is made if it is missing).`;
  }
  if (kind === 'export') {
    const c = config as unknown as ExportConfig;
    const nb = (await deps.notebookTitle?.(c.notebook_id)) ?? null;
    return nb === null
      ? 'Would stop: the notebook no longer exists.'
      : `Would export ${nb} to your exports folder. A private notebook is left out.`;
  }
  return null;
}

export function actionJobs(
  deps: ActionDeps,
): Pick<Record<UserAutomationKind, JobHandler>, (typeof ACTION_KINDS)[number]> {
  /** Ask the gate; a run nobody is watching cannot be asked, so an ask becomes a stop with a notification. */
  const allowed = async (ctx: JobContext, a: Omit<GateAsk, 'automationId'>): Promise<JobResult | null> => {
    if (!deps.gate) return { status: 'skipped', detail: 'This action is not available here.' };
    const d = await deps.gate({ ...a, automationId: ctx.id });
    if (d === 'allow') return null;
    const detail =
      d === 'deny'
        ? 'Permissions refuse this action, so it did not run.'
        : 'This needs your approval and nobody was there to give it. It did not run. Allow it in Permissions, or run it yourself.';
    if (d === 'ask')
      await deps.notify?.({ id: ctx.id, title: `${ctx.title} is waiting for you`, body: detail });
    return { status: 'skipped', outcome: 'skipped', detail };
  };

  return {
    webhook: async (config, signal, ctx) => {
      const c = config as unknown as WebhookConfig;
      const body = fillBody(c.body ?? '', firedOf(ctx, null));
      const { automationId: _a, ...ask } = askOf(
        'webhook',
        config,
        ctx.id,
        firedOf(ctx, null),
        ctx.event?.notebook_id ?? null,
      ) as GateAsk;
      const refused = await allowed(ctx, ask);
      if (refused) return refused;
      if (!deps.send) return { status: 'skipped', detail: 'Sending is not available here.' };
      const r = await deps.send(c.url, body, signal);
      if (r.status >= 400)
        throw new Error(`${hostOf(c.url)} answered ${r.status}. Check the address, then run it again.`);
      return { status: 'succeeded', detail: `Sent to ${hostOf(c.url)} (${r.status}).` };
    },

    append_note: async (config, _signal, ctx) => {
      const c = config as unknown as AppendNoteConfig;
      const nb = (await deps.notebookTitle?.(c.notebook_id)) ?? null;
      if (nb === null) {
        throw new TargetGone(
          'The notebook it writes to no longer exists. Paused until you edit the automation and pick another notebook.',
          `notebook:${c.notebook_id}`,
        );
      }
      const { automationId: _a, ...ask } = askOf(
        'append_note',
        config,
        ctx.id,
        firedOf(ctx, null),
      ) as GateAsk;
      // An event from a notebook is that notebook's own automation firing, whatever its trigger names.
      const own = ask.ownNotebookId ?? ctx.event?.notebook_id ?? null;
      const refused = await allowed(ctx, { ...ask, ownNotebookId: own });
      if (refused) return refused;
      if (!deps.appendNote) return { status: 'skipped', detail: 'Notes are not available here.' };
      const n = await deps.appendNote({ notebook_id: c.notebook_id, title: c.note_title, text: c.text });
      return {
        status: 'succeeded',
        detail: `${n.created ? 'Made the note' : 'Added a line to the note'} "${c.note_title}" in ${nb}.`,
        href: `/n/${c.notebook_id}`,
      };
    },

    export: async (config, _signal, ctx) => {
      const c = config as unknown as ExportConfig;
      const nb = (await deps.notebookTitle?.(c.notebook_id)) ?? null;
      if (nb === null) {
        throw new TargetGone(
          'The notebook it exports no longer exists. Paused until you edit the automation and pick another notebook.',
          `notebook:${c.notebook_id}`,
        );
      }
      const { automationId: _a, ...ask } = askOf('export', config, ctx.id, firedOf(ctx, null)) as GateAsk;
      const refused = await allowed(ctx, ask);
      if (refused) return refused;
      if (!deps.exportNotebook) return { status: 'skipped', detail: 'Export is not available here.' };
      const r = await deps.exportNotebook(c.notebook_id);
      return { status: 'succeeded', detail: `Exported ${nb} to ${r.path}.` };
    },
  };
}
