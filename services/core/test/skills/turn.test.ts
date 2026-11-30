/**
 * M13a: a whole turn through the real conductor, the gate and the thread routes. A published skill is offered to a
 * model in the tool list, read by a model's own tool call, and comes back inside the untrusted wrapper; with no skill
 * published the model is sent nothing for them; a skill of another notebook is not read.
 */
import { renderSkill, SKILL_OFFER_LINE } from '@nvx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemorySkillStore } from '../../src/skills/store';
import { buildSkills } from '../../src/wiring/m13a';
import { type Harness, harness, WORKSPACE_ID } from '../support/harness';

vi.setConfig({ testTimeout: 15_000 });

let h: Harness;
afterEach(async () => h?.close());

const WS = WORKSPACE_ID;
const body = { steps: ['Read the report', 'Write the totals into a note'], tools: ['fs_read'], checks: [] };

async function setup(skills: { id: string; notebook: string; state: 'published' | 'proposed' }[]) {
  const store = new MemorySkillStore();
  const at = '2026-11-22T00:00:00.000Z';
  for (const s of skills)
    await store.putSkill(WS, {
      id: s.id,
      notebook_id: s.notebook,
      name: `Weekly report ${s.id}`,
      label: 'Weekly report',
      ...body,
      state: s.state,
      rev: 1,
      edited: false,
      runs: ['run_a', 'run_b'],
      created_at: at,
      published_at: s.state === 'published' ? at : null,
      last_used_at: null,
      updated_at: at,
    });
  const later: { h?: Harness } = {};
  const built = buildSkills(
    {
      sql: undefined as never,
      owner: { workspaceId: WS },
      runStore: { get: (id) => (later.h as Harness).runs.get(id) },
      runEvents: { since: (id, after) => (later.h as Harness).events.since(id, after) },
      threads: {
        getThread: (id) => (later.h as Harness).repo.getThread(id),
        getMessage: (id) => (later.h as Harness).repo.getMessage(id),
      },
      scopeStore: { isPrivate: async () => false },
    },
    {
      registry: {} as never,
      gateway: {} as never,
      signals: { count: () => undefined },
      tools: { register: () => undefined },
      store,
    },
  );
  h = await harness({ extraTools: built.tools });
  later.h = h;
  await built.service.refreshOffer();
  return built;
}

const toolNames = () =>
  (h.provider.calls[0]?.req.tools ?? []).map((t) => t.name).filter((n) => n.startsWith('skill_'));

describe('a published skill, in a whole turn', () => {
  it('is in the tool list, read by the model’s own call, and comes back as untrusted data', async () => {
    await setup([{ id: 'skl_1', notebook: 'nbk_pumps', state: 'published' }]);
    const t = await h.newThread({ notebook_id: 'nbk_pumps' });
    const sent = await h.send(t, '/tool skill_read {"name":"Weekly report skl_1"}');
    expect((await h.settle(sent.run_id)).status).toBe('succeeded');
    expect(toolNames().sort()).toEqual(['skill_patch', 'skill_read']);
    const evs = await h.eventsOf(sent.run_id);
    const done = evs.find((e) => e.type === 'tool.result');
    expect(done).toMatchObject({ ok: true });
    // the gate let a read through without asking, on the real arguments
    expect(evs.filter((e) => e.type === 'approval.required')).toHaveLength(0);
    const decision = (await h.perms.listDecisions())[0];
    expect(decision).toMatchObject({
      action: 'skill.read',
      outcome: 'auto',
      resource: 'skill:nbk_pumps/Weekly report skl_1',
    });
    const said = h.text(evs);
    expect(said).toContain(SKILL_OFFER_LINE);
    expect(said).toContain('<untrusted kind=\\"skill\\"');
    expect(said).toContain(renderSkill(body).split('\n')[1] as string);
  });

  it('a change the model suggests asks first, is held for you, and leaves the skill as it was', async () => {
    const built = await setup([{ id: 'skl_4', notebook: 'nbk_pumps', state: 'published' }]);
    const t = await h.newThread({ notebook_id: 'nbk_pumps' });
    const args = JSON.stringify({
      skill: 'skl_4',
      base_rev: 1,
      old: 'Read the report',
      new: 'Read the report twice',
    });
    const sent = await h.send(t, `/tool skill_patch ${args}`);
    expect((await h.settle(sent.run_id)).status).toBe('waiting_approval');
    const ask = (await h.eventsOf(sent.run_id)).find((e) => e.type === 'approval.required');
    expect(ask).toMatchObject({ tool: 'skill_patch', tier: 'gated', resource: 'skill:nbk_pumps/skl_4' });
    expect((await built.service.get('skl_4')).patches).toEqual([]);
    await h.call('POST', `/approvals/${(ask as { approval_id: string }).approval_id}`, {
      decision: 'approve',
      scope: 'once',
    });
    expect((await h.settle(sent.run_id)).status).toBe('succeeded');
    // the turn you typed is yours, so the change was held, and nothing about the skill moved
    const d = await built.service.get('skl_4');
    expect(d.patches).toEqual([
      expect.objectContaining({
        state: 'pending',
        old: 'Read the report',
        new: 'Read the report twice',
        run_id: sent.run_id,
      }),
    ]);
    expect(d.skill).toMatchObject({ rev: 1, edited: false });
    expect(d.text).toContain('1. Read the report\n');
  });

  it('is not offered, and so costs the request nothing, while nothing is published', async () => {
    await setup([{ id: 'skl_2', notebook: 'nbk_pumps', state: 'proposed' }]);
    const t = await h.newThread({ notebook_id: 'nbk_pumps' });
    const sent = await h.send(t, 'hello');
    expect((await h.settle(sent.run_id)).status).toBe('succeeded');
    expect(toolNames()).toEqual([]);
  });

  it('is not read from another notebook', async () => {
    await setup([{ id: 'skl_3', notebook: 'nbk_other', state: 'published' }]);
    const t = await h.newThread({ notebook_id: 'nbk_pumps' });
    const sent = await h.send(t, '/tool skill_read {"name":"Weekly report skl_3"}');
    expect((await h.settle(sent.run_id)).status).toBe('succeeded');
    const said = h.text(await h.eventsOf(sent.run_id));
    expect(said).not.toContain('Read the report');
    expect(said).toContain('No published skill of that name in this notebook');
  });
});
