/**
 * ------------------------------------------------------------------
 *  Title    |  An automation's note step and its Test run, against the gate
 *  Ref      |  DESIGN.md §13.6 (A3), §5.3 · QF15b (live lab 14 Nov, scenario 27)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The lab found Test run saying "would run" while the real
 *           |  run was refused by base.external-read-only.
 *  How      |  The shipped Cedar files, the real decide(), fakes for
 *           |  everything else.
 * ------------------------------------------------------------------
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GateAsk } from '../../src/automations/actionJobs';
import { testRun } from '../../src/automations/testRun';
import { loadCedarEvaluator, principalKind, principalUid } from '../../src/permissions/cedar';
import { decide } from '../../src/permissions/decide';
import { MemoryPermissionStore } from '../../src/permissions/store';

const DIR = join(__dirname, '../../../../config/policies');
async function files(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const f of await readdir(DIR)) if (f.endsWith('.cedar')) out[f] = await readFile(join(DIR, f), 'utf8');
  return out;
}

const req = (action: string, resource: string, principal: string) => ({
  principal,
  action,
  resource,
  outsideRoot: false,
});

describe('an automation is not an outside app', () => {
  it('is read as an agent, not an unknown caller', () => {
    expect(principalKind('automation:aut_1')).toBe('agent');
    expect(principalUid('automation:aut_1')).toEqual({ type: 'Ancile::Agent', id: 'aut_1' });
    expect(principalUid('agent:default')).toEqual({ type: 'Ancile::Agent', id: 'default' });
  });

  it('is not refused by base.external-read-only when it writes a note in a notebook', async () => {
    const p = await loadCedarEvaluator({ files: await files(), preset: 'balanced' });
    expect(await p.forbids(req('note.write', 'notebook:nbk_1', 'automation:aut_1'))).toEqual({
      forbidden: false,
    });
  });

  it('still treats a name nothing recognises, and outside apps, as external', async () => {
    const p = await loadCedarEvaluator({ files: await files(), preset: 'balanced' });
    for (const who of ['automationx:1', 'stranger', 'mcp:cli_1', 'external:app'])
      expect(await p.forbids(req('note.write', 'notebook:nbk_1', who))).toMatchObject({
        forbidden: true,
        policyId: 'base.external-read-only',
      });
  });

  it('still sends a webhook step to a deliberate yes', async () => {
    const policy = await loadCedarEvaluator({ files: await files(), preset: 'balanced' });
    const d = await decide(
      {
        principal: 'automation:aut_1',
        action: 'net.send',
        resource: 'https://hooks.example/x',
        toolTier: 'gated',
        scope: { workspaceId: 'wsp_1' },
        automation: true,
        args: { url: 'https://hooks.example/x', body: 'hi' },
      },
      { policy, grants: new MemoryPermissionStore(), workspaceRoot: process.cwd() },
    );
    expect(d.outcome).toBe('ask');
    expect(d).toMatchObject({ tier: 'critical' });
  });
});

describe('Test run asks the same question as the real run', () => {
  const subject = (kind: string, config: Record<string, unknown>) => ({
    id: 'aut_1',
    kind,
    title: 'T',
    cron: null,
    enabled: true,
    config: { trigger: { event: 'source_added' }, ...config },
  });
  const note = { notebook_id: 'nbk_1', note_title: 'Source log', text: 'added' };

  it('says no, with the reason, when the gate would refuse', async () => {
    const asked: GateAsk[] = [];
    const r = await testRun(subject('append_note', note), {
      notebookTitle: async () => 'Research',
      preview: async (a) => {
        asked.push(a);
        return { outcome: 'deny', reason: 'A policy blocks this (base.external-read-only).' };
      },
    });
    expect(r.would_run).toBe(false);
    expect(r.steps.map((s) => s.text).join(' ')).toMatch(/base\.external-read-only/);
    expect(asked[0]).toMatchObject({
      action: 'note.write',
      resource: 'notebook:nbk_1',
      automationId: 'aut_1',
      args: { notebook_id: 'nbk_1', title: 'Source log', text: 'added' },
    });
  });

  it('says it would wait for approval when the gate would ask', async () => {
    const r = await testRun(subject('append_note', note), {
      notebookTitle: async () => 'Research',
      preview: async () => ({ outcome: 'ask' }),
    });
    expect(r.would_run).toBe(false);
    expect(r.steps.map((s) => s.text).join(' ')).toMatch(/approval/);
  });

  it('passes when the gate would allow, and changes nothing', async () => {
    const r = await testRun(subject('append_note', note), {
      notebookTitle: async () => 'Research',
      preview: async () => ({ outcome: 'allow' }),
    });
    expect(r.would_run).toBe(true);
    expect(r.changed_nothing).toBe(true);
  });

  it('asks about a webhook on its real address too', async () => {
    const asked: GateAsk[] = [];
    await testRun(subject('webhook', { url: 'https://hooks.example/x', body: 'hi' }), {
      preview: async (a) => {
        asked.push(a);
        return { outcome: 'ask' };
      },
    });
    expect(asked[0]).toMatchObject({ action: 'net.send', resource: 'https://hooks.example/x' });
  });
});
