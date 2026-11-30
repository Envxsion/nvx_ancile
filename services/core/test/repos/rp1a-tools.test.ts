/**
 * RP1a: the assistant's tools for merge, undo and compare, through the tool registry's own specs: their tiers,
 * the resource each names, what an approval shows, and that they run the real git.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GhCliClient } from '../../src/repos/github';
import { repoTools } from '../../src/repos/tools';
import { type Fixture, fixture, sh } from './rp1a-helpers';

let fx: Fixture;
beforeEach(async () => {
  fx = await fixture();
  await fx.add();
});
afterEach(() => fx.cleanup());

const tool = (name: string) => {
  const t = repoTools(fx.repos, new GhCliClient()).find((x) => x.name === name);
  if (!t) throw new Error(`no tool ${name}`);
  return t;
};
const ctx = { idempotencyKey: 'k', signal: new AbortController().signal };
const scope = { threadId: null, notebookId: null };

describe('merge and compare as tools', { timeout: 60_000 }, () => {
  it('reads are automatic, local changes ask once, and nothing takes a force flag or free arguments', () => {
    expect(tool('git_compare')).toMatchObject({ tier: 'auto', readOnly: true, action: 'git.compare' });
    expect(tool('git_merge_preview')).toMatchObject({ tier: 'auto', readOnly: true });
    expect(tool('git_merge')).toMatchObject({ tier: 'gated', action: 'git.merge' });
    // Push and force push are still the only ones that need asking every time.
    expect(tool('git_push').tier).toBe('critical');
    expect(tool('git_push_force_with_lease').tier).toBe('critical');
    for (const name of ['git_merge', 'git_merge_preview', 'git_compare']) {
      const props = Object.keys(
        (tool(name).inputSchema as { properties: Record<string, unknown> }).properties,
      );
      expect(props).not.toContain('force');
      expect(props).not.toContain('args');
    }
  });

  it('git_merge names the branch in its resource and shows the conflicts in its approval, then merges', async () => {
    await fx.commit('a.txt', 'base\n', 'base');
    sh(fx.work, 'switch', '-q', '-c', 'side');
    await fx.commit('a.txt', 'side\n', 'side');
    sh(fx.work, 'switch', '-q', 'main');
    await fx.commit('a.txt', 'main\n', 'main');
    const merge = tool('git_merge');
    expect(merge.resource({ branch: 'side' }, scope)).toBe('repo:work/branch/side');
    const preview = (await merge.preview?.({ branch: 'side' }, scope)) as Record<string, unknown>;
    expect(preview).toMatchObject({ merge: 'side into main', conflicts: ['a.txt'], state: 'conflicts' });
    // A model gets the stopped state back, and can abort it.
    const done = (await merge.execute({ branch: 'side' }, ctx)) as { conflicts: string[] };
    expect(done.conflicts).toEqual(['a.txt']);
    expect((await fx.repos.status(fx.id)).operation).toBe('merge');
    expect(merge.resource({ abort: true }, scope)).toBe('repo:work');
    await merge.execute({ abort: true }, ctx);
    expect((await fx.repos.status(fx.id)).operation).toBeNull();
  });

  it('git_compare and git_merge_preview answer from the real repository', async () => {
    sh(fx.work, 'switch', '-q', '-c', 'feature');
    await fx.commit('f.ts', 'f\n', 'feat: f');
    sh(fx.work, 'switch', '-q', 'main');
    const cmp = (await tool('git_compare').execute({ base: 'main', head: 'feature' }, ctx)) as {
      ahead: number;
      files: unknown[];
    };
    expect(cmp.ahead).toBe(1);
    expect(cmp.files).toHaveLength(1);
    expect(await tool('git_merge_preview').execute({ branch: 'feature' }, ctx)).toMatchObject({
      state: 'fast_forward',
    });
  });

  it('git_switch passes the choice about changes through', async () => {
    sh(fx.work, 'branch', 'other');
    await fx.write('README.md', '# Hello\nedited\n');
    await tool('git_switch').execute({ branch: 'other', changes: 'leave' }, ctx);
    expect((await fx.repos.status(fx.id)).files).toEqual([]);
    expect((await fx.repos.leftBehind(fx.id, 'main')).length).toBe(1);
  });
});
