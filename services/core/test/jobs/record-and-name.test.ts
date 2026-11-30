/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: a job's choice is recorded, undone and used (SK1)
 *  Ref      |  SK1 · ST1 §5.2
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A change to a job's model goes through the held-setting
 *           |  recorder (who, where, old and new) and can be undone;
 *           |  the Thread titles job names a new thread with the model
 *           |  chosen, and leaves the first words alone otherwise.
 *  How      |  The held-settings test app (support/held.ts) with the
 *           |  real /models/jobs routes over stand-ins; the namer over
 *           |  a fake gateway and an in-memory thread record.
 * ------------------------------------------------------------------
 */

import { resolve } from 'node:path';
import type { DecisionStatus, FactcheckWebStatus } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { jobRoutes } from '../../src/jobs/routes';
import { JobModels } from '../../src/jobs/store';
import { MemorySettings } from '../../src/settings';
import { cleanTitle, threadNamer } from '../../src/threads/title';
import { heldApp } from '../support/held';
import { SCRIPT } from '../support/local';

describe('a change to a job’s model', () => {
  const app = () =>
    heldApp({
      routes: (fakes) => [
        jobRoutes({
          store: fakes.jobsStore,
          registry: {
            jobPick: () => ({ model: null, tier: null, degraded: [] }),
            readyChat: () => [],
            tierOf: () => 'fast',
            get: () => undefined,
          },
          evidence: () => null,
          decisions: { status: async () => ({ routes: [] }) as unknown as DecisionStatus },
          web: { describe: async () => ({ routes: [] }) as unknown as FactcheckWebStatus },
        }),
      ],
    });

  it('is recorded with who made it and both values, and Undo puts the old choice back', async () => {
    const { call, changes, fakes } = app();
    const put = await call('PUT', '/models/jobs/memory', { value: 'tier:best' });
    expect(put.status).toBe(200);
    expect(fakes.jobsStore.value('memory')).toBe('tier:best');
    const [change] = await changes();
    expect(change).toMatchObject({
      setting: 'models.job.memory',
      author: { kind: 'you' },
      from: 'auto',
      to: 'tier:best',
    });
    const undone = await call('POST', `/settings/changes/${change?.id}/undo`);
    expect(undone.status).toBe(200);
    expect(fakes.jobsStore.value('memory')).toBe('auto');
  });

  it('records nothing for a choice the job does not take, and changes nothing', async () => {
    const { call, changes, fakes } = app();
    const put = await call('PUT', '/models/jobs/factcheck', { value: 'route:google' });
    expect(put.status).toBe(422);
    expect((put.body as { error: { code: string } }).error.code).toBe('jobs.bad_choice');
    expect(fakes.jobsStore.value('factcheck')).toBe('auto');
    expect(await changes()).toHaveLength(0);
  });

  it('is the paired browser’s alone: a script or an agent with the key is refused, since it decides which provider sees your text', async () => {
    const { call, changes, fakes } = app();
    const put = await call('PUT', '/models/jobs/titles', { value: 'tier:fast' }, SCRIPT);
    expect(put.status).toBe(403);
    expect(fakes.jobsStore.value('titles')).toBe('auto');
    expect(await changes()).toHaveLength(0);
  });
});

describe('cleanTitle', () => {
  it('keeps one short line without quotes or a full stop', () => {
    expect(cleanTitle('"Grant budget for the 2027 trial."')).toBe('Grant budget for the 2027 trial');
    expect(cleanTitle('  Two\nlines  here ')).toBe('Two lines here');
    expect(cleanTitle('x'.repeat(80))?.length).toBe(58);
    expect(cleanTitle('  ...  ')).toBeNull();
  });
});

describe('the Thread titles job', () => {
  interface Fake {
    title: string;
    title_source: 'auto' | 'user';
  }
  function setup(
    opts: { reply?: string; classSeen?: string[]; renameDuring?: boolean; switchOn?: boolean } = {},
  ) {
    const state: Fake = { title: 'New thread', title_source: 'auto' };
    const patches: { title?: string }[] = [];
    const classes: string[] = opts.classSeen ?? [];
    const jobs = new JobModels(new MemorySettings());
    const repo = {
      messages: async () => [
        { id: 'm1', parts: [{ type: 'text', text: 'Help me plan the grant budget for the 2027 trial' }] },
      ],
      getThread: async () => ({ ...state }),
      patchThread: async (_id: string, p: { title?: string }) => {
        patches.push(p);
        if (p.title) state.title = p.title;
        return undefined;
      },
    };
    const gateway = {
      async *stream() {
        if (opts.renameDuring) {
          state.title = 'My own name';
          state.title_source = 'user';
        }
        yield { type: 'model', modelId: 'box/haiku' };
        yield {
          type: 'chunk',
          chunk: { type: 'text', delta: opts.reply ?? '{"title":"Grant budget for the 2027 trial."}' },
        };
        yield { type: 'chunk', chunk: { type: 'finish', usage: { inputTokens: 10, outputTokens: 8 } } };
      },
    };
    const registry = {
      chain: (tc: string) => {
        classes.push(tc);
        return [{ id: 'box/haiku' }];
      },
    };
    const namer = threadNamer({
      gateway: gateway as never,
      registry: registry as never,
      // An open thread: its title may be written by any model (a private one is held in privacy/helper-private).
      scopes: { effective: async () => ({ private: false, scope: { data_leaves_machine: true } }) as never },
      promptsDir: resolve(__dirname, '../../../../prompts'),
      repo: repo as never,
      jobs,
      switches: { on: () => opts.switchOn !== false } as never,
    });
    const thread = { id: 'thr_1', title: 'New thread', title_source: 'auto' } as never;
    return { jobs, namer, thread, patches, classes, state };
  }

  it('does nothing while it is Automatic: the first words stay and no model is asked', async () => {
    const t = setup();
    await t.namer(t.thread, 'm1');
    expect(t.classes).toEqual([]);
    expect(t.patches).toEqual([]);
  });

  it('asks the titles class and keeps the title the model wrote, once a model is chosen', async () => {
    const t = setup();
    await t.jobs.set('titles', 'tier:fast');
    await t.namer(t.thread, 'm1');
    expect(t.classes).toEqual(['utility.title']);
    expect(t.patches).toEqual([{ title: 'Grant budget for the 2027 trial' }]);
  });

  it('leaves the first words when the model gives nothing usable', async () => {
    const t = setup({ reply: 'sorry, no' });
    await t.jobs.set('titles', 'tier:fast');
    await t.namer(t.thread, 'm1');
    expect(t.patches).toEqual([]);
  });

  it('never replaces a name the person typed, even one typed while the model was writing', async () => {
    const t = setup({ renameDuring: true });
    await t.jobs.set('titles', 'tier:fast');
    await t.namer(t.thread, 'm1');
    expect(t.patches).toEqual([]);
    expect(t.state.title).toBe('My own name');
  });

  it('stays quiet when "Name new threads" is off, and for a thread that already has a name', async () => {
    const off = setup({ switchOn: false });
    await off.jobs.set('titles', 'tier:fast');
    await off.namer(off.thread, 'm1');
    expect(off.classes).toEqual([]);
    const named = setup();
    await named.jobs.set('titles', 'tier:fast');
    await named.namer({ id: 'thr_1', title: 'Earlier chat', title_source: 'auto' } as never, 'm1');
    expect(named.classes).toEqual([]);
  });
});
