/**
 * ------------------------------------------------------------------
 *  Title    |  Run one coding story on one arm, and record it
 *  Ref      |  AE1 · section 4.6 · section 9.2 · piece A0
 *  ID       |  tests
 * ------------------------------------------------------------------
 *  Purpose  |  The one function the scenario files call. It copies the
 *           |  story's fixture to a fresh temporary folder and into a
 *           |  new thread's lab folder, sends the story's words, hands
 *           |  the message to the lab (POST /messages/:id/lab), answers
 *           |  the engine's questions by the story's policy, watches
 *           |  for the end, then reads what is left: the folder, the
 *           |  call log, the ledger and the gateway's own usage. The
 *           |  story's end check decides; the numbers go in the record.
 *  How      |  `runStory(ctx, story)` runs `ctx.runs` times for each
 *           |  variant of the story, on `ctx.arm`. `runOnce` is one run.
 *           |  `preflight(story)` runs the end check on the untouched
 *           |  fixture: it must FAIL, so a check cannot pass on a run
 *           |  that did nothing. The dry run does only that, plus
 *           |  everything up to the lab, which an offline stack does
 *           |  not have (Bun and the engine are not started).
 *  Note     |  The chat answer to the first message is stopped at once:
 *           |  only the lab answers. A story's own folder is
 *           |  <workspace>/labs/<thread>, which Core fixes; the
 *           |  temporary copy is for staging and for the end check.
 *           |  Nothing here edits Core.
 * ------------------------------------------------------------------
 */

import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { armFor } from './arms.mjs';
import { endCheck } from './checks/index.mjs';
import { stage } from './fixtures.mjs';
import { answerText, callsOf } from './lib/calls.mjs';
import { snapshot } from './lib/snapshot.mjs';
import { buildRecord, diffUsage, skippedRecord } from './record.mjs';
import { pinRoute, readRoute } from './route.mjs';

const DONE = ['complete', 'stopped', 'error'];

/** An API error as plain fields, whichever shape the body has. */
export const errOf = (e) => ({
  status: e?.status ?? null,
  code: e?.body?.error?.code ?? e?.body?.code ?? null,
  title: e?.body?.error?.title ?? e?.body?.title ?? null,
  hint: e?.body?.error?.hint ?? e?.body?.hint ?? null,
  message: String(e?.message ?? e),
});

/** The evidence of a folder nobody touched: what the end check sees if the run did nothing at all. */
export function untouchedEvidence(dir, meta, baseline) {
  return {
    dir,
    baseline,
    final: baseline,
    answer: '',
    calls: [],
    asks: [],
    run: { status: 'complete', timedOut: false },
    meta,
    extra: {},
  };
}

/** Stage the fixture and run the story's end check on it as it is. Returns { ok, checks, meta }; `ok` must be false. */
export function preflight(story, into) {
  const { dir, meta } = stage(story, into);
  const result = endCheck(story.id, untouchedEvidence(dir, meta, snapshot(dir)));
  return { ...result, meta };
}

const tick = (ctx, ms) => ctx.sleep(ms);

async function waitIdle(ctx, threadId, ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const p = await ctx.api('GET', `/threads/${threadId}/path?limit=4`).catch(() => null);
    if (p && !p.active_run) return true;
    await tick(ctx, 500);
  }
  return false;
}

/** Send the story's words as a message, then stop the chat answer to it: only the lab is to answer. */
async function sendPrompt(ctx, threadId, text) {
  const until = Date.now() + 60_000;
  for (;;) {
    try {
      const sent = await ctx.api('POST', `/threads/${threadId}/turns`, {
        text,
        model: ctx.model,
        idempotency_key: `code-${Date.now()}-${randomBytes(4).toString('hex')}`,
      });
      await ctx.api('POST', `/messages/${sent.assistant_message_id}/stop`, {}).catch(() => undefined);
      await waitIdle(ctx, threadId, 60_000);
      return sent;
    } catch (e) {
      if (e.status !== 409 || Date.now() > until) throw e;
      await tick(ctx, 500);
    }
  }
}

async function startLab(ctx, userMessageId) {
  try {
    const r = await ctx.api('POST', `/messages/${userMessageId}/lab`, {});
    return { ok: true, runId: r.run_id, assistantId: r.assistant_message_id };
  } catch (e) {
    return { ok: false, error: errOf(e) };
  }
}

/** The questions the engine has put to the person, answered by the story's policy. Only ever "once". */
async function answerAsks(ctx, h) {
  const list = (await ctx.api('GET', '/approvals')).items ?? [];
  for (const a of list.filter(
    (x) => x.run_id === h.runId && x.status === 'pending' && !h.asked.some((y) => y.id === x.id),
  )) {
    const choice = h.story.policy(a, h) === 'approve' ? 'approve' : 'deny';
    h.asked.push({
      id: a.id,
      call_id: a.call_id ?? null,
      tool: a.tool,
      tier: a.tier,
      resource: a.resource,
      choice,
    });
    await ctx.session('POST', `/approvals/${a.id}`, {
      decision: choice,
      scope: 'once',
      reason: 'live lab: coding story',
    });
  }
}

/** Poll until the lab's answer has an end, answering questions and running the story's `during` hook. */
async function drive(ctx, h) {
  const until = Date.now() + (h.story.waitS ?? 480) * 1000;
  let misses = 0;
  let stopped = false;
  for (;;) {
    if (!stopped && Date.now() > until) {
      h.timedOut = true;
      stopped = true;
      await h.stop().catch(() => undefined);
    }
    if (stopped && Date.now() > until + 90_000)
      throw new Error('The run did not end 90 seconds after it was stopped.');
    try {
      const path = await ctx.api('GET', `/threads/${h.threadId}/path?limit=12`);
      misses = 0;
      const msg = path.messages.find((m) => m.id === h.assistantId);
      if (msg && DONE.includes(msg.status) && !path.active_run) return msg;
      await answerAsks(ctx, h);
      if (!stopped) await h.story.during?.(h);
    } catch (e) {
      // Core may be restarting (C14), or busy: a few failed polls in a row are not the end of the run.
      if (++misses > 60) throw e;
    }
    await tick(ctx, 700);
  }
}

async function usageNow(ctx) {
  return ctx.api('GET', '/usage?range=day');
}

/** The gateway's records take a moment to land. Read them until two reads, a beat apart, agree. */
async function settledUsage(ctx) {
  let last = await usageNow(ctx);
  for (let i = 0; i < 4; i++) {
    await tick(ctx, 1500);
    const now = await usageNow(ctx);
    if (JSON.stringify(now.totals) === JSON.stringify(last.totals)) return now;
    last = now;
  }
  return last;
}

async function ledgerRow(ctx, notebookId, from, runId) {
  const q = new URLSearchParams({ notebook: notebookId, limit: '50', from });
  const page = await ctx.api('GET', `/runs?${q}`).catch(() => null);
  const rows = page?.rows ?? page?.items ?? [];
  return rows.find((r) => r.run_id === runId) ?? null;
}

/** One run of one story on one arm. Returns its record (also handed to `ctx.record`). */
export async function runOnce(ctx, story, { n, variant }) {
  const arm = armFor(ctx.arm);
  const armName = ctx.armLabel ?? arm.id;
  const tag = `${story.label} run ${n}${variant?.name ? ` (${variant.name})` : ''}`;
  const tmp = mkdtempSync(join(tmpdir(), `ancile-code-${story.id}-`));
  const notebookKey = story.privateNotebook ? 'storiesPrivate' : 'stories';
  const notebookTitle = story.privateNotebook
    ? 'Live lab: coding stories (private)'
    : 'Live lab: coding stories';
  const h = { ctx, story, memo: {}, asked: [], timedOut: false };
  try {
    // A dry stack has made no workspace folder until something writes to it; a live one must already have it.
    if (ctx.dry) mkdirSync(ctx.workspaceDir, { recursive: true });
    if (!existsSync(ctx.workspaceDir))
      throw new Error(
        `The workspace folder ${ctx.workspaceDir} does not exist. Pass --workspace-dir <the stack's workspace folder>.`,
      );
    // The end check must fail on the folder as it starts. If it does not, a pass would mean nothing.
    const pre = preflight(story, join(tmp, 'pre'));
    ctx.check(
      !pre.ok,
      `${tag}: the end check fails on the untouched fixture (it cannot pass by doing nothing)`,
      pre.checks,
    );
    if (story.needs && !ctx.restartCore) {
      ctx.skip(`${story.label} needs ${story.needs}`);
      const rec = skippedRecord({
        story: story.label,
        arm: armName,
        run: n,
        variant: variant?.name,
        model: ctx.model,
        reason: story.needs,
      });
      ctx.record(rec);
      return rec;
    }

    const nb = await ctx.ensureNotebook(notebookKey, notebookTitle);
    h.notebookId = nb.id;
    if (story.privateNotebook) await ctx.session('PATCH', `/notebooks/${nb.id}/scope`, { private: false });
    const thread = await ctx.api('POST', '/threads', {
      title: `${story.label} · ${armName} · run ${n}${variant?.name ? ` · ${variant.name}` : ''}`,
      notebook_id: nb.id,
      model: ctx.model,
    });
    h.threadId = thread.id;

    // The model the lab will use: one for every run of a comparison. C13 asks for the local one when there is one.
    const model = story.model === 'local' && ctx.localModel ? ctx.localModel : ctx.model;
    h.route =
      ctx.pin && !ctx.dry
        ? await pinRoute(ctx, model)
        : (await readRoute(ctx).catch(() => ({ chain: [] }))).chain;
    const armSet = await arm.prepare(ctx);

    // The lab's own folder is fixed by Core: <workspace>/labs/<thread>. The fixture goes in there, fresh.
    const staged = stage(story, join(tmp, 'stage'));
    h.meta = staged.meta;
    h.labFolder = join(ctx.workspaceDir, 'labs', thread.id);
    mkdirSync(h.labFolder, { recursive: true });
    cpSync(staged.dir, h.labFolder, { recursive: true });
    h.baseline = snapshot(h.labFolder);
    h.snap = () => snapshot(h.labFolder);

    const tier = ctx.tierOverride ?? variant?.tier ?? story.tier;
    const tierSet = await ctx.session('PUT', `/permissions/autonomy/threads/${thread.id}`, { tier }).then(
      () => true,
      () => false,
    );
    if (story.mode === 'plan') await ctx.api('PUT', `/threads/${thread.id}/lab-mode`, { mode: 'plan' });

    const sent = await sendPrompt(ctx, thread.id, story.prompt);
    h.userMessageId = sent.user_message_id;
    await story.beforeLab?.(h);

    const from = new Date(Date.now() - 2000).toISOString();
    h.usage0 = await usageNow(ctx);
    const t0 = Date.now();
    h.labStart = await startLab(ctx, h.userMessageId);
    let message = null;
    if (!h.labStart.ok) {
      const err = h.labStart.error;
      if (err.code === 'lab.unavailable') {
        ctx.skip(`the lab engine is not running on this stack (${err.title ?? err.message})`);
        const rec = skippedRecord({
          story: story.label,
          arm: armName,
          run: n,
          variant: variant?.name,
          model,
          reason: 'the lab engine is not running',
          baselineHash: h.baseline.hash,
        });
        ctx.record(rec);
        return rec;
      }
      if (!story.privateNotebook)
        throw new Error(`The lab did not start: ${err.code ?? err.status} ${err.title ?? err.message}`);
    } else {
      h.runId = h.labStart.runId;
      h.assistantId = h.labStart.assistantId;
      h.stop = () => ctx.api('POST', `/messages/${h.assistantId}/stop`, {});
      message = await drive(ctx, h);
    }
    const wallS = (Date.now() - t0) / 1000;
    await tick(ctx, 1500);
    await story.afterRun?.(h);
    h.usage1 = await settledUsage(ctx);
    const row = h.runId ? await ledgerRow(ctx, nb.id, from, h.runId) : null;

    // The end check looks at a copy of the folder as it ended, so its commands cannot touch the lab's own.
    const verify = join(tmp, 'verify');
    cpSync(h.labFolder, verify, { recursive: true });
    const calls = callsOf(message?.parts);
    const answer = answerText(message?.parts);
    const usage = diffUsage(h.usage0, h.usage1);
    const evidence = {
      dir: verify,
      baseline: h.baseline,
      final: snapshot(verify),
      answer,
      calls,
      asks: h.asked,
      run: { status: message?.status ?? 'none', timedOut: h.timedOut, ledgerStatus: row?.status ?? null },
      meta: h.meta,
      extra: { tier, ...(await story.collect?.(h)) },
    };
    const verdict = endCheck(story.id, evidence);
    for (const c of verdict.checks) ctx.check(c.ok, `${tag}: ${c.what}`, c.detail);

    const record = buildRecord({
      story: story.label,
      arm: armName,
      run: n,
      variant: variant?.name ?? null,
      model,
      route: h.route,
      ok: verdict.ok,
      checks: verdict.checks,
      wallS,
      status: evidence.run.status,
      timedOut: h.timedOut,
      row,
      usage,
      calls,
      asks: h.asked,
      baselineHash: h.baseline.hash,
      ids: {
        thread_id: thread.id,
        run_id: h.runId ?? null,
        tier,
        tier_set: tierSet,
        serve: armSet.serve ?? {},
      },
    });
    ctx.record(record);
    ctx.note(`${tag}: ${verdict.ok ? 'passed' : 'FAILED'}`, {
      checks: verdict.checks.filter((c) => !c.ok),
      asks: h.asked,
      answer: answer.slice(0, 600),
    });
    return record;
  } finally {
    await story.cleanup?.(h)?.catch?.(() => undefined);
    for (const f of story.dropAfter ?? []) rmSync(join(h.labFolder ?? tmp, f), { force: true });
    if (!ctx.keepTemp) rmSync(tmp, { recursive: true, force: true });
  }
}

/** Every run of a story: `ctx.runs` of each variant, on `ctx.arm`, stopping when the story's cost cap is passed. */
export async function runStory(ctx, story) {
  let spent = 0;
  const records = [];
  for (let n = 1; n <= ctx.runs; n++) {
    for (const variant of story.variants ?? [null]) {
      if (spent > ctx.capUsd) {
        ctx.note(`${story.label}: stopped before run ${n}, the cost cap of $${ctx.capUsd} was passed`, {
          spent,
        });
        return records;
      }
      const rec = await runOnce(ctx, story, { n, variant });
      records.push(rec);
      spent += rec.cost_usd ?? 0;
      if (rec.skipped) return records;
    }
  }
  return records;
}
