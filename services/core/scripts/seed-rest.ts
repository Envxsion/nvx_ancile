/**
 * ------------------------------------------------------------------
 *  Title    |  Sample-data seeder: notes, permissions, a merge and a
 *           |  waiting approval
 *  Ref      |  LF1 · moved out of seed.ts unchanged
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Insert the sample notes, standing permissions, past
 *           |  decisions and notifications, make the merge through
 *           |  Core’s merge route, and leave one approval really
 *           |  waiting.
 *  How      |  Rows no route can write go in by SQL; the merge and the
 *           |  approval are made by Core itself, then reworded to read
 *           |  as a person would have said them.
 *  Note     |  The approval is a write that nobody has answered, so the
 *           |  Cockpit has one to show.
 * ------------------------------------------------------------------
 */

import type { Part } from '@nvx/contracts';

import { api, log, NAMES, saveManifest, sid, sleep, sql, traceId, when, world } from './seed-env';
import type { Ctx } from './seed-world';

export async function seedRest(ctx: Ctx): Promise<void> {
  console.log('Notes, permissions and notifications');
  for (const n of world.NOTES) {
    const nb = ctx.notebooks.get(n.notebook);
    if (!nb) continue;
    const th = n.fromThread ? ctx.threads.get(n.fromThread) : undefined;
    const fromMessage = th && n.fromMessage ? (th.msgs.get(n.fromMessage) ?? null) : null;
    const content = n.content ?? (th && n.fromMessage ? (th.texts.get(n.fromMessage) ?? '') : '');
    const created = when(n.daysAgo, 13);
    await sql`
      insert into core.notes (id, notebook_id, kind, title, content_md, from_message_id, pinned_at, created_at, updated_at)
      values (${sid('not')}, ${nb.id}, ${fromMessage ? 'ai' : 'human'}, ${n.title}, ${content}, ${fromMessage},
        ${n.pinned ? created : null}, ${created}, ${created})`;
  }
  log(`${world.NOTES.length} notes, two of them saved from answers`);

  const grantIds: string[] = [];
  for (const g of world.GRANTS) {
    const id = sid('gnt');
    grantIds.push(id);
    const scopeRef =
      g.scope === 'notebook'
        ? (ctx.notebooks.get(g.notebook ?? '')?.id ?? null)
        : g.scope === 'workspace'
          ? ctx.workspaceId
          : null;
    await sql`
      insert into core.grants (id, user_id, principal, action_pattern, resource_pattern, effect, tier, scope, scope_ref,
        uses, last_used_at, created_at)
      values (${id}, ${ctx.userId}, 'agent:default', ${g.action}, ${g.resource}, ${g.effect ?? 'allow'}, 'gated',
        ${g.scope}, ${scopeRef}, ${g.uses}, ${when(Math.max(0, g.daysAgo - 3), 15)}, ${when(g.daysAgo, 15)})`;
  }
  for (const d of world.DECISIONS) {
    await sql`
      insert into core.decisions (id, at, user_id, principal, action, resource, tier, outcome, grant_id, trace_id)
      values (${sid('dec')}, ${when(d.daysAgo, 15, 7)}, ${ctx.userId}, 'agent:default', ${d.action}, ${d.resource},
        ${d.tier}, ${d.outcome}, ${d.grant !== undefined ? (grantIds[d.grant] ?? null) : null}, ${traceId()})`;
  }
  log(`${world.GRANTS.length} standing permissions and ${world.DECISIONS.length} past decisions`);

  for (const n of world.NOTIFICATIONS) {
    const created = new Date(Date.now() - n.hoursAgo * 3_600_000);
    await sql`
      insert into core.notifications (id, user_id, kind, level, title, body, read_at, created_at)
      values (${sid('ntf')}, ${ctx.userId}, ${n.kind}, ${n.level}, ${n.title}, ${n.body},
        ${n.read ? created : null}, ${created})`;
  }
  log(`${world.NOTIFICATIONS.length} notifications`);
}

/* ---- Merge and the waiting approval (through Core itself) ------------------------------------- */

export async function seedMerge(ctx: Ctx): Promise<void> {
  for (const t of world.THREADS) {
    if (!t.merge) continue;
    const th = ctx.threads.get(t.key);
    if (!th) continue;
    const res = await api<{ thread_id: string }>('POST', '/merge', {
      thread_id: th.id,
      a: th.msgs.get(t.merge.a),
      b: th.msgs.get(t.merge.b),
      strategy: 'manual',
      picks: t.merge.picks.map((k) => th.msgs.get(k)),
      title: t.merge.title,
    });
    ctx.manifest.threads.push(res.thread_id);
    const at = when(t.daysAgo, t.hour, 40);
    await sql`update core.messages set created_at = ${at} where thread_id = ${res.thread_id}`;
    await sql`update core.threads set notebook_id = ${ctx.notebooks.get(t.notebook ?? '')?.id ?? null},
      created_at = ${at}, updated_at = ${at} where id = ${res.thread_id}`;
    log(`merged "${t.title}" into "${t.merge.title}"`);
  }
  await saveManifest(ctx);
}

export async function seedApproval(ctx: Ctx): Promise<void> {
  const t = world.THREADS.find((x) => x.approval);
  const th = t ? ctx.threads.get(t.key) : undefined;
  if (!t?.approval || !th) return;
  const a = t.approval;
  const started = await api<{ run_id: string; user_message_id: string; assistant_message_id: string }>(
    'POST',
    `/threads/${th.id}/messages`,
    {
      parent_id: th.msgs.get(t.head),
      parts: [
        { type: 'text', text: `/tool fs_write ${JSON.stringify({ path: a.path, content: a.content })}` },
      ],
      model: 'offline/test',
    },
  );
  let approvalId: string | null = null;
  for (let i = 0; i < 40 && !approvalId; i++) {
    // Read from the database: /approvals is the paired browser's alone, even to a script with the key.
    const waiting = await sql<
      { id: string }[]
    >`select id from core.approvals where run_id = ${started.run_id} and status = 'pending' limit 1`;
    approvalId = waiting[0]?.id ?? null;
    if (!approvalId) await sleep(500);
  }
  if (!approvalId) {
    log('! the approval did not appear; skipped');
    return;
  }
  // Say it as a person would have: the directive was only how the sample asked for the tool.
  await sql`update core.messages set parts = ${sql.json([{ type: 'text', text: a.ask }] as never)}
    where id = ${started.user_message_id}`;
  const msg = await sql<
    { parts: Part[] }[]
  >`select parts from core.messages where id = ${started.assistant_message_id}`;
  const reword = (parts: Part[]) =>
    parts.map((p) =>
      p.type === 'text' && p.text.startsWith('Calling') ? { ...p, text: `${a.intro}\n\n` } : p,
    );
  await sql`update core.messages set parts = ${sql.json(reword(msg[0]?.parts ?? []) as never)},
    requested_model_id = ${world.MODELS.sonnet} where id = ${started.assistant_message_id}`;
  // The Cockpit redraws a live run from its event log, so say it there too.
  await sql`update core.run_events set data = data || ${sql.json({
    model_id: world.MODELS.sonnet,
    display_name: NAMES.sonnet,
  })} where run_id = ${started.run_id} and type = 'model'`;
  await sql`update core.run_events set data = data || ${sql.json({ delta: `${a.intro}\n\n` })}
    where run_id = ${started.run_id} and type = 'text.delta' and data->>'delta' like 'Calling%'`;
  const run = await sql<
    { checkpoint: { parts?: Part[] } }[]
  >`select checkpoint from core.runs where id = ${started.run_id}`;
  const cp = run[0]?.checkpoint;
  if (cp?.parts) {
    cp.parts = reword(cp.parts);
    await sql`update core.runs set checkpoint = ${sql.json(cp as never)} where id = ${started.run_id}`;
  }
  log(`one approval waiting: write ${a.path}`);
}
