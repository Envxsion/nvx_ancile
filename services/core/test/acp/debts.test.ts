/**
 * ------------------------------------------------------------------
 *  Title    |  EH1b: the small debts from EH1a
 *  Ref      |  spec EH1a (Open) · EH1b §6
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A scope that names engines can allow engines over ACP
 *           |  (the scope editor's "Other engines", `acp`), and the
 *           |  test profile that `scripts/boot.mjs` starts switches
 *           |  engines off as it does Claude Code, so a suite never
 *           |  probes or starts an installed engine.
 *  How      |  The scope check is called as select.ts calls it. The
 *           |  profile is read from the source of the one place
 *           |  boot.mjs builds its environment (runtime.mjs
 *           |  composeEnv), because running it would write secrets.
 * ------------------------------------------------------------------
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkEngineAllowed, DEFAULT_SCOPE } from '../../src/scopes/resolve';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

describe('engines in a scope', () => {
  const scope = (engines: string[] | null) => ({ ...DEFAULT_SCOPE, engines });

  it('allows an engine over ACP when the scope lists Other engines, or lists nothing', () => {
    expect(checkEngineAllowed(scope(['gateway_cloud', 'acp']), { engine: 'acp', local: false }).ok).toBe(
      true,
    );
    expect(checkEngineAllowed(scope(null), { engine: 'acp', local: false }).ok).toBe(true);
  });

  it('refuses it when the scope lists engines without it', () => {
    const r = checkEngineAllowed(scope(['gateway_cloud', 'claude_code']), { engine: 'acp', local: false });
    expect(r).toMatchObject({ ok: false, code: 'scope.engine_not_allowed' });
  });
});

describe('the test profile', () => {
  it('boot.mjs takes its environment from composeEnv', () => {
    const boot = read('../../../../scripts/boot.mjs');
    expect(boot).toMatch(/composeEnv/);
  });

  it('switches ACP engines off in the e2e profile, as it does Claude Code', () => {
    const src = read('../../../../scripts/runtime.mjs');
    const fn = src.indexOf('export function composeEnv');
    const at = src.indexOf("=== 'e2e'", fn);
    expect(fn).toBeGreaterThan(0);
    expect(at).toBeGreaterThan(fn);
    const block = src.slice(at, at + 3000);
    expect(block).toMatch(/env\.ANCILE_CLAUDE_CODE = 'off'/);
    expect(block).toMatch(/env\.ANCILE_ENGINES = 'off'/);
  });
});
