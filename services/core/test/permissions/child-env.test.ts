/**
 * GH1b (review A5, A12; findings P9, T13, T23): every child Core starts for a person or an agent gets an
 * allow-listed environment. Ancile's own names, the service tokens, the database password and provider
 * keys never pass, whatever the person adds. Checked through the real entry points: the terminal helper's
 * `helperEnv`, the engine spawner's `engineEnv`, the Claude Code bridge launcher's environment and the CLI
 * spawner. Made-up values only.
 */
import { spawn as realSpawn } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import { engineEnv, withoutAncile } from '../../src/acp/client';
import { ALWAYS_OUT, CLAUDE_CODE_ENV, childEnv, passesToChild } from '../../src/permissions/childEnv';
import { helperEnv } from '../../src/terminal/helper';

/** What a developer's shell holds on a Windows box where Ancile runs: made-up values. */
const SHELL: Record<string, string> = {
  PATH: 'C:\\tools;C:\\Windows',
  Path: 'C:\\tools;C:\\Windows',
  PATHEXT: '.EXE;.CMD',
  SystemRoot: 'C:\\Windows',
  ComSpec: 'C:\\Windows\\system32\\cmd.exe',
  USERPROFILE: 'C:\\Users\\t',
  HOME: 'C:\\Users\\t',
  APPDATA: 'C:\\Users\\t\\AppData\\Roaming',
  TEMP: 'C:\\Users\\t\\AppData\\Local\\Temp',
  LANG: 'en_AU.UTF-8',
  LC_ALL: 'C',
  HTTPS_PROXY: 'http://proxy.example.test:3128',
  NODE_EXTRA_CA_CERTS: 'C:\\certs\\corp.pem',
  SSH_AUTH_SOCK: '/tmp/agent.sock',
  GIT_SSH_COMMAND: 'ssh -o BatchMode=yes',
  CARGO_HOME: 'C:\\Users\\t\\.cargo',
  GOPATH: 'C:\\Users\\t\\go',
  JAVA_HOME: 'C:\\jdk',
  VIRTUAL_ENV: 'C:\\proj\\.venv',
  PNPM_HOME: 'C:\\Users\\t\\pnpm',
  NVM_DIR: '/home/t/.nvm',
  // Ancile's own, and what both launchers put in Core's environment (scripts/runtime.mjs, supervisor.rs).
  ANCILE_SECRET_KEY: 'fake-secret-key-0001',
  ANCILE_SERVICE_TOKEN: 'fake-service-token',
  ANCILE_DATA_DIR: './data',
  NVX_TIER: 'pro',
  DATABASE_URL: 'postgres://ancile:fakepw@127.0.0.1:5528/ancile',
  PGPASSWORD: 'fakepw',
  PGHOST: '127.0.0.1',
  POSTGRES_PASSWORD: 'fakepw',
  POSTGRES_USER: 'ancile',
  CONTROLLER_TOKEN: 'fake-controller-token',
  CONTROLLER_NODE_TOKEN: 'fake-node-token',
  AGENT_ENGINE_TOKEN: 'fake-engine-token',
  AGENT_GATEWAY_TOKEN: 'fake-gateway-token',
  // Provider keys, set in the environment by the person.
  OPENAI_API_KEY: 'sk-fakefakefakefakefakefake',
  ANTHROPIC_API_KEY: 'sk-ant-fakefakefakefakefake',
  ANTHROPIC_AUTH_TOKEN: 'fake-auth-token',
  OPENROUTER_API_KEY: 'sk-or-fakefakefakefake',
  GOOGLE_GENERATIVE_AI_API_KEY: 'AIzaFakeFakeFakeFakeFakeFake',
  GEMINI_API_KEY: 'AIzaFakeFakeFakeFakeFakeFak2',
  HF_TOKEN: 'hf_fakefakefakefakefakefake',
  GITHUB_TOKEN: 'ghp_fakefakefakefakefakefake',
  AWS_ACCESS_KEY_ID: 'AKIAFAKEFAKEFAKEFAKE',
  AWS_SECRET_ACCESS_KEY: 'fake/secret/access/key',
  AWS_REGION: 'ap-southeast-2',
  // Something unknown: neither on the list nor a secret by name.
  MY_APP_SETTING: 'blue',
};

const SECRET_VALUES = Object.entries(SHELL)
  .filter(([k]) => ALWAYS_OUT.test(k))
  .map(([, v]) => v);

const leaks = (env: Record<string, string | undefined>) =>
  Object.entries(env).filter(([, v]) => v !== undefined && SECRET_VALUES.includes(v));

describe('childEnv: the allow-list', () => {
  it('keeps path, home, temp, locale, proxy, certificate and toolchain names', () => {
    const out = childEnv(SHELL);
    for (const k of [
      'PATH',
      'Path',
      'PATHEXT',
      'SystemRoot',
      'ComSpec',
      'USERPROFILE',
      'HOME',
      'APPDATA',
      'TEMP',
      'LANG',
      'LC_ALL',
      'HTTPS_PROXY',
      'NODE_EXTRA_CA_CERTS',
      'SSH_AUTH_SOCK',
      'GIT_SSH_COMMAND',
      'CARGO_HOME',
      'GOPATH',
      'JAVA_HOME',
      'VIRTUAL_ENV',
      'PNPM_HOME',
      'NVM_DIR',
      'AWS_REGION',
    ])
      expect(out[k], k).toBe(SHELL[k]);
  });

  it("drops Ancile's own names, the service tokens, the database password and every provider key", () => {
    const out = childEnv(SHELL);
    expect(leaks(out)).toEqual([]);
    for (const k of [
      'ANCILE_SECRET_KEY',
      'ANCILE_SERVICE_TOKEN',
      'NVX_TIER',
      'DATABASE_URL',
      'PGPASSWORD',
      'PGHOST',
      'POSTGRES_PASSWORD',
      'POSTGRES_USER',
      'CONTROLLER_TOKEN',
      'CONTROLLER_NODE_TOKEN',
      'AGENT_ENGINE_TOKEN',
      'AGENT_GATEWAY_TOKEN',
      'OPENAI_API_KEY',
      'ANTHROPIC_API_KEY',
      'ANTHROPIC_AUTH_TOKEN',
      'OPENROUTER_API_KEY',
      'GOOGLE_GENERATIVE_AI_API_KEY',
      'GEMINI_API_KEY',
      'HF_TOKEN',
      'GITHUB_TOKEN',
      'AWS_ACCESS_KEY_ID',
      'AWS_SECRET_ACCESS_KEY',
    ])
      expect(out[k], k).toBeUndefined();
  });

  it('drops a name it does not know, and passes it once the person adds it', () => {
    expect(childEnv(SHELL).MY_APP_SETTING).toBeUndefined();
    expect(childEnv(SHELL, { pass: ['MY_APP_SETTING'] }).MY_APP_SETTING).toBe('blue');
  });

  it('never passes an Ancile name, a service token or a provider key, even when the person adds it', () => {
    const out = childEnv(SHELL, {
      pass: ['OPENAI_API_KEY', 'CONTROLLER_TOKEN', 'POSTGRES_PASSWORD', 'ANCILE_SECRET_KEY', 'DATABASE_URL'],
    });
    expect(leaks(out)).toEqual([]);
  });

  it('passes what the caller sets on purpose (NO_COLOR, an engine’s own variable, the bridge token)', () => {
    const out = childEnv(SHELL, { extra: { NO_COLOR: '1', ANCILE_BRIDGE_TOKEN: 'made-here' } });
    expect(out.NO_COLOR).toBe('1');
    expect(out.ANCILE_BRIDGE_TOKEN).toBe('made-here');
  });

  it('passesToChild answers the same question for one name', () => {
    expect(passesToChild('PATH')).toBe(true);
    expect(passesToChild('LC_MESSAGES')).toBe(true);
    expect(passesToChild('OPENAI_API_KEY')).toBe(false);
    expect(passesToChild('MY_APP_SETTING')).toBe(false);
    expect(passesToChild('MY_APP_SETTING', ['MY_APP_SETTING'])).toBe(true);
    expect(passesToChild('POSTGRES_PASSWORD', ['POSTGRES_PASSWORD'])).toBe(false);
  });

  it('Claude Code keeps its own configuration names, never a key', () => {
    const cc = childEnv(
      {
        ...SHELL,
        CLAUDE_CONFIG_DIR: 'C:\\Users\\t\\.claude',
        CLAUDE_CODE_MAX_OUTPUT_TOKENS: '8000',
        DISABLE_TELEMETRY: '1',
      },
      { pass: CLAUDE_CODE_ENV },
    );
    expect(cc.CLAUDE_CONFIG_DIR).toBe('C:\\Users\\t\\.claude');
    expect(cc.CLAUDE_CODE_MAX_OUTPUT_TOKENS).toBe('8000');
    expect(cc.DISABLE_TELEMETRY).toBe('1');
    expect(cc.ANTHROPIC_API_KEY).toBeUndefined();
    expect(cc.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
    expect(CLAUDE_CODE_ENV.some((k) => /^ANTHROPIC_|OAUTH_TOKEN/.test(k))).toBe(false);
    expect(passesToChild('CLAUDE_CODE_OAUTH_TOKEN', CLAUDE_CODE_ENV)).toBe(false);
  });
});

describe('every child Core starts gets the allow-listed environment', () => {
  it('the terminal helper (helperEnv)', () => {
    const out = helperEnv(SHELL);
    expect(leaks(out)).toEqual([]);
    expect(out.PATH).toBe(SHELL.PATH);
    expect(out.GEMINI_API_KEY).toBeUndefined();
  });

  it('an engine (engineEnv): its own variables pass, the shell’s keys do not', () => {
    const out = engineEnv(SHELL, { EXTRA: 'e' });
    expect(leaks(out)).toEqual([]);
    expect(out).toMatchObject({ PATH: SHELL.PATH, EXTRA: 'e', NO_COLOR: '1' });
    expect(out.DEEPSEEK_API_KEY).toBeUndefined();
    expect(out.ANCILE_SECRET_KEY).toBeUndefined();
  });

  it('withoutAncile: every name the allow-list drops is set undefined, for a spawner that merges', () => {
    const out = withoutAncile(SHELL);
    for (const k of ['ANCILE_SECRET_KEY', 'OPENAI_API_KEY', 'CONTROLLER_TOKEN', 'MY_APP_SETTING'])
      expect(k in out && out[k] === undefined, k).toBe(true);
    expect('PATH' in out).toBe(false);
  });

  it('the Claude Code bridge (processLauncher) and the CLI spawner (spawnProcess)', async () => {
    const seen: Record<string, string | undefined>[] = [];
    vi.doMock('node:child_process', async (importOriginal) => {
      const real = await importOriginal<typeof import('node:child_process')>();
      return {
        ...real,
        spawn: ((_cmd: string, _args: string[], opts: { env?: Record<string, string | undefined> }) => {
          seen.push(opts.env ?? {});
          // A process that exits at once; nothing is run.
          return realSpawn(process.execPath, ['-e', 'process.exit(0)'], { ...opts, env: process.env });
        }) as typeof real.spawn,
      };
    });
    const saved = { ...process.env };
    Object.assign(process.env, SHELL);
    try {
      const { spawnProcess } = await import('../../src/claudecode/cli');
      await spawnProcess(process.execPath, ['-e', '0'], { timeoutMs: 5000 });
      const { processLauncher } = await import('../../src/claudecode/bridge');
      const launch = processLauncher({
        dataDir: 'C:\\data',
        entry: 'C:\\no\\such\\bridge.js',
        readyTimeoutMs: 10,
      });
      await launch().catch(() => undefined);
    } finally {
      for (const k of Object.keys(SHELL)) delete process.env[k];
      Object.assign(process.env, saved);
      vi.doUnmock('node:child_process');
    }
    expect(seen.length).toBeGreaterThanOrEqual(1);
    for (const env of seen) expect(leaks(env)).toEqual([]);
  });
});
