/**
 * RP2b item 7: each thread gets a scratch folder it can always write, covered by undo and cleared by tier.
 * "Always" means reach never stands in its way: a limited project folder or a read only link changes nothing
 * about it (it follows the tier like the rest of the workspace, so it asks only where the workspace asks).
 */
import { mkdirSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { posixOf } from '../../src/permissions/project';
import { mergeLinked } from '../../src/reach/finder';
import { ensureScratch, tidyScratch } from '../../src/reach/scratch';
import { gateIn, PRESETS } from '../redteam/harness';
import { codeOf, type World, world } from './fixture';

let w: World;
afterEach(() => w?.cleanup());

const DAY = 86_400_000;
const ws = () => join(w.root, 'workspace');

describe('the folder', () => {
  it('is made for a thread, inside the shared workspace, and refuses an id that is not a plain id', async () => {
    w = world();
    const dir = await ensureScratch(ws(), 'thr_abc');
    expect(dir).toBe(join(ws(), 'scratch', 'thr_abc'));
    for (const bad of ['../x', 'a/b', '', 'a b', '..'])
      expect(await codeOf(ensureScratch(ws(), bad)), bad).toBe('reach.not_a_folder');
    expect(readdirSync(join(ws(), 'scratch'))).toEqual(['thr_abc']);
  });

  for (const preset of PRESETS) {
    it(`${preset}: reach never blocks it, with a limited project folder and a read only link`, async () => {
      w = world();
      const limited = mergeLinked({ dir: w.app, roots: [join(w.app, 'src')] }, [
        { path: w.payments, mode: 'read' },
      ]);
      const gate = await gateIn(preset, { workspaceRoot: '/workspace', projectFolder: async () => limited });
      const write = (path: string) =>
        gate.check({
          userId: 'u',
          principal: 'agent:default',
          action: 'fs.write',
          resource: `fs:${path}`,
          toolTier: 'gated',
          destructive: false,
          scope: { threadId: 'thr_s', notebookId: 'nb_app', workspaceId: 'w' },
          runId: 'r',
          traceId: 't',
        });
      const inScratch = await write('/workspace/scratch/thr_s/notes.md');
      const inWorkspace = await write('/workspace/notes/n.md');
      // The same answer as a file anywhere else in the workspace, and never the reach floors' ask.
      expect(inScratch.outcome).toBe(inWorkspace.outcome);
      expect(JSON.stringify(inScratch)).not.toMatch(/floor\.(limited_reach|linked_read_only|outside_root)/);
      // An excluded part of the project folder still asks (nothing about scratch opened it).
      // In Auto nobody is asked: the gate declines it with its reason (AZ1). Every other tier asks.
      const excluded = await write(posixOf(join(w.app, 'excluded', 'x.txt')));
      if (preset === 'auto')
        expect(excluded).toMatchObject({ outcome: 'deny', policyId: expect.stringMatching(/^az[.]/) });
      else expect(excluded.outcome).toBe('ask');
    });
  }
});

describe('cleared by tier, after a checkpoint', () => {
  const seed = (id: string, days: number) => {
    const dir = join(ws(), 'scratch', id);
    mkdirSync(dir, { recursive: true });
    const f = join(dir, 'n.md');
    writeFileSync(f, 'x');
    const t = new Date(Date.now() - days * DAY);
    utimesSync(f, t, t);
    utimesSync(dir, t, t);
    return dir;
  };

  it('Manual keeps it, Balanced clears it after 14 days, Auto after 3; the checkpoint comes first', async () => {
    w = world();
    seed('thr_manual', 40);
    seed('thr_balanced_old', 15);
    seed('thr_balanced_new', 10);
    seed('thr_auto_old', 4);
    seed('thr_auto_new', 2);
    const tiers: Record<string, 'manual' | 'balanced' | 'auto'> = {
      thr_manual: 'manual',
      thr_balanced_old: 'balanced',
      thr_balanced_new: 'balanced',
      thr_auto_old: 'auto',
      thr_auto_new: 'auto',
    };
    const order: string[] = [];
    const cleared = await tidyScratch({
      workspaceDir: ws(),
      tierOf: async (id) => tiers[id] ?? 'balanced',
      snapshot: async (a) => void order.push(`snapshot ${a.folder}`),
    });
    expect(cleared.sort()).toEqual(['thr_auto_old', 'thr_balanced_old']);
    expect(readdirSync(join(ws(), 'scratch')).sort()).toEqual([
      'thr_auto_new',
      'thr_balanced_new',
      'thr_manual',
    ]);
    expect(order.length).toBe(2);
    expect(order.every((o) => o.startsWith('snapshot '))).toBe(true);
  });

  it('when the checkpoint cannot be taken, nothing is cleared', async () => {
    w = world();
    seed('thr_old', 60);
    const cleared = await tidyScratch({
      workspaceDir: ws(),
      tierOf: async () => 'auto',
      snapshot: async () => {
        throw new Error('disk full');
      },
    });
    expect(cleared).toEqual([]);
    expect(readdirSync(join(ws(), 'scratch'))).toEqual(['thr_old']);
  });

  it('a folder with a plain id only; anything else in scratch is left alone', async () => {
    w = world();
    mkdirSync(join(ws(), 'scratch', 'not a thread'), { recursive: true });
    expect(
      await tidyScratch({
        workspaceDir: ws(),
        tierOf: async () => 'auto',
        snapshot: async () => undefined,
        now: () => Date.now() + 90 * DAY,
      }),
    ).toEqual([]);
  });
});
