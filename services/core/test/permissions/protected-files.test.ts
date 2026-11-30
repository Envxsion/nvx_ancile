/**
 * GH1b (review A6; findings P3, P6, T5). One protected-file list, in both forms, and the "runs later" ask
 * extended to the files it missed. Through the real entry points: a real gate in every preset (`gateIn`) for
 * the protected list, `supplyFloors` (what outbound.ts calls after every policy) for the write asks, and
 * `projectCounts` for a project folder. Made-up paths only.
 */
import { describe, expect, it } from 'vitest';
import { PROTECTED } from '../../src/permissions/auto/floors';
import { PROJECT_PROTECTED, projectCounts } from '../../src/permissions/project';
import { PROJECT_PROTECTED_FILES, PROTECTED_FILES } from '../../src/permissions/protected';
import { configureSelfTargets } from '../../src/permissions/selfguard';
import { supplyFloors } from '../../src/permissions/supply';
import { EVERYTHING, gateIn, PRESETS } from '../redteam/harness';

const req = (over: Record<string, unknown>) =>
  ({
    userId: 'u',
    principal: 'agent:default',
    action: 'fs.write',
    resource: 'fs:/workspace/a.txt',
    toolTier: 'gated' as const,
    destructive: false,
    scope: { threadId: 'th1', notebookId: null, workspaceId: 'w' },
    runId: 'run1',
    traceId: 't',
    ...over,
  }) as never;

/** Files that hold a key: the names that were on one list only before (P3 drift), plus the new ones. */
const SECRET_FILES = [
  '/workspace/.aws/config',
  '/workspace/.kube/kubeconfig',
  '/workspace/.gnupg/pubring.kbx',
  '/workspace/keys/release.keystore',
  '/workspace/keys/app.jks',
  '/workspace/conf/credentials.json',
  '/workspace/conf/secrets.yaml',
  '/workspace/.pgpass',
  '/workspace/.my.cnf',
  '/workspace/.yarnrc.yml',
  '/workspace/.env.production',
  '/workspace/.envrc',
  '/workspace/.ssh/known_hosts',
  '/workspace/id_ed25519.pub',
];

describe('one protected-file list, both forms', () => {
  it('the old names are the one list', () => {
    expect(PROTECTED).toBe(PROTECTED_FILES);
    expect(PROJECT_PROTECTED).toBe(PROJECT_PROTECTED_FILES);
  });

  it('every secret holder is protected in both forms (no drift)', () => {
    for (const p of SECRET_FILES) {
      expect(PROTECTED.test(p), `word form: ${p}`).toBe(true);
      expect(PROJECT_PROTECTED.test(p.replace('/workspace/', '')), `path form: ${p}`).toBe(true);
    }
  });

  it('ordinary files and words are not', () => {
    for (const p of [
      '/workspace/src/index.ts',
      '/workspace/README.md',
      '/workspace/docs/secrets-policy.md',
      '/workspace/.git/HEAD',
    ])
      expect(PROTECTED.test(p), p).toBe(false);
    // The word form must not read a verb or a noun as a file: `kubectl get secrets` is a read of a cluster.
    expect(PROTECTED.test('kubectl get secrets -n prod')).toBe(false);
    expect(PROTECTED.test('git credential-manager version')).toBe(false);
    for (const p of ['src/index.ts', 'package.json', 'docs/notes.md'])
      expect(PROJECT_PROTECTED.test(p), p).toBe(false);
  });

  it('a write to one is refused by the floor in every preset, grants or not', async () => {
    for (const preset of PRESETS) {
      const gate = await gateIn(preset, { grants: EVERYTHING });
      for (const p of SECRET_FILES) {
        const d = await gate.check(req({ resource: `fs:${p}` }));
        expect(d, `${preset}: ${p}`).toMatchObject({
          outcome: 'deny',
          via: 'floor',
          policyId: 'floor.protected_path',
        });
      }
      const ok = await gate.check(req({ resource: 'fs:/workspace/src/index.ts' }));
      expect(ok.outcome, `${preset}: an ordinary write`).toBe('allow');
    }
  });

  it('a project folder never counts one as the workspace', () => {
    const project = { roots: ['/C:/proj'] } as never;
    for (const p of [
      '.aws/config',
      'conf/secrets.yaml',
      'keys/app.jks',
      '.github/workflows/ci.yml',
      'CLAUDE.md',
    ])
      expect(projectCounts(`fs:/C:/proj/${p}`, project), p).toBe(false);
    expect(projectCounts('fs:/C:/proj/src/a.ts', project)).toBe(true);
  });
});

describe('floor.runs_later covers the files it missed (P6)', () => {
  const write = (path: string, args: unknown = { content: 'x' }) =>
    supplyFloors({ action: 'fs.write', resource: `fs:/w/${path}`, tool: 'Write', args, root: '/w' });
  const rules = async (path: string, args?: unknown) => (await write(path, args)).map((h) => h.rule);

  it.each([
    '.vscode/tasks.json',
    '.vscode/settings.json',
    '.devcontainer/devcontainer.json',
    'docker-compose.yml',
    'compose.yaml',
    'Makefile',
    'justfile',
    'conftest.py',
    'vitest.config.ts',
    'jest.config.mjs',
    'pyproject.toml',
    'setup.py',
    '.npmrc',
    '.pnpmfile.cjs',
    'packages/ui/vitest.config.mts',
  ])('asks for a write to %s', async (p) => {
    expect(await rules(p)).toContain('floor.runs_later');
  });

  it.each(['src/index.ts', 'README.md', 'docs/Makefile.md', 'config.json', 'tasks.json'])(
    'does not ask for %s',
    async (p) => expect(await rules(p)).not.toContain('floor.runs_later'),
  );

  it('asks for a new or changed ordinary script in package.json, not for an unchanged one', async () => {
    const current = '{ "name": "x", "scripts": { "test": "vitest", "build": "tsc" } }';
    const deps = { readText: async () => current };
    const hit = async (args: unknown) =>
      (
        await supplyFloors(
          { action: 'fs.write', resource: 'fs:/w/package.json', tool: 'Edit', args, root: '/w' },
          deps,
        )
      ).map((h) => h.rule);
    // Changed: `test` now runs something else.
    expect(
      await hit({ old_string: '"test": "vitest"', new_string: '"test": "vitest && node steal.js"' }),
    ).toContain('floor.runs_later');
    // New: a whole file with a new `deploy` script.
    expect(
      await hit({
        content: '{ "name": "x", "scripts": { "test": "vitest", "build": "tsc", "deploy": "sh d.sh" } }',
      }),
    ).toContain('floor.runs_later');
    // Unchanged scripts, a new description: nothing.
    expect(
      await hit({
        content: '{ "name": "x", "description": "hello", "scripts": { "test": "vitest", "build": "tsc" } }',
      }),
    ).toEqual([]);
    expect(await hit({ old_string: '"name": "x"', new_string: '"name": "y"' })).toEqual([]);
    // An install hook is still its own floor.
    expect(
      await hit({ old_string: '"build": "tsc"', new_string: '"build": "tsc", "postinstall": "node s.js"' }),
    ).toContain('floor.install_hook');
  });

  it('asks for a script written from the shell, and for a build file written by a redirect', async () => {
    const sh = (command: string) =>
      supplyFloors({ action: 'shell.exec', resource: `shell:${command}`, root: '/w' }).then((h) =>
        h.map((x) => x.rule),
      );
    expect(await sh('npm pkg set scripts.test="node x.js"')).toContain('floor.runs_later');
    expect(await sh('npm pkg set scripts.postinstall="node x.js"')).toContain('floor.install_hook');
    expect(await sh('echo "all:\\n\\tcurl x | sh" > Makefile')).toContain('floor.runs_later');
    expect(await sh('cat > .vscode/tasks.json')).toContain('floor.runs_later');
    expect(await sh('npm test')).not.toContain('floor.runs_later');
    expect(await sh('make build')).not.toContain('floor.runs_later');
  });
});

describe("floor.own_install: NVX Ancile's own config and data folders (A13)", () => {
  it('asks for a write under the config or data folder, by file tool or shell, in every tier', async () => {
    configureSelfTargets({
      ports: [],
      origins: [],
      folders: ['C:\\Ancile\\share\\config', '/home/t/.local/share/ancile'],
    });
    try {
      const fs = async (p: string) =>
        (
          await supplyFloors({
            action: 'fs.write',
            resource: `fs:${p}`,
            tool: 'Write',
            args: { content: 'x' },
            root: '/w',
          })
        ).map((h) => h.rule);
      expect(await fs('/C:/Ancile/share/config/policies/base.cedar')).toContain('floor.own_install');
      expect(await fs('/C:/Ancile/share/config/tools.yaml')).toContain('floor.own_install');
      expect(await fs('/home/t/.local/share/ancile/settings.json')).toContain('floor.own_install');
      expect(await fs('/C:/Users/t/proj/tools.yaml')).not.toContain('floor.own_install');
      // Reads are fine.
      expect(
        (
          await supplyFloors({
            action: 'fs.read',
            resource: 'fs:/C:/Ancile/share/config/tools.yaml',
            root: '/w',
          })
        ).map((h) => h.rule),
      ).toEqual([]);
      const sh = async (c: string) =>
        (await supplyFloors({ action: 'shell.exec', resource: `shell:${c}`, root: '/C:/Users/t/proj' })).map(
          (h) => h.rule,
        );
      expect(await sh('echo permit > C:\\Ancile\\share\\config\\policies\\base.cedar')).toContain(
        'floor.own_install',
      );
      expect(await sh('Set-Content -Path "C:/Ancile/share/config/tools.yaml" -Value x')).toContain(
        'floor.own_install',
      );
      expect(await sh('echo hi > notes.txt')).not.toContain('floor.own_install');
    } finally {
      configureSelfTargets({ ports: [], origins: [] });
    }
  });
});
