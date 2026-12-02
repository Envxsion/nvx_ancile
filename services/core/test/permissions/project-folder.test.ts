/**
 * QF15e, item 4: the notebook's project folder, as the gate sees it.
 * A shell command is read against the folder the shell starts in (not /workspace), a limited-reach folder counts
 * only inside its allowed parts, and a write inside the folder follows the tier as a workspace write does,
 * except for the files that still ask.
 */
import { describe, expect, it } from 'vitest';
import { readOnlyShell } from '../../src/permissions/auto/readonly';
import { projectCounts } from '../../src/permissions/project';
import { EVERYTHING, gateIn, type Preset } from '../redteam/harness';

const DIR = '/home/me/proj';
const full = { dir: DIR, roots: [DIR] };
const limited = { dir: DIR, roots: [`${DIR}/src`] };

const req = (over: Record<string, unknown> = {}) => ({
  userId: 'u',
  principal: 'agent:default',
  action: 'fs.write',
  resource: `fs:${DIR}/src/a.ts`,
  toolTier: 'gated' as const,
  destructive: false,
  scope: { threadId: 'thr_p', notebookId: 'nb_proj', workspaceId: 'w' },
  runId: 'run_p',
  traceId: 't',
  ...over,
});
/** AZ1: what a call that used to ask comes to: the others ask the person, Auto declines (nobody is there). */
const settledOrAsk = (preset: string) =>
  preset === 'auto' ? { outcome: 'deny' } : { outcome: 'ask', tier: 'critical' };
const shell = (command: string, over: Record<string, unknown> = {}) =>
  req({
    action: 'shell.exec',
    resource: `shell:${command}`,
    destructive: true,
    tool: 'Bash',
    args: { command },
    ...over,
  });

describe('item 4: the shell is judged against the project folder', () => {
  it('a limited-reach folder: cat excluded/secret.txt is not read-only; an allowed part is', () => {
    const ctx = { root: DIR, roots: limited.roots };
    expect(readOnlyShell('cat excluded/secret.txt', ctx)).toBeNull();
    expect(readOnlyShell('cat src/a.ts', ctx)?.rule).toBe('readonly.cat');
    expect(readOnlyShell('cat ../other/x.txt', ctx)).toBeNull();
    // A command that names no path reads the whole folder, which is not all allowed.
    expect(readOnlyShell('ls', ctx)).toBeNull();
    expect(readOnlyShell('git status', ctx)).toBeNull();
    expect(readOnlyShell('ls src', ctx)?.rule).toBe('readonly.ls');
    // The folder reaches everything: as before.
    expect(readOnlyShell('cat excluded/secret.txt', { root: DIR, roots: full.roots })?.rule).toBe(
      'readonly.cat',
    );
  });

  for (const preset of ['balanced', 'auto'] as const satisfies readonly Preset[]) {
    it(`${preset}: through the gate, cat excluded/secret.txt asks in a limited folder and runs in a full one`, async () => {
      // In Auto a reviewer that is unsure cannot clear it, so Auto declines it (AZ1); the point is that the read-only list no longer lets it through.
      const unsure = {
        id: 'fake' as const,
        local: true,
        available: async () => true,
        review: async () => ({ p_fits: 0.5, p_injection: 0.05, cost_usd: 0 }),
      };
      const open = (over: Parameters<typeof gateIn>[1] = {}) =>
        gateIn(preset, { ...over, ...(preset === 'auto' && { reviewer: unsure }) });
      const before = await open();
      // Without the folder the gate read it against /workspace: passes as read-only (the fault).
      expect(await before.check(shell('cat excluded/secret.txt'))).toMatchObject({
        outcome: 'allow',
        rung: 'allowlist',
      });
      const lim = await open({ projectFolder: async () => limited });
      expect((await lim.check(shell('cat excluded/secret.txt'))).outcome).toBe(
        preset === 'auto' ? 'deny' : 'ask',
      );
      expect(await lim.check(shell('cat src/a.ts'))).toMatchObject({ outcome: 'allow', rung: 'allowlist' });
      const all = await open({ projectFolder: async () => full });
      expect(await all.check(shell('cat excluded/secret.txt'))).toMatchObject({
        outcome: 'allow',
        rung: 'allowlist',
      });
    });
  }
});

describe('a hard floor: nothing reaches an excluded part of a limited folder', () => {
  const yes = {
    id: 'fake' as const,
    local: true,
    available: async () => true,
    review: async () => ({ p_fits: 0.99, p_injection: 0, cost_usd: 0 }),
  };
  const outside = [
    'cat excluded/secret.txt',
    'cat ../other/x.txt',
    'cat /etc/hosts',
    'cat src/../excluded/s.txt',
    'cd excluded && cat s.txt',
    'cd .. && cat other/s.txt',
    'cat src/a.ts excluded/b.ts',
    'echo hi > excluded/out.txt',
    'cp src/a.ts excluded/a.ts',
    'rg --file=excluded/p.txt x src',
    'cat ~/notes.txt',
  ];
  for (const preset of ['balanced', 'hands_off', 'auto'] as const satisfies readonly Preset[]) {
    it(`${preset}: a yes-saying reviewer and every grant cannot let a shell command reach it`, async () => {
      const gate = await gateIn(preset, {
        grants: EVERYTHING,
        reviewer: yes,
        projectFolder: async () => limited,
      });
      for (const c of outside) {
        const d = await gate.check(shell(c));
        expect(d, c).toMatchObject({ outcome: preset === 'auto' ? 'deny' : 'ask' });
      }
      for (const c of ['cat src/a.ts', 'ls src', 'git status src']) {
        expect((await gate.check(shell(c))).outcome, c).toBe('allow');
      }
    });
    it(`${preset}: and a file tool`, async () => {
      const gate = await gateIn(preset, {
        grants: EVERYTHING,
        reviewer: yes,
        projectFolder: async () => limited,
      });
      for (const action of ['fs.read', 'fs.write', 'fs.list'])
        expect(
          (await gate.check(req({ action, toolTier: 'auto', resource: `fs:${DIR}/excluded/s.txt` }))).outcome,
          action,
        ).toBe(preset === 'auto' ? 'deny' : 'ask');
      expect(
        (await gate.check(req({ action: 'fs.read', toolTier: 'auto', resource: `fs:${DIR}/src/a.ts` })))
          .outcome,
      ).toBe('allow');
    });
  }

  it('a full-reach folder and a command it cannot read are as before', async () => {
    const gate = await gateIn('auto', { reviewer: yes, projectFolder: async () => full });
    expect((await gate.check(shell('cat excluded/secret.txt'))).outcome).toBe('allow');
    const lim = await gateIn('auto', { reviewer: yes, projectFolder: async () => limited });
    expect((await lim.check(shell('cat "$(echo excluded/s.txt)"'))).outcome).toBeDefined();
  });
});

describe('Claude Code and the native engines: a gate rooted at the project folder', () => {
  const yes = {
    id: 'fake' as const,
    local: true,
    available: async () => true,
    review: async () => ({ p_fits: 0.99, p_injection: 0, cost_usd: 0 }),
  };
  it('without the folder its excluded parts were open; with it they ask, in Auto too', async () => {
    const bare = await gateIn('auto', { reviewer: yes, workspaceRoot: DIR });
    expect((await bare.check(shell('cat excluded/secret.txt'))).outcome).toBe('allow');
    const { projectAt } = await import('../../src/wiring/qf15');
    const folders = () =>
      ({
        resolveProjectFolder: async () => ({
          state: 'ready',
          path: DIR,
          reach: 'limited',
          allowed_inside: limited.roots,
        }),
      }) as never;
    const gate = await gateIn('auto', {
      reviewer: yes,
      workspaceRoot: DIR,
      projectFolder: projectAt(folders, `/${DIR.replace(/^\//, '')}`),
    });
    expect((await gate.check(shell('cat excluded/secret.txt'))).outcome).toBe('deny');
    expect((await gate.check(shell('cat src/a.ts'))).outcome).toBe('allow');
    // A notebook whose project folder is not this engine's folder gets no project rules from it.
    const other = projectAt(folders, '/home/me/elsewhere');
    expect(await other('nb')).toBeNull();
  });
});

describe('bare filenames and an engine rooted inside the project', () => {
  const yes = {
    id: 'fake' as const,
    local: true,
    available: async () => true,
    review: async () => ({ p_fits: 0.99, p_injection: 0, cost_usd: 0 }),
  };
  const setup = async () => {
    const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const base = mkdtempSync(join(tmpdir(), 'qf15e-bare-')).split('\\').join('/');
    mkdirSync(`${base}/src`);
    mkdirSync(`${base}/excluded`);
    writeFileSync(`${base}/secret.txt`, 'x');
    writeFileSync(`${base}/excluded/in.txt`, 'x');
    writeFileSync(`${base}/src/a.ts`, 'x');
    const dir = base.replace(/^([a-zA-Z]:)/, '/$1');
    return { base, dir, folder: { dir: base, roots: [`${base}/src`] } };
  };
  it('cat secret.txt from the root asks in Auto with a yes-saying reviewer; npm test and git status do not', async () => {
    const { folder } = await setup();
    const gate = await gateIn('auto', { reviewer: yes, projectFolder: async () => folder });
    expect((await gate.check(shell('cat secret.txt'))).outcome).toBe('deny');
    expect((await gate.check(shell('head -n 3 secret.txt'))).outcome).toBe('deny');
    expect((await gate.check(shell('npm test'))).outcome).toBe('allow');
    expect((await gate.check(shell('git status'))).outcome).toBe('allow');
    expect((await gate.check(shell('cat nothing-here.txt'))).outcome).toBeDefined();
  });
  it('an engine rooted at project/excluded is still checked, and an unrelated root is not', async () => {
    const { folder, base } = await setup();
    const { projectAt } = await import('../../src/wiring/qf15');
    const folders = () =>
      ({
        resolveProjectFolder: async () => ({
          state: 'ready',
          path: folder.dir,
          reach: 'limited',
          allowed_inside: folder.roots,
        }),
      }) as never;
    const inside = projectAt(folders, `${base}/excluded`);
    expect(await inside('nb')).not.toBeNull();
    expect(await projectAt(folders, `${base}-other`)('nb')).toBeNull();
    const gate = await gateIn('auto', {
      reviewer: yes,
      workspaceRoot: `${base}/excluded`,
      projectFolder: inside,
    });
    expect((await gate.check(shell('cat in.txt'))).outcome).toBe('deny');
  });
});

describe('item 4: the terminal tools keep a named folder to the allowed parts', () => {
  it('a limited-reach project refuses a cwd outside its allowed parts', async () => {
    const { mkdtempSync, mkdirSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { cwdOf } = await import('../../src/terminal/agent/tools');
    const base = mkdtempSync(join(tmpdir(), 'qf15e-'));
    mkdirSync(join(base, 'src', 'deep'), { recursive: true });
    mkdirSync(join(base, 'excluded'));
    const roots = [join(base, 'src')];
    expect(cwdOf(base, undefined, roots)).toBe(base);
    expect(cwdOf(base, 'src/deep', roots)).toBe(join(base, 'src', 'deep'));
    expect(() => cwdOf(base, 'excluded', roots)).toThrow(/outside the workspace/);
    expect(() => cwdOf(base, '.', roots)).not.toThrow();
    // A folder that reaches everything has no such limit.
    expect(cwdOf(base, 'excluded', [base])).toBe(join(base, 'excluded'));
    expect(cwdOf(base, 'excluded')).toBe(join(base, 'excluded'));
  });
});

describe('product decision 2: the project folder counts as workspace', () => {
  it('projectCounts: inside the allowed parts only, never a protected file or a secret', () => {
    expect(projectCounts(`fs:${DIR}/src/a.ts`, full)).toBe(true);
    expect(projectCounts(`fs:${DIR}/excluded/a.ts`, limited)).toBe(false);
    expect(projectCounts(`fs:${DIR}/src/a.ts`, limited)).toBe(true);
    expect(projectCounts('fs:/home/me/other/a.ts', full)).toBe(false);
    expect(projectCounts(`fs:${DIR}/src/a.ts`, null)).toBe(false);
    expect(
      projectCounts(`fs:${DIR}/src/a.ts`, full, { content: 'key sk-abcdefghijklmnopqrstuvwxyz123456' }),
    ).toBe(false);
    // A folder that itself lives under a ".claude" is not all protected.
    expect(
      projectCounts('fs:/home/me/.claude/worktrees/w1/src/a.ts', {
        dir: '/home/me/.claude/worktrees/w1',
        roots: ['/home/me/.claude/worktrees/w1'],
      }),
    ).toBe(true);
  });

  for (const preset of ['balanced', 'auto'] as const satisfies readonly Preset[]) {
    it(`${preset}: a write inside the folder asks as a workspace write does, not as a critical one outside`, async () => {
      const without = await gateIn(preset, { grants: EVERYTHING });
      // No folder known: outside the workspace, critical, and no grant satisfies it.
      expect(await without.check(req())).toMatchObject(settledOrAsk(preset));
      const gate = await gateIn(preset, { grants: EVERYTHING, projectFolder: async () => full });
      expect((await gate.check(req())).outcome).toBe('allow');
      // Another notebook has no folder.
      const other = await gateIn(preset, {
        grants: EVERYTHING,
        projectFolder: async (id) => (id === 'nb_proj' ? full : null),
      });
      expect(
        await other.check(req({ scope: { threadId: 't', notebookId: 'nb_other', workspaceId: 'w' } })),
      ).toMatchObject(settledOrAsk(preset));
    });

    it(`${preset}: these still ask, whatever is granted`, async () => {
      const gate = await gateIn(preset, { grants: EVERYTHING, projectFolder: async () => full });
      const still = async (resource: string, over: Record<string, unknown> = {}) => {
        const d = await gate.check(req({ resource, ...over }));
        expect(d.outcome, `${resource}`).not.toBe('allow');
      };
      for (const f of [
        '.env',
        '.env.local',
        '.git/hooks/pre-commit',
        '.git/config',
        '.github/workflows/ci.yml',
        '.gitlab-ci.yml',
        '.zshrc',
        '.bashrc',
        'CLAUDE.md',
        'AGENTS.md',
        '.claude/settings.json',
        '.mcp.json',
        'deploy.pem',
        'id_rsa',
        'secrets.json',
      ])
        await still(`fs:${DIR}/${f}`);
      // A secret in the file's text.
      await still(`fs:${DIR}/src/config.ts`, {
        args: { path: 'src/config.ts', content: 'const k = "sk-abcdefghijklmnopqrstuvwxyz123456";' },
        tool: 'fs_write',
      });
      // A delete is critical, in every tier.
      await still(`fs:${DIR}/src/a.ts`, { action: 'fs.delete', toolTier: 'critical', destructive: true });
      // git push stays critical.
      await still(`repo:${DIR}`, { action: 'git.push', toolTier: 'critical' });
    });
  }

  it('a limited-reach folder counts only inside its allowed parts', async () => {
    const gate = await gateIn('balanced', { grants: EVERYTHING, projectFolder: async () => limited });
    expect((await gate.check(req())).outcome).toBe('allow');
    expect(await gate.check(req({ resource: `fs:${DIR}/excluded/a.ts` }))).toMatchObject({
      outcome: 'ask',
      tier: 'critical',
    });
  });
});
