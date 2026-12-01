/**
 * The lab engine runs commands an agent chose. It keeps its own copy of Core's child allow-list
 * (vendor/opencode/packages/core/src/child-env.ts), because the engine is a separate package that cannot import
 * Core. This test holds the two equal, so a name added to one cannot be forgotten in the other, and checks the
 * two launchers (scripts/runtime.mjs and the desktop supervisor) hand the engine only names its commands may have.
 */
import { copyFileSync, existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ALWAYS_OUT,
  CHILD_ENV_EXACT,
  CHILD_ENV_PREFIXES,
  passesToChild as corePasses,
} from '../../src/permissions/childEnv';

const at = (rel: string) => fileURLToPath(new URL(`../../../../${rel}`, import.meta.url));
const ENGINE_FILE = at('vendor/opencode/packages/core/src/child-env.ts');
const RUNTIME_FILE = at('scripts/runtime.mjs');
const SUPERVISOR_FILE = at('apps/desktop/src-tauri/src/supervisor.rs');

// A checkout without the vendored engine (or the desktop app) has nothing to compare.
const present = existsSync(ENGINE_FILE);

/** The names in `const SYSTEM_ENV ... = [ ... ];`, in either launcher. */
function launcherNames(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  const block = /SYSTEM_ENV(?::[^=]+)?\s*=\s*&?\[([\s\S]*?)\];/.exec(text)?.[1] ?? '';
  return [...block.matchAll(/(?:'|")([^'"]+)(?:'|")/g)].map((m) => m[1] as string);
}

/**
 * The engine's module, loaded from a copy in a folder of its own: in place, the test runner would read the engine's
 * tsconfig, which extends a Bun preset that only the engine's own install has (a plain `pnpm i` does not).
 * The module imports nothing, so the copy behaves the same.
 */
type EngineEnv = typeof import('../../../../vendor/opencode/packages/core/src/child-env');
let loaded: Promise<EngineEnv> | undefined;
const loadEngine = (): Promise<EngineEnv> => {
  if (!loaded) {
    const copy = join(mkdtempSync(join(tmpdir(), 'engine-env-')), 'child-env.ts');
    copyFileSync(ENGINE_FILE, copy);
    loaded = import(pathToFileURL(copy).href) as Promise<EngineEnv>;
  }
  return loaded;
};

describe.skipIf(!present)('the lab engine keeps Core’s child allow-list', () => {
  it('holds the same names and prefixes, plus only the engine’s own markers', async () => {
    const engine = await loadEngine();
    const ours = new Set(engine.EXACT_NAMES);
    expect([...ours].filter((n) => !CHILD_ENV_EXACT.has(n))).toEqual([]);
    expect([...CHILD_ENV_EXACT].filter((n) => !ours.has(n))).toEqual([]);
    expect([...engine.PREFIXES].sort()).toEqual([...CHILD_ENV_PREFIXES].sort());
    expect([...engine.ENGINE_NAMES].sort()).toEqual(['agent', 'opencode']);
  });

  it('refuses every name Core refuses, and the engine’s own besides', async () => {
    const engine = await loadEngine();
    const names = [
      'ANCILE_SECRET_KEY',
      'ANCILE_SERVICE_TOKEN',
      'ANCILE_GATEWAY_TOKEN',
      'NVX_TIER',
      'DATABASE_URL',
      'PGPASSWORD',
      'PGHOST',
      'POSTGRES_PASSWORD',
      'CONTROLLER_TOKEN',
      'CONTROLLER_NODE_TOKEN',
      'AGENT_ENGINE_TOKEN',
      'AGENT_GATEWAY_TOKEN',
      'OPENCODE_SERVER_PASSWORD',
      'OPENCODE_SERVER_USERNAME',
      'OPENAI_API_KEY',
      'ANTHROPIC_API_KEY',
      'ANTHROPIC_AUTH_TOKEN',
      'GITHUB_TOKEN',
      'HF_TOKEN',
      'AWS_ACCESS_KEY_ID',
      'AWS_SECRET_ACCESS_KEY',
      'GIT_SSH_PASSWORD',
      'MY_SERVICE_KEY',
      'MY_APP_SECRET',
    ];
    // Two names only the engine refuses: its own user name, and the broader "_KEY" ending.
    const engineOnly = new Set(['OPENCODE_SERVER_USERNAME', 'MY_SERVICE_KEY']);
    for (const name of names) {
      expect(engine.passesToChild(name), name).toBe(false);
      if (!engineOnly.has(name)) expect(ALWAYS_OUT.test(name), `${name} (Core refuses it too)`).toBe(true);
    }
    // The engine's answer matches Core's on every name either list knows.
    for (const name of [...CHILD_ENV_EXACT, 'LC_ALL', 'GIT_DIR', 'MY_APP_SETTING', 'PATH', 'Path'])
      expect(engine.passesToChild(name), name).toBe(corePasses(name));
  });

  it.skipIf(!existsSync(RUNTIME_FILE))(
    'hands the engine, in dev, only names a command may have',
    async () => {
      const engine = await loadEngine();
      const names = launcherNames(RUNTIME_FILE);
      expect(names.length).toBeGreaterThan(10);
      for (const name of names) expect(engine.passesToChild(name), name).toBe(true);
    },
  );

  it.skipIf(!existsSync(SUPERVISOR_FILE))(
    'hands the engine, in the desktop app, no more than dev does',
    async () => {
      const engine = await loadEngine();
      const names = launcherNames(SUPERVISOR_FILE);
      expect(names.length).toBeGreaterThan(10);
      for (const name of names) expect(engine.passesToChild(name), name).toBe(true);
      if (existsSync(RUNTIME_FILE)) {
        const dev = new Set(launcherNames(RUNTIME_FILE));
        expect(names.filter((n) => !dev.has(n))).toEqual([]);
      }
    },
  );
});
