/**
 * ------------------------------------------------------------------
 *  Title    |  Shell integration, and the real helper
 *  Ref      |  WS2 (decided 1, 6) · docs/terminal.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Which shell is chosen and how it is started; the init
 *           |  files never touch the person's own; and, when the
 *           |  ancile-pty binary has been built, a real shell in a real
 *           |  pseudo terminal marks a command with its exit code and
 *           |  duration (PowerShell here, and bash when it is installed).
 * ------------------------------------------------------------------
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  findHelperBinary,
  HELPER_MISSING_HINT,
  type HelperEvent,
  ProcessHelper,
} from '../../src/terminal/helper';
import { defaultShell, familyOf, shellPlan, writeIntegrationFiles } from '../../src/terminal/integration';
import { type Mark, MarkScanner } from '../../src/terminal/marks';

const tmp = mkdtempSync(join(tmpdir(), 'ancile-term-'));
afterAll(() => {
  try {
    rmSync(tmp, { recursive: true, force: true });
  } catch {
    // a shell may still hold the folder for a moment on Windows; the OS temp folder is cleaned later
  }
});

describe('which shell', () => {
  it('is PowerShell on Windows (pwsh when it is installed) and $SHELL elsewhere', () => {
    expect(defaultShell('win32', {})).toBe('powershell.exe');
    expect(defaultShell('win32', {}, (n) => n === 'pwsh.exe')).toBe('pwsh.exe');
    expect(defaultShell('linux', { SHELL: '/usr/bin/zsh' })).toBe('/usr/bin/zsh');
    expect(defaultShell('darwin', {})).toBe('/bin/sh');
    expect(defaultShell('linux', { SHELL: 'zsh' })).toBe('/bin/sh');
  });

  it('knows the families', () => {
    expect(familyOf('C:\\Program Files\\Git\\bin\\bash.exe')).toBe('bash');
    expect(familyOf('/bin/zsh')).toBe('zsh');
    expect(familyOf('pwsh.exe')).toBe('pwsh');
    expect(familyOf('powershell.exe')).toBe('pwsh');
    expect(familyOf('/usr/bin/fish')).toBe('other');
  });
});

describe('starting a shell with marks', () => {
  const root = writeIntegrationFiles(tmp);

  it('bash: --rcfile, and the file sources the person rc first', () => {
    const p = shellPlan('/bin/bash', root, {});
    expect(p).toMatchObject({ family: 'bash', marked: true });
    expect(p.args.slice(0, 1)).toEqual(['--rcfile']);
    const rc = readFileSync(join(root, 'ancile.bashrc'), 'utf8');
    expect(rc.indexOf('.bashrc')).toBeLessThan(rc.indexOf('PROMPT_COMMAND'));
    expect(rc).toContain('133;D');
    expect(rc).toContain('133;C');
  });

  it('zsh: ZDOTDIR, and its files source the person files first', () => {
    const p = shellPlan('/bin/zsh', root, { HOME: '/home/t' });
    expect(p.env.ZDOTDIR).toBe(join(root, 'zsh'));
    expect(p.env.ANCILE_USER_ZDOTDIR).toBe('/home/t');
    const rc = readFileSync(join(root, 'zsh', '.zshrc'), 'utf8');
    expect(rc.indexOf('.zshrc"')).toBeLessThan(rc.indexOf('add-zsh-hook'));
  });

  it('PowerShell: -NoExit, and the script dot-sources $PROFILE first', () => {
    const p = shellPlan('pwsh', root, {});
    expect(p.args).toContain('-NoExit');
    const ps = readFileSync(join(root, 'ancile.ps1'), 'utf8');
    expect(ps.indexOf('. $PROFILE')).toBeLessThan(ps.indexOf('function global:prompt'));
  });

  it('any other shell starts plain, with no marks', () => {
    expect(shellPlan('/usr/bin/fish', root, {})).toMatchObject({ marked: false, args: [] });
  });

  it('writes only under its own folder', () => {
    expect(root.startsWith(tmp)).toBe(true);
    expect(root.endsWith('terminal')).toBe(true);
  });
});

describe('the marks', () => {
  it('reads A, B, C (with the command), and D (with the code and the duration)', () => {
    const s = new MarkScanner();
    const out: Mark[] = [];
    out.push(
      ...s.feed(
        Buffer.from(
          `x\u001b]133;A\u0007$ \u001b]133;B\u0007\u001b]133;C;${Buffer.from('uv run pytest').toString('base64')}\u0007\u001b]133;D;1;812\u0007`,
        ),
      ),
    );
    expect(out).toEqual([
      { kind: 'prompt' },
      { kind: 'input' },
      { kind: 'start', command: 'uv run pytest' },
      { kind: 'end', code: 1, ms: 812 },
    ]);
  });

  it('ignores a mark it does not know, and a runaway one', () => {
    const s = new MarkScanner();
    expect(s.feed(Buffer.from('\u001b]133;Z\u0007'))).toEqual([]);
    expect(s.feed(Buffer.from(`\u001b]133;C;${'a'.repeat(5000)}`))).toEqual([]);
    expect(s.feed(Buffer.from('\u001b]133;A\u0007'))).toEqual([{ kind: 'prompt' }]);
  });
});

describe('finding the helper', () => {
  it('prefers the env override, then the sidecars, then a dev build', () => {
    const has = new Set(['/o/pty', '/s/pty/ancile-pty', '/r/apps/desktop/src-tauri/target/debug/ancile-pty']);
    const exists = (p: string) => has.has(p.replace(/\\/g, '/'));
    expect(findHelperBinary({ env: { ANCILE_PTY_BIN: '/o/pty' }, exists, platform: 'linux' })).toBe('/o/pty');
    expect(
      findHelperBinary({ env: { ANCILE_SIDECARS: '/s' }, exists, platform: 'linux' })?.replace(/\\/g, '/'),
    ).toBe('/s/pty/ancile-pty');
    expect(
      findHelperBinary({ env: {}, repoRoot: '/r', exists, platform: 'linux' })?.replace(/\\/g, '/'),
    ).toBe('/r/apps/desktop/src-tauri/target/debug/ancile-pty');
    expect(findHelperBinary({ env: {}, exists: () => false })).toBeNull();
  });

  it('says missing with the cargo remediation when there is no binary', () => {
    // UX2: with the limited shell turned off. By default a missing helper means a limited shell (pipeShell.test.ts).
    const h = new ProcessHelper(() => null, { fallback: false });
    expect(h.status()).toEqual({ state: 'missing', hint: HELPER_MISSING_HINT });
    expect(HELPER_MISSING_HINT).toContain('cargo build -p ancile-pty');
  });
});

/* ---- the real helper, a real pseudo terminal ---- */

const REPO = resolve(import.meta.dirname, '../../../..');
const bin = findHelperBinary({ repoRoot: REPO });
const real = bin ? describe : describe.skip;

async function session(shell: string, input: string[], wait: (m: Mark[]) => boolean, ms = 25000) {
  const helper = new ProcessHelper(() => bin);
  await helper.start();
  const scanner = new MarkScanner();
  const marks: Mark[] = [];
  let text = '';
  const plan = shellPlan(shell, writeIntegrationFiles(tmp), process.env);
  const done = new Promise<void>((ok) => {
    const t = setTimeout(ok, ms);
    helper.onEvent((e: HelperEvent) => {
      if (e.type !== 'output') return;
      const b = Buffer.from(e.data, 'base64');
      text += b.toString('utf8');
      marks.push(...scanner.feed(b));
      if (wait(marks)) {
        clearTimeout(t);
        ok();
      }
    });
  });
  helper.open({ id: 't', cwd: tmp, shell: plan.shell, args: plan.args, env: plan.env, cols: 100, rows: 30 });
  setTimeout(() => {
    for (const line of input) helper.input('t', Buffer.from(line, 'utf8'));
  }, 2500);
  await done;
  helper.stop();
  return { marks, text };
}

real('a real shell through the real helper (ConPTY on Windows)', () => {
  const isWin = process.platform === 'win32';

  it.skipIf(!isWin)(
    'PowerShell marks a failed command with its exit code and duration',
    async () => {
      const { marks } = await session('powershell.exe', ['cmd /c exit 3\r\n'], (m) =>
        m.some((x) => x.kind === 'end'),
      );
      const end = marks.find((m) => m.kind === 'end');
      expect(end).toMatchObject({ kind: 'end', code: 3 });
      expect((end as { ms: number | null }).ms).not.toBeNull();
      expect(marks.some((m) => m.kind === 'start')).toBe(true);
      expect(marks.some((m) => m.kind === 'prompt')).toBe(true);
    },
    40000,
  );

  it.skipIf(!isWin)(
    'PowerShell marks a command that works with exit 0',
    async () => {
      const { marks } = await session('powershell.exe', ['Write-Output ok\r\n'], (m) =>
        m.some((x) => x.kind === 'end'),
      );
      expect(marks.find((m) => m.kind === 'end')).toMatchObject({ code: 0 });
    },
    40000,
  );

  const bash = [
    process.env.ANCILE_TEST_BASH,
    'C:\\Program Files\\Git\\bin\\bash.exe',
    '/bin/bash',
    '/usr/bin/bash',
  ].find((p) => p && existsSync(p) && spawnSync(p, ['-c', 'echo $BASH_VERSINFO']).status === 0);

  it.skipIf(!bash)(
    'bash marks a failed command with its exit code, duration and the command',
    async () => {
      const { marks } = await session(bash ?? '', ['false\n'], (m) => m.some((x) => x.kind === 'end'));
      expect(marks.find((m) => m.kind === 'end')).toMatchObject({ kind: 'end', code: 1 });
      expect(marks.find((m) => m.kind === 'start')).toMatchObject({ command: 'false' });
    },
    40000,
  );
});
