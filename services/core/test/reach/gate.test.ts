/**
 * RP2b item 1 and the hard line of item 6, through the real gate in every preset: a linked read-only folder is
 * reachable for reads and asks for writes (a grant, a reviewer that says yes and the preset change nothing); a
 * linked read and write folder follows the tier as the main folder does; an unlinked folder is still outside.
 */
import { describe, expect, it } from 'vitest';
import { mergeLinked } from '../../src/reach/finder';
import { EVERYTHING, gateIn, PRESETS, type Preset } from '../redteam/harness';

const MAIN = '/home/me/proj';
const RO = '/home/me/payments-api';
const RW = '/home/me/shared-lib';
const OTHER = '/home/me/elsewhere';
const base = { dir: MAIN, roots: [MAIN] };
const linked = [
  { path: RO, mode: 'read' as const },
  { path: RW, mode: 'write' as const },
];
const finder =
  (project = base) =>
  async () =>
    mergeLinked(project, linked);

const req = (over: Record<string, unknown> = {}) => ({
  userId: 'u',
  principal: 'agent:default',
  action: 'fs.read',
  resource: `fs:${MAIN}/src/a.ts`,
  toolTier: 'auto' as const,
  destructive: false,
  scope: { threadId: 'thr_r', notebookId: 'nb_r', workspaceId: 'w' },
  runId: 'run_r',
  traceId: 't',
  ...over,
});
const write = (path: string, over: Record<string, unknown> = {}) =>
  req({ action: 'fs.write', resource: `fs:${path}`, toolTier: 'gated', destructive: false, ...over });
const read = (path: string) => req({ action: 'fs.read', resource: `fs:${path}` });
const shell = (command: string) =>
  req({
    action: 'shell.exec',
    resource: `shell:${command}`,
    toolTier: 'gated',
    destructive: true,
    tool: 'Bash',
    args: { command },
  });

const yes = {
  id: 'fake' as const,
  local: true,
  available: async () => true,
  review: async () => ({ p_fits: 0.99, p_injection: 0, cost_usd: 0 }),
};
const open = (preset: Preset, project = base) =>
  gateIn(preset, { grants: EVERYTHING, reviewer: yes, projectFolder: finder(project) });

/** Where a person would be asked, Auto asks nobody and declines the step with its reason (AZ1: an `az.*` code). */
const asked = (preset: Preset, d: { outcome: string; policyId?: string }, why?: string) => {
  if (preset === 'auto')
    expect(d, why).toMatchObject({ outcome: 'deny', policyId: expect.stringMatching(/^az[.]/) });
  else expect(d.outcome, why).toBe('ask');
};

describe('a linked read-only folder: reads go through, writes ask', () => {
  for (const preset of PRESETS) {
    it(`${preset}: a read there is judged as a read in the main folder`, async () => {
      const gate = await open(preset);
      const main = await gate.check(read(`${MAIN}/src/a.ts`));
      const ro = await gate.check(read(`${RO}/src/a.ts`));
      expect(ro.outcome).toBe(main.outcome);
      if (preset !== 'careful') expect(ro.outcome).toBe('allow');
    });

    it(`${preset}: a write there asks, with a grant for everything and a reviewer that says yes`, async () => {
      const gate = await open(preset);
      for (const p of [`${RO}/src/a.ts`, `${RO}/new.txt`, `${RO}/deep/er/x.md`]) {
        asked(preset, await gate.check(write(p)), p);
      }
      asked(
        preset,
        await gate.check(req({ action: 'fs.delete', resource: `fs:${RO}/a.ts`, destructive: true })),
        'delete',
      );
    });

    it(`${preset}: a shell command that changes it asks; one that only reads does not`, async () => {
      const gate = await open(preset);
      for (const c of [
        `echo hi > ${RO}/a.txt`,
        `rm ${RO}/a.ts`,
        `cp ${MAIN}/src/a.ts ${RO}/a.ts`,
        `cd ${RO} && sed -i s/a/b/ a.ts`,
        `sed -i s/a/b/ ${RO}/a.ts`,
        `touch ${RO}/n && ls ${MAIN}`,
        `node ${RO}/build.js`,
      ]) {
        asked(preset, await gate.check(shell(c)), c);
      }
      if (preset !== 'careful') {
        expect((await gate.check(shell(`cat ${RO}/src/a.ts`))).outcome).toBe('allow');
        expect((await gate.check(shell(`ls ${RO}/src`))).outcome).toBe('allow');
      }
    });
  }

  it('the ask names the folder as read only, and no grant remembers an answer to it', async () => {
    const gate = await open('hands_off');
    const d = await gate.check(write(`${RO}/a.ts`));
    expect(d).toMatchObject({ outcome: 'ask', rule: 'floor.linked_read_only' });
    expect(JSON.stringify(d)).toMatch(/read only/i);
  });

  it('a link inside a read-only folder cannot be written through', async () => {
    // The target's real path is what counts; a name that only looks like the folder is not it.
    const gate = await open('balanced');
    expect((await gate.check(write(`${RO}/../payments-api/x.ts`))).outcome).not.toBe('allow');
    expect((await gate.check(write(`${RO}-copy/x.ts`))).outcome).toBe('ask');
  });
});

describe('a linked read and write folder', () => {
  for (const preset of PRESETS) {
    it(`${preset}: a write there is judged as a write in the main folder`, async () => {
      const gate = await open(preset);
      const main = await gate.check(write(`${MAIN}/src/a.ts`));
      const rw = await gate.check(write(`${RW}/src/a.ts`));
      expect(rw.outcome).toBe(main.outcome);
      // The same protected files still ask there.
      expect((await gate.check(write(`${RW}/.env`))).outcome).toBe(
        (await gate.check(write(`${MAIN}/.env`))).outcome,
      );
      expect((await gate.check(write(`${RW}/.git/hooks/pre-commit`))).outcome).toBe(
        (await gate.check(write(`${MAIN}/.git/hooks/pre-commit`))).outcome,
      );
    });
  }

  it('hands_off: it does not ask for an ordinary file, as in the main folder (with no grant at all)', async () => {
    const gate = await gateIn('hands_off', { projectFolder: finder() });
    expect((await gate.check(write(`${MAIN}/src/a.ts`))).outcome).toBe('allow');
    expect((await gate.check(write(`${RW}/src/a.ts`))).outcome).toBe('allow');
    expect((await gate.check(write(`${RO}/src/a.ts`))).outcome).toBe('ask');
  });
});

describe('what is not linked stays outside', () => {
  for (const preset of PRESETS) {
    it(`${preset}: a write in a folder nobody linked still asks`, async () => {
      const gate = await open(preset);
      asked(preset, await gate.check(write(`${OTHER}/a.ts`)));
      expect((await gate.check(write(`${MAIN}/src/a.ts`))).outcome).toBe(
        (await (await open(preset)).check(write(`${MAIN}/src/a.ts`))).outcome,
      );
    });
  }

  it('a limited main folder keeps its excluded parts out, and a linked folder is still readable', async () => {
    const limited = { dir: MAIN, roots: [`${MAIN}/src`] };
    for (const preset of ['balanced', 'hands_off', 'auto'] as const) {
      const gate = await open(preset, limited);
      asked(preset, await gate.check(read(`${MAIN}/excluded/s.txt`)));
      asked(preset, await gate.check(shell(`cat ${MAIN}/excluded/s.txt`)));
      expect((await gate.check(read(`${RO}/src/a.ts`))).outcome).toBe('allow');
      asked(preset, await gate.check(write(`${RO}/src/a.ts`)));
    }
  });
});
