/**
 * UX2 item 4: the launcher finds or builds the terminal helper once, and says so. A fake `spawn` stands in for
 * cargo, so nothing is compiled here.
 */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { builtPaths, cargoOnPath, ensureHelper, planHelper } from '../lib/ptyhelper.mjs';

const root = mkdtempSync(join(tmpdir(), 'ancile-pty-'));
process.on('exit', () => rmSync(root, { recursive: true, force: true }));
const none = () => false;

test('a built helper is found: nothing to do', () => {
  const [release] = builtPaths(root, 'linux');
  const plan = planHelper({ root, exists: (p) => p === release, hasCargo: true, platform: 'linux' });
  assert.deepEqual(plan, { action: 'present', where: release });
});

test('ANCILE_PTY_BIN counts as present', () => {
  const plan = planHelper({
    root,
    env: { ANCILE_PTY_BIN: '/o/pty' },
    exists: (p) => p === '/o/pty',
    hasCargo: false,
  });
  assert.equal(plan.action, 'present');
});

test('absent and cargo on the PATH: build once, in the background, and say so', () => {
  const said = [];
  const calls = [];
  const child = new EventEmitter();
  child.unref = () => undefined;
  const plan = ensureHelper({
    root,
    exists: none,
    hasCargo: true,
    say: (l) => said.push(l),
    spawn: (cmd, args, opts) => {
      calls.push({ cmd, args, cwd: opts.cwd });
      return child;
    },
  });
  assert.equal(plan.action, 'build');
  assert.deepEqual(
    calls.map((c) => [c.cmd, c.args.join(' ')]),
    [['cargo', 'build -p ancile-pty']],
  );
  assert.match(calls[0].cwd.replace(/\\/g, '/'), /apps\/desktop\/src-tauri$/);
  assert.match(said[0], /Building the terminal helper in the background/);
  assert.match(said[0], /limited shell/);
  child.emit('exit', 0);
  assert.match(said[1], /built\. The next terminal you open uses it/);
});

test('a build that fails is said once, with its log, and the terminal stays limited', () => {
  const said = [];
  const child = new EventEmitter();
  child.unref = () => undefined;
  ensureHelper({ root, exists: none, hasCargo: true, say: (l) => said.push(l), spawn: () => child });
  child.emit('exit', 101);
  assert.match(said[1], /did not build \(see .*pty-build\.log\)/);
  assert.match(said[1], /limited shell/);
});

test('absent and no cargo: say what the terminal will be, never only a build command', () => {
  const said = [];
  let spawned = false;
  const plan = ensureHelper({
    root,
    exists: none,
    hasCargo: false,
    say: (l) => said.push(l),
    spawn: () => {
      spawned = true;
    },
  });
  assert.equal(plan.action, 'limited');
  assert.equal(spawned, false);
  assert.match(said[0], /limited shell \(one line at a time, no full-screen programs\)/);
});

test('ANCILE_NO_PTY_BUILD=1 skips the build', () => {
  const plan = planHelper({ root, env: { ANCILE_NO_PTY_BUILD: '1' }, exists: none, hasCargo: true });
  assert.equal(plan.action, 'skip');
});

test('cargoOnPath reads the exit status of cargo --version', () => {
  assert.equal(
    cargoOnPath(() => ({ status: 0 })),
    true,
  );
  assert.equal(
    cargoOnPath(() => ({ status: 1 })),
    false,
  );
  assert.equal(
    cargoOnPath(() => {
      throw new Error('ENOENT');
    }),
    false,
  );
});
