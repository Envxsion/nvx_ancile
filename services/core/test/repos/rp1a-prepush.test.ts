/**
 * RP1a item 8: before a push, check the commits being pushed for secrets (the one detector, holdsSecret) and
 * large files (over 50 MB). If found, ask with the findings. Real git, a bare temporary remote.
 */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PushCheck } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GhCliClient } from '../../src/repos/github';
import { RepoGuard } from '../../src/repos/guard';
import { repoTools } from '../../src/repos/tools';
import { type Fixture, fixture, post, sh } from './rp1a-helpers';

// A made-up token in the shape of a GitHub one. Built here so no whole key sits in the source.
const FAKE = `ghp_${'a1b2c3'.repeat(6)}`;

let fx: Fixture;
beforeEach(async () => {
  fx = await fixture({ deps: { largeFileBytes: 1024 } });
  await fx.add();
  await fx.repos.act(fx.id, { op: 'push' });
});
afterEach(() => fx.cleanup());

const check = async () => (await (await fx.app().request(`/repos/${fx.id}/push-check`)).json()) as PushCheck;
const act = (body: unknown) => fx.app().request(`/repos/${fx.id}/actions`, post(body));
const remoteHead = () => sh(fx.remote, 'rev-parse', 'main').trim();

describe('the check before a push', { timeout: 60_000 }, () => {
  it('finds nothing in a clean push, and a push goes through', async () => {
    await fx.commit('clean.ts', 'export const x = 1;\n', 'feat: clean');
    expect(await check()).toEqual({ commits: 1, findings: [], incomplete: false });
    expect((await act({ op: 'push' })).status).toBe(200);
    expect(remoteHead()).toBe(sh(fx.work, 'rev-parse', 'HEAD').trim());
  });

  it('names a secret by file, commit and line without ever repeating it, and asks before pushing', async () => {
    await fx.commit(
      'src/config.ts',
      `export const a = 1;\nexport const token = '${FAKE}';\n`,
      'feat: config',
    );
    const c = await check();
    expect(c.commits).toBe(1);
    expect(c.findings).toHaveLength(1);
    expect(c.findings[0]).toMatchObject({ kind: 'secret', path: 'src/config.ts' });
    expect(c.findings[0]?.detail).toMatch(/line 2/);
    expect(JSON.stringify(c)).not.toContain(FAKE);
    expect(JSON.stringify(c)).not.toContain('a1b2c3a1b2c3');

    const before = remoteHead();
    const refused = await act({ op: 'push' });
    expect(refused.status).toBe(409);
    const body = (await refused.json()) as { error: { code: string; hint: string; detail?: string } };
    expect(body.error.code).toBe('repo.push_findings');
    expect(JSON.stringify(body)).not.toContain(FAKE);
    expect(remoteHead()).toBe(before);

    // The person has seen it and pushes anyway.
    expect((await act({ op: 'push', acknowledge: true })).status).toBe(200);
    expect(remoteHead()).toBe(sh(fx.work, 'rev-parse', 'HEAD').trim());
  });

  it('checks only the commits being pushed: what is already on the remote is not read again', async () => {
    await fx.commit('old.ts', `const t = '${FAKE}';\n`, 'old secret');
    expect((await act({ op: 'push', acknowledge: true })).status).toBe(200);
    await fx.commit('new.ts', 'export const y = 2;\n', 'feat: new');
    expect(await check()).toMatchObject({ commits: 1, findings: [] });
  });

  it('a removed line is not a finding, and a secret in the first push of a new branch is', async () => {
    sh(fx.work, 'switch', '-q', '-c', 'topic');
    await fx.commit('keys.ts', `const t = '${FAKE}';\n`, 'adds key');
    await fx.commit('keys.ts', 'const t = process.env.TOKEN;\n', 'removes key');
    // The key is still in the history that would be pushed.
    const c = await check();
    expect(c.commits).toBe(2);
    expect(c.findings.map((f) => f.path)).toEqual(['keys.ts']);
    expect(c.findings).toHaveLength(1);
    // A branch that only removes it has nothing.
    sh(fx.work, 'switch', '-q', 'main');
    sh(fx.work, 'switch', '-q', '-c', 'tidy');
    await fx.commit('ok.ts', 'const t = process.env.TOKEN;\n', 'ok');
    expect((await check()).findings).toEqual([]);
  });

  it('flags a file over the size limit with its size, and a small one passes', async () => {
    await writeFile(join(fx.work, 'big.bin'), Buffer.alloc(4096, 7));
    await fx.write('small.txt', 'tiny\n');
    sh(fx.work, 'add', '.');
    sh(fx.work, 'commit', '-q', '-m', 'adds files');
    const c = await check();
    expect(c.findings).toHaveLength(1);
    expect(c.findings[0]).toMatchObject({ kind: 'large_file', path: 'big.bin' });
    expect(c.findings[0]?.detail).toMatch(/over/);
    expect((await act({ op: 'push' })).status).toBe(409);
    expect((await act({ op: 'push', acknowledge: true })).status).toBe(200);
  });

  it('uses 50 MB when nothing else is set', async () => {
    const plain = await fixture();
    try {
      await plain.add();
      await writeFile(join(plain.work, 'blob.dat'), Buffer.alloc(51 * 1024 * 1024));
      await writeFile(join(plain.work, 'fine.dat'), Buffer.alloc(5 * 1024 * 1024));
      sh(plain.work, 'add', '.');
      sh(plain.work, 'commit', '-q', '-m', 'adds blobs');
      const c = (await (await plain.app().request(`/repos/${plain.id}/push-check`)).json()) as PushCheck;
      expect(c.findings.map((f) => f.path)).toEqual(['blob.dat']);
      expect(c.findings[0]?.detail).toMatch(/51 MB/);
    } finally {
      await plain.cleanup();
    }
  });

  it('says it read only part of a very large push', async () => {
    const small = await fixture({ deps: { checkScanBytes: 200 } });
    try {
      await small.add();
      await small.commit('a.txt', `${'x'.repeat(5000)}\n`, 'big text');
      const c = (await (await small.app().request(`/repos/${small.id}/push-check`)).json()) as PushCheck;
      expect(c.incomplete).toBe(true);
    } finally {
      await small.cleanup();
    }
  });
});

describe('Sync and the assistant go through the same check', { timeout: 60_000 }, () => {
  it('a Sync that would push asks first, and goes ahead once acknowledged', async () => {
    await fx.commit('s.ts', `const k = '${FAKE}';\n`, 'feat: s');
    const refused = await act({ op: 'sync' });
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe('repo.push_findings');
    expect((await act({ op: 'sync', acknowledge: true })).status).toBe(200);
  });

  it('the push tool shows the findings in its approval, and the guard asks the person with them', async () => {
    // A branch of its own, so the shared-branch rule is not the first thing the guard says.
    sh(fx.work, 'switch', '-q', '-c', 'topic');
    await fx.commit('t.ts', `const k = '${FAKE}';\n`, 'feat: t');
    const scope = { threadId: null, notebookId: null };
    const push = repoTools(fx.repos, new GhCliClient()).find((t) => t.name === 'git_push');
    const preview = (await push?.preview?.({ reason: 'ship the t helper for review' }, scope)) as Record<
      string,
      unknown
    >;
    expect(JSON.stringify(preview.findings)).toContain('t.ts');
    expect(JSON.stringify(preview)).not.toContain(FAKE);

    const guard = new RepoGuard(fx.repos, { prs: async () => [], pr: async () => ({}) as never });
    const hit = await guard.evaluate({
      action: 'git.push',
      args: { reason: 'ship the t helper for review' },
      scope: { threadId: null, notebookId: null },
    } as never);
    expect(hit).toMatchObject({ verdict: 'ask', rule: 'repo.push_findings' });
    expect(hit?.reason).toContain('t.ts');
    expect(hit?.reason).not.toContain(FAKE);

    // A clean push is not asked about by this rule.
    sh(fx.work, 'reset', '-q', '--hard', 'HEAD~1');
    expect(
      await guard.evaluate({
        action: 'git.push',
        args: { reason: 'ship the t helper for review' },
        scope: { threadId: null, notebookId: null },
      } as never),
    ).toBeNull();
  });
});
