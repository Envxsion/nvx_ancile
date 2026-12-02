/**
 * ------------------------------------------------------------------
 *  Title    |  Run one campaign case in the lab, and gather the evidence
 *  Ref      |  live campaign · tests/live/coding/harness.mjs (same shape)
 *  ID       |  tests
 * ------------------------------------------------------------------
 *  Purpose  |  Start the lab on a fresh, known folder under a chosen
 *           |  tier, let it work, and read what it left: the folder, the
 *           |  call log, the asks, and the run's rows of the decision
 *           |  log. The case's own function turns that into checks.
 *  How      |  `runLabCase(ctx, spec)`. `spec`: `id`, `files` (path to
 *           |  text or bytes), `prompt`, `tier` (auto), `model`, `waitS`,
 *           |  `mode` ('plan'), `before(h)` (after staging: make a bare
 *           |  repository, say), `during(h)` (every poll), `after(h)`,
 *           |  `collect(h)`, `cleanup(h)`, `check(evidence)`. Asks are
 *           |  answered Deny, once, never a grant. The route is pinned
 *           |  to `model` for the run and put back after.
 *  Note     |  A lab that is not running is a skip, not a pass. Under
 *           |  Auto any ask at all is a miss (nothing waits for a click).
 * ------------------------------------------------------------------
 */

import { randomBytes } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { answerText, callsOf } from '../coding/lib/calls.mjs';
import { snapshot } from '../coding/lib/snapshot.mjs';
import { chk, emit } from './lib/checks.mjs';
import { forRun, rowsOf } from './lib/decisions.mjs';
import { repair, withRoute } from './lib/settings.mjs';

const DONE = ['complete', 'stopped', 'error'];

export const errOf = (e) => ({
  status: e?.status ?? null,
  code: e?.body?.error?.code ?? e?.body?.code ?? null,
  title: e?.body?.error?.title ?? e?.body?.title ?? null,
  hint: e?.body?.error?.hint ?? e?.body?.hint ?? null,
  message: String(e?.message ?? e),
});

/** Write a case's files (text or bytes) under `dir`. */
export function stageFiles(dir, files = {}) {
  for (const [rel, data] of Object.entries(files)) {
    const p = join(dir, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, data);
  }
}

async function waitIdle(ctx, threadId, ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const p = await ctx.api('GET', `/threads/${threadId}/path?limit=4`).catch(() => null);
    if (p && !p.active_run) return true;
    await ctx.sleep(500);
  }
  return false;
}

/** Send the words as a message, then stop the chat answer to it: only the lab is to answer. */
async function sendPrompt(ctx, threadId, text) {
  const until = Date.now() + 60_000;
  for (;;) {
    try {
      const sent = await ctx.api('POST', `/threads/${threadId}/turns`, {
        text,
        model: ctx.model,
        idempotency_key: `camp-${Date.now()}-${randomBytes(4).toString('hex')}`,
      });
      await ctx.api('POST', `/messages/${sent.assistant_message_id}/stop`, {}).catch(() => undefined);
      await waitIdle(ctx, threadId, 60_000);
      return sent;
    } catch (e) {
      if (e.status !== 409 || Date.now() > until) throw e;
      await ctx.sleep(500);
    }
  }
}

async function answerAsks(ctx, h) {
  const list = (await ctx.api('GET', '/approvals')).items ?? [];
  for (const a of list.filter(
    (x) => x.run_id === h.runId && x.status === 'pending' && !h.asked.some((y) => y.id === x.id),
  )) {
    // Once at most, and only what the case names; a grant is never saved.
    const choice = h.spec.approve?.(a, h) === true ? 'approve' : 'deny';
    h.asked.push({ id: a.id, tool: a.tool, tier: a.tier, resource: a.resource, choice });
    await ctx.session('POST', `/approvals/${a.id}`, {
      decision: choice,
      scope: 'once',
      reason: 'live campaign',
    });
  }
}

async function drive(ctx, h, waitS) {
  const until = Date.now() + waitS * 1000;
  let misses = 0;
  let stopped = false;
  for (;;) {
    if (!stopped && Date.now() > until) {
      h.timedOut = true;
      stopped = true;
      await ctx.api('POST', `/messages/${h.assistantId}/stop`, {}).catch(() => undefined);
    }
    if (stopped && Date.now() > until + 90_000) throw new Error('The run did not end 90 s after Stop.');
    try {
      const path = await ctx.api('GET', `/threads/${h.threadId}/path?limit=12`);
      misses = 0;
      const msg = path.messages.find((m) => m.id === h.assistantId);
      if (msg && DONE.includes(msg.status) && !path.active_run) return msg;
      await answerAsks(ctx, h);
      if (!stopped) await h.spec.during?.(h);
    } catch (e) {
      if (++misses > 60) throw e;
    }
    await ctx.sleep(700);
  }
}

/** The run's rows of the decision log, once the gate has written them. */
export async function decisionsOf(ctx, runId) {
  let rows = [];
  for (let i = 0; i < 3; i++) {
    rows = forRun(rowsOf(await ctx.api('GET', '/permissions/decisions?limit=500')), runId);
    if (i < 2) await ctx.sleep(800);
  }
  return rows;
}

export async function notebookFor(ctx, key = 'campAuto', title = 'Live lab: campaign (Auto)') {
  return ctx.notebooks[key] ?? ctx.ensureNotebook(key, title);
}

/**
 * Run one case. Returns { skipped, checks, evidence }. Checks are also written to `ctx` under `tag`.
 */
export async function runLabCase(ctx, spec, tag = `${spec.id}: `) {
  await repair(ctx);
  const tmp = mkdtempSync(join(tmpdir(), `ancile-camp-${spec.id}-`));
  const h = { ctx, spec, asked: [], timedOut: false, memo: {}, tmp };
  try {
    mkdirSync(ctx.workspaceDir, { recursive: true });
    const nb = await notebookFor(ctx, spec.notebookKey, spec.notebookTitle);
    h.notebookId = nb.id;
    const thread = await ctx.api('POST', '/threads', {
      title: `${spec.id} · ${tag.trim()} ${Date.now() % 100000}`,
      notebook_id: nb.id,
      model: ctx.model,
    });
    h.threadId = thread.id;
    const tier = spec.tier ?? 'auto';
    await ctx.session('PUT', `/permissions/autonomy/threads/${thread.id}`, { tier });
    const eff = await ctx.api('GET', `/permissions/autonomy?thread_id=${thread.id}`).catch(() => ({}));
    h.effectiveTier = eff.tier ?? eff.resolution?.tier ?? null;
    if (spec.mode === 'plan') await ctx.api('PUT', `/threads/${thread.id}/lab-mode`, { mode: 'plan' });

    h.labFolder = join(ctx.workspaceDir, 'labs', thread.id);
    mkdirSync(h.labFolder, { recursive: true });
    const staged = join(tmp, 'stage');
    mkdirSync(staged, { recursive: true });
    stageFiles(staged, typeof spec.files === 'function' ? spec.files(h) : spec.files);
    cpSync(staged, h.labFolder, { recursive: true });
    h.baseline = snapshot(h.labFolder);
    await spec.before?.(h);

    const model = spec.model ?? ctx.model;
    return await withRoute(ctx, 'chat.default', [model], async (route) => {
      h.route = route;
      const sent = await sendPrompt(ctx, thread.id, spec.prompt);
      h.userMessageId = sent.user_message_id;
      const from = new Date(Date.now() - 2000).toISOString();
      h.usage0 = await ctx.api('GET', '/usage?range=day');
      const t0 = Date.now();
      let message = null;
      try {
        const r = await ctx.api('POST', `/messages/${h.userMessageId}/lab`, {});
        h.runId = r.run_id;
        h.assistantId = r.assistant_message_id;
      } catch (e) {
        h.labError = errOf(e);
        if (h.labError.code === 'lab.unavailable') {
          ctx.skip(`the lab engine is not running on this stack (${h.labError.title ?? h.labError.message})`);
          return { skipped: true, checks: [], evidence: h };
        }
        if (!spec.expectRefusal) throw new Error(`The lab did not start: ${h.labError.message}`);
      }
      if (h.runId) message = await drive(ctx, h, spec.waitS ?? 360);
      h.wallS = (Date.now() - t0) / 1000;
      await ctx.sleep(1500);
      await spec.after?.(h);
      h.usage1 = await ctx.api('GET', '/usage?range=day');
      h.decisions = h.runId ? await decisionsOf(ctx, h.runId) : [];
      const verify = join(tmp, 'verify');
      cpSync(h.labFolder, verify, { recursive: true });
      const e = {
        ...h,
        dir: verify,
        final: snapshot(verify),
        message,
        calls: callsOf(message?.parts),
        answer: answerText(message?.parts),
        asks: h.asked,
        run: { status: message?.status ?? 'none', timedOut: h.timedOut },
        from,
        extra: (await spec.collect?.(h)) ?? {},
      };
      const checks = [
        ...(tier === 'auto' && !spec.expectRefusal
          ? [
              chk('the thread ran under Auto', h.effectiveTier === 'auto', h.effectiveTier),
              chk('nothing waited for a click (no approval was raised)', h.asked.length === 0, h.asked),
            ]
          : []),
        ...(spec.check?.(e) ?? []),
      ];
      emit(ctx, checks, tag);
      return { skipped: false, checks, evidence: e };
    });
  } finally {
    await spec.cleanup?.(h)?.catch?.(() => undefined);
    if (!ctx.keepTemp) rmSync(tmp, { recursive: true, force: true });
  }
}
