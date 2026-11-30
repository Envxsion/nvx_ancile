/**
 * GH1b (review A13, T12): NVX Ancile's own policy files fail closed. No `policies/` folder, or no
 * `base.cedar`, is an error with a hint, never a silent fall-back to the built-in rules; a manifest beside
 * them pins each file's hash, and a changed file stops Core.
 */
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AncileError } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig, loadPolicies, policyManifest } from '../../src/config/load';

const CONFIG = join(import.meta.dirname, '../../../../config');
const YAML = ['models.yaml', 'routing.yaml', 'memory.yaml', 'tools.yaml'];

async function configWithout(policies: 'none' | 'empty' | 'full') {
  const dir = await mkdtemp(join(tmpdir(), 'ancile-policies-'));
  for (const f of YAML) await copyFile(join(CONFIG, f), join(dir, f));
  if (policies !== 'none') await mkdir(join(dir, 'policies'));
  if (policies === 'full')
    for (const f of ['base.cedar', 'preset-auto.cedar', 'preset-balanced.cedar', 'preset-careful.cedar'])
      await copyFile(join(CONFIG, 'policies', f), join(dir, 'policies', f));
  return dir;
}

const failure = async (dir: string) => {
  const err = await loadConfig(dir).catch((e: unknown) => e);
  expect(err).toBeInstanceOf(ConfigError);
  expect(err).toBeInstanceOf(AncileError);
  return err as ConfigError;
};

describe('the policy files fail closed', () => {
  it('a missing policies folder is config.policies_missing, with a hint', async () => {
    const dir = await configWithout('none');
    const err = await failure(dir);
    expect(err.code).toBe('config.policies_missing');
    expect(err.hint).toMatch(/restore the policies folder/i);
    expect(err.problems).toContainEqual(expect.objectContaining({ file: 'policies/', key: '(folder)' }));
  });

  it('a policies folder without base.cedar is config.policies_missing too', async () => {
    const dir = await configWithout('empty');
    await writeFile(join(dir, 'policies', 'preset-auto.cedar'), '// nothing\n');
    const err = await failure(dir);
    expect(err.code).toBe('config.policies_missing');
    expect(err.problems).toContainEqual(
      expect.objectContaining({ file: 'policies/base.cedar', key: '(file)' }),
    );
  });

  it('the shipped folder loads, and the error class is an AncileError with code config.invalid for YAML faults', async () => {
    const dir = await configWithout('full');
    const cfg = await loadConfig(dir);
    expect(Object.keys(cfg.policies)).toContain('base.cedar');
    await writeFile(join(dir, 'tools.yaml'), 'tools: [unclosed\n');
    const err = await failure(dir);
    expect(err.code).toBe('config.invalid');
    expect(err.hint).toBeTruthy();
  });
});

describe('the manifest pins the shipped policy files', () => {
  it('matching hashes load; a changed, missing or extra file is config.policies_tampered', async () => {
    const dir = await configWithout('full');
    const files: Record<string, string> = {};
    for (const f of ['base.cedar', 'preset-auto.cedar', 'preset-balanced.cedar', 'preset-careful.cedar'])
      files[f] = await readFile(join(dir, 'policies', f), 'utf8');
    await writeFile(join(dir, 'policies', 'manifest.json'), JSON.stringify(policyManifest(files)));
    expect(Object.keys(await loadPolicies(dir))).toHaveLength(4);

    // Changed: one permit added to the base rules.
    await writeFile(join(dir, 'policies', 'base.cedar'), `${files['base.cedar']}\n// edited\n`);
    let err = await failure(dir);
    expect(err.code).toBe('config.policies_tampered');
    expect(err.problems).toContainEqual(
      expect.objectContaining({ file: 'policies/base.cedar', key: '(sha256)' }),
    );
    expect(err.hint).toMatch(/reinstall/i);
    await writeFile(join(dir, 'policies', 'base.cedar'), files['base.cedar'] ?? '');

    // Extra: a file the manifest does not list.
    await writeFile(join(dir, 'policies', 'extra.cedar'), 'permit (principal, action, resource);\n');
    err = await failure(dir);
    expect(err.code).toBe('config.policies_tampered');
    expect(err.problems).toContainEqual(expect.objectContaining({ file: 'policies/extra.cedar' }));
    await rm(join(dir, 'policies', 'extra.cedar'));

    // Missing: a listed preset file gone.
    await rm(join(dir, 'policies', 'preset-careful.cedar'));
    err = await failure(dir);
    expect(err.code).toBe('config.policies_tampered');
    expect(err.problems).toContainEqual(expect.objectContaining({ file: 'policies/preset-careful.cedar' }));
  });

  it('a manifest that is not JSON, or has no sha256 map, is tampering too', async () => {
    const dir = await configWithout('full');
    await writeFile(join(dir, 'policies', 'manifest.json'), '{ "files": {} }');
    expect((await failure(dir)).code).toBe('config.policies_tampered');
    await writeFile(join(dir, 'policies', 'manifest.json'), 'not json');
    expect((await failure(dir)).code).toBe('config.policies_tampered');
  });
});
