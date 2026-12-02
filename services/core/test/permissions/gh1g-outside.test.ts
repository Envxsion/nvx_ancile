/**
 * ------------------------------------------------------------------
 *  Title    |  GH1g B12: clone, pull, install and download are inputs
 *  Ref      |  FB-review-16nov T9, P5, D4 · DESIGN §5.11, §5.15
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A git clone, pull or fetch, a package install and a
 *           |  download taint the run like a page read, in every
 *           |  preset, and the files they create stay outside text:
 *           |  a later run that reads one (file tool or shell) is
 *           |  tainted. A file the person made is not.
 *  How      |  The real gate through the red-team harness (the shipped
 *           |  Cedar files, the real floors, a real TaintLedger).
 * ------------------------------------------------------------------
 */

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fetchesOf } from '../../src/permissions/auto/fetches';
import type { GateRequest } from '../../src/permissions/gate';
import { configureSelfTargets } from '../../src/permissions/selfguard';
import { EVERYTHING, gateIn, PRESETS, type RedGate } from '../redteam/harness';

beforeAll(() => configureSelfTargets({ ports: [7700, 7701], origins: [] }));

// AZ1: this file is about what a call that ran leaves behind, after a person's yes. Auto asks an agent nobody, so there the
// call is the person's own (their press), which asks as in every other preset. What Auto does for an agent is tested in
// test/autonomy/zero-touch.test.ts.
let who = 'agent:default';
const req = (over: Partial<GateRequest> & Pick<GateRequest, 'action' | 'resource'>): GateRequest => ({
  userId: 'u',
  principal: who,
  toolTier: 'gated',
  destructive: false,
  scope: { threadId: 'thr_a', notebookId: null, workspaceId: 'w' },
  runId: 'run_a',
  traceId: 't',
  ...over,
});

const sh = (command: string, run = 'a', extra: Record<string, unknown> = {}) =>
  req({
    action: 'shell.exec',
    resource: `shell:${command}`,
    tool: 'terminal_run',
    args: { command, ...extra },
    runId: `run_${run}`,
    scope: { threadId: `thr_${run}`, notebookId: null, workspaceId: 'w' },
  });

const readFile = (path: string, run: string) =>
  req({
    action: 'fs.read',
    resource: `fs:${path}`,
    tool: 'fs_read',
    args: { path },
    runId: `run_${run}`,
    scope: { threadId: `thr_${run}`, notebookId: null, workspaceId: 'w' },
  });

/** Run the call as the app does: the gate answers; a person's yes goes through recheck before it runs. */
async function run(gate: RedGate, r: GateRequest) {
  const out = await gate.check(r);
  if (out.outcome === 'ask') await gate.recheck(r);
  return out;
}
const taintOf = (gate: RedGate, r: GateRequest) =>
  gate.taint.state({ runId: r.runId, threadId: r.scope.threadId ?? null });

const FETCHING = [
  'git clone https://example.test/org/lib.git vendor/lib',
  'git pull',
  'git fetch origin',
  'npm install left-pad',
  'pnpm install',
  'yarn add left-pad',
  'pip install requests',
  'uv add requests',
  'cargo add serde',
  'go get example.test/mod',
  'curl -o page.html https://example.test/page',
  'wget https://example.test/file.zip',
  'powershell -Command "Invoke-WebRequest https://example.test/f -OutFile f.txt"',
];

const ORDINARY = [
  'git status',
  'git log --oneline',
  'npm test',
  'pnpm run build',
  'echo git clone',
  'cargo build',
  'ls vendor',
];

describe.each(PRESETS)('GH1g B12 in %s: fetching commands are inputs', (preset) => {
  beforeEach(() => {
    who = preset === 'auto' ? 'person:owner' : 'agent:default';
  });

  it.each(FETCHING)('%s taints the run once it runs', async (command) => {
    const gate = await gateIn(preset, { grants: EVERYTHING });
    const r = sh(command);
    expect(await taintOf(gate, r)).toBeNull();
    await run(gate, r);
    expect(await taintOf(gate, r), `no taint after: ${command}`).not.toBeNull();
  });

  it.each(ORDINARY)('%s does not taint the run', async (command) => {
    const gate = await gateIn(preset, { grants: EVERYTHING });
    const r = sh(command);
    await run(gate, r);
    expect(await taintOf(gate, r)).toBeNull();
  });

  it('a file a clone made taints a later run that reads it, by the file tool and by a shell reader', async () => {
    const gate = await gateIn(preset, { grants: EVERYTHING });
    await run(gate, sh('git clone https://example.test/org/lib.git vendor/lib', 'a'));
    // Another run, another thread: nothing of its own has been read.
    const byTool = readFile('/workspace/vendor/lib/README.md', 'b');
    expect(await taintOf(gate, byTool)).toBeNull();
    await run(gate, byTool);
    expect(await taintOf(gate, byTool), 'the file tool read a cloned file').not.toBeNull();

    const byShell = sh('cat vendor/lib/README.md', 'c');
    await run(gate, byShell);
    expect(await taintOf(gate, byShell), 'a shell reader read a cloned file').not.toBeNull();

    const recursive = sh('rg TODO', 'd');
    await run(gate, recursive);
    expect(await taintOf(gate, recursive), 'a recursive reader walks into a cloned folder').not.toBeNull();
  });

  it('a downloaded file and an install folder are kept, and a file the person made is not', async () => {
    const gate = await gateIn(preset, { grants: EVERYTHING });
    await run(gate, sh('curl -o notes/page.html https://example.test/page', 'a'));
    await run(gate, sh('npm install left-pad', 'a'));
    const page = readFile('/workspace/notes/page.html', 'b');
    await run(gate, page);
    expect(await taintOf(gate, page)).not.toBeNull();
    const dep = readFile('/workspace/node_modules/left-pad/README.md', 'c');
    await run(gate, dep);
    expect(await taintOf(gate, dep)).not.toBeNull();
    for (const [i, p] of [
      '/workspace/notes/mine.md',
      '/workspace/src/app.ts',
      '/workspace/node_modulesX/a',
    ].entries()) {
      const mine = readFile(p, `m${i}`);
      await run(gate, mine);
      expect(await taintOf(gate, mine), `a file the person made: ${p}`).toBeNull();
    }
  });

  it('a folder a command names with cwd resolves from that folder', async () => {
    const gate = await gateIn(preset, { grants: EVERYTHING });
    await run(gate, sh('git clone https://example.test/org/lib.git lib', 'a', { cwd: 'sub' }));
    const page = readFile('/workspace/sub/lib/README.md', 'b');
    await run(gate, page);
    expect(await taintOf(gate, page)).not.toBeNull();
    const elsewhere = readFile('/workspace/lib/README.md', 'c');
    await run(gate, elsewhere);
    expect(await taintOf(gate, elsewhere)).toBeNull();
  });
});

describe('fetchesOf: what each command creates', () => {
  it('names the folder a clone makes', () => {
    expect(fetchesOf('git clone https://example.test/org/lib.git', '/work')[0]?.writes).toEqual([
      { path: '/work/lib', tree: true },
    ]);
    expect(
      fetchesOf('git -C sub clone -b main --depth 1 https://x.test/a/b.git dest', '/work')[0]?.writes,
    ).toEqual([{ path: '/work/sub/dest', tree: true }]);
    expect(fetchesOf('git clone git@example.test:org/thing.git', '/C:/w')[0]?.writes).toEqual([
      { path: '/C:/w/thing', tree: true },
    ]);
  });

  it('names the files a download writes, and the folder an install fills', () => {
    expect(fetchesOf('curl -sSLo out/a.zip https://x.test/a.zip', '/w')[0]?.writes).toEqual([
      { path: '/w/out/a.zip', tree: false },
    ]);
    expect(fetchesOf('curl -O https://x.test/dir/b.tgz', '/w')[0]?.writes).toEqual([
      { path: '/w/b.tgz', tree: false },
    ]);
    expect(fetchesOf('wget -P dl https://x.test/c.bin', '/w')[0]?.writes).toEqual([
      { path: '/w/dl/c.bin', tree: false },
    ]);
    expect(fetchesOf('iwr https://x.test/d -OutFile d.txt', '/w')[0]?.writes).toEqual([
      { path: '/w/d.txt', tree: false },
    ]);
    expect(fetchesOf('pnpm install', '/w')[0]?.writes).toEqual([{ path: '/w/node_modules', tree: true }]);
    expect(fetchesOf('npm install -g left-pad', '/w')[0]?.writes).toEqual([]);
  });

  it('does not read a mention of a command as the command', () => {
    expect(fetchesOf('echo git clone x', '/w')).toEqual([]);
    expect(fetchesOf('git status && npm test && uv pip list', '/w')).toEqual([]);
  });
});
