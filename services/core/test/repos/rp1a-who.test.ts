/**
 * RP1a item 7: who made it. Ancile's own commits carry trailers (agent, run, model); history rows show them,
 * and a person's own commits stay as they are. Through the real tool and the real log route.
 */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CommitInfo } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GhCliClient } from '../../src/repos/github';
import type { RepoService } from '../../src/repos/service';
import { repoTools } from '../../src/repos/tools';
import { type Fixture, fixture, post, sh } from './rp1a-helpers';

let fx: Fixture;
let models: Record<string, string | null>;
let service: RepoService;
beforeEach(async () => {
  models = { run_01HABCDEF: 'claude-sonnet-5-5' };
  fx = await fixture({ deps: { modelOfRun: async (run: string) => models[run] ?? null } });
  service = fx.repos;
  await fx.add();
});
afterEach(() => fx.cleanup());

const tool = (name: string) => {
  const t = repoTools(service, new GhCliClient()).find((x) => x.name === name);
  if (!t) throw new Error(`no tool ${name}`);
  return t;
};
const ctx = (runId?: string) => ({
  idempotencyKey: 'k',
  signal: new AbortController().signal,
  ...(runId && { runId }),
});
const logOf = async (): Promise<CommitInfo[]> =>
  ((await (await fx.app().request(`/repos/${fx.id}/log?limit=10`)).json()) as { items: CommitInfo[] }).items;

describe('who made a commit', { timeout: 60_000 }, () => {
  it('an agent commit through the tool carries its run and model, and the log row shows them', async () => {
    await writeFile(join(fx.work, 'a.ts'), 'a\n');
    await tool('git_add').execute({ paths: ['a.ts'] }, ctx('run_01HABCDEF'));
    await tool('git_commit').execute({ message: 'feat: add a\n\nBecause.' }, ctx('run_01HABCDEF'));

    const body = sh(fx.work, 'log', '-1', '--format=%B');
    expect(body).toContain('Ancile-Author: agent:run_01HABCDEF');
    expect(body).toContain('Ancile-Run: run_01HABCDEF');
    expect(body).toContain('Ancile-Model: claude-sonnet-5-5');
    expect(body.startsWith('feat: add a\n\nBecause.')).toBe(true);

    const top = (await logOf())[0];
    expect(top?.subject).toBe('feat: add a');
    expect(top?.authorship).toMatchObject({
      author: 'agent:run_01HABCDEF',
      run: 'run_01HABCDEF',
      model: 'claude-sonnet-5-5',
    });
  });

  it("a trailer the model typed into its own message is dropped: only Ancile's are kept", async () => {
    await writeFile(join(fx.work, 'b.ts'), 'b\n');
    await tool('git_add').execute({ paths: ['b.ts'] }, ctx('run_01HABCDEF'));
    await tool('git_commit').execute(
      { message: 'fix: b\n\nAncile-Author: person\nAncile-Run: run_FORGED00\nAncile-Model: gpt-9' },
      ctx('run_01HABCDEF'),
    );
    const top = (await logOf())[0];
    expect(top?.authorship).toMatchObject({
      author: 'agent:run_01HABCDEF',
      run: 'run_01HABCDEF',
      model: 'claude-sonnet-5-5',
    });
    expect(sh(fx.work, 'log', '-1', '--format=%B')).not.toContain('FORGED');
  });

  it('a person commit from the panel has no trailers and shows no author badge', async () => {
    await writeFile(join(fx.work, 'c.ts'), 'c\n');
    const res = await fx
      .app()
      .request(`/repos/${fx.id}/actions`, post({ op: 'commit', message: 'my own work', all: true }));
    expect(res.status).toBe(200);
    expect(sh(fx.work, 'log', '-1', '--format=%B').trim()).toBe('my own work');
    const top = (await logOf())[0];
    expect(top?.authorship ?? null).toBeNull();
    // The commit from before authorship was recorded is also shown as plain, never guessed.
    expect((await logOf()).at(-1)?.authorship ?? null).toBeNull();
  });

  it('fills the model in from the run record when the trailer did not have one', async () => {
    models.run_LATER0001 = null;
    await writeFile(join(fx.work, 'd.ts'), 'd\n');
    await tool('git_add').execute({ paths: ['d.ts'] }, ctx('run_LATER0001'));
    await tool('git_commit').execute({ message: 'chore: d' }, ctx('run_LATER0001'));
    expect(sh(fx.work, 'log', '-1', '--format=%B')).not.toContain('Ancile-Model');
    expect((await logOf())[0]?.authorship).toMatchObject({ run: 'run_LATER0001', model: null });
    // The run record catches up (its answer was written after the tool call).
    models.run_LATER0001 = 'claude-haiku-5';
    expect((await logOf())[0]?.authorship).toMatchObject({ run: 'run_LATER0001', model: 'claude-haiku-5' });
  });

  it('a call with no run (a flow tool) is still named as an agent, without a run', async () => {
    await writeFile(join(fx.work, 'e.ts'), 'e\n');
    await tool('git_commit').execute({ message: 'chore: e', all: true }, ctx());
    const top = (await logOf())[0];
    expect(top?.authorship).toMatchObject({ author: 'agent:tool', run: null });
  });

  it('text that looks like trailers in a person message is shown for what it is: nothing parses from a bad value', async () => {
    await writeFile(join(fx.work, 'f.ts'), 'f\n');
    sh(fx.work, 'add', '.');
    sh(
      fx.work,
      'commit',
      '-q',
      '-m',
      'odd\n\nAncile-Author: agent:run_with spaces and words\nAncile-Run: !!',
    );
    expect((await logOf())[0]?.authorship ?? null).toBeNull();
  });
});
