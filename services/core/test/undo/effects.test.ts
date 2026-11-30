/**
 * ------------------------------------------------------------------
 *  Title    |  What Undo cannot put back, and who may ask for an undo
 *  Ref      |  spec LB5 (items 4 and 6)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A command or a tool that leaves the computer (a push, a
 *           |  publish, a message, a write to a web address), starts a
 *           |  process, installs, or changes a database is named, and
 *           |  an ordinary one is not. The undo routes are the paired
 *           |  browser's alone, and a run still working cannot be
 *           |  undone.
 * ------------------------------------------------------------------
 */
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { accessFor } from '../../src/http/localAuth';
import { errorHandler } from '../../src/obs/errors';
import { MemoryRunStore } from '../../src/runs/store';
import { commandEffects, coverLine, effectsOf } from '../../src/undo/effects';
import { undoRoutes } from '../../src/undo/routes';
import { UndoService } from '../../src/undo/service';

const kinds = (cmd: string) => commandEffects(cmd).map((e) => e.kind);

describe('commands', () => {
  it('names what leaves the computer, starts a process, installs or changes a database', () => {
    expect(kinds('git push origin main')).toEqual(['push']);
    expect(kinds('git -C repo push --force')).toEqual(['push']);
    expect(kinds('npm publish --access public')).toEqual(['publish']);
    expect(kinds('docker push me/app:1')).toEqual(['publish']);
    expect(kinds("curl -X POST https://example.com/hook -d '{}'")).toEqual(['network']);
    expect(kinds('nohup node server.js &')).toEqual(['process']);
    expect(kinds('npx prisma migrate deploy')).toEqual(['database']);
    expect(commandEffects('pnpm install').map((e) => e.label)).toEqual(['pnpm install (node_modules)']);
    expect(commandEffects('pip install -r requirements.txt').map((e) => e.label)).toEqual([
      'pip install (.venv)',
    ]);
    expect(commandEffects('cargo add serde').map((e) => e.label)).toEqual(['cargo add (target)']);
  });

  it('leaves an ordinary command alone', () => {
    for (const c of [
      'ls -la',
      'git status',
      'git commit -m x',
      'cat package.json',
      'npm test',
      'curl https://example.com/a.txt',
    ])
      expect(kinds(c)).toEqual([]);
  });
});

describe('tools', () => {
  it('names a push, a message sent and a call to a connected tool; a read-only tool says nothing', () => {
    expect(effectsOf({ tool: 'git_push', action: 'git.push' }).map((e) => e.kind)).toEqual(['push']);
    expect(effectsOf({ tool: 'notify', action: 'notify.send' }).map((e) => e.kind)).toEqual(['message']);
    expect(effectsOf({ tool: 'http_post', action: 'http.post' }).map((e) => e.kind)).toEqual(['network']);
    expect(
      effectsOf({ tool: 'terminal_run', action: 'shell.exec', args: { command: 'git push' } }).map(
        (e) => e.kind,
      ),
    ).toEqual(['push']);
    expect(
      effectsOf({ tool: 'Bash', args: { command: 'sleep 5', run_in_background: true } }).map((e) => e.kind),
    ).toEqual(['process']);
    expect(effectsOf({ tool: 'mcp__files__write', mcp: true }).map((e) => e.kind)).toEqual(['tool']);
    expect(effectsOf({ tool: 'fs_write', action: 'fs.write', args: { path: 'a' } })).toEqual([]);
  });
});

describe('the sentence', () => {
  it('puts the files first and names each thing that is not undone', () => {
    const c = coverLine({
      restored: 2,
      removed: 1,
      effects: [
        { kind: 'push', label: 'a git push' },
        { kind: 'push', label: 'a git push' },
        { kind: 'install', label: 'npm install (node_modules)' },
        { kind: 'message', label: 'a message sent' },
      ],
      protectedCount: 1,
      largePaths: ['big.dat', 'bigger.dat'],
    });
    expect(c.line).toBe(
      '3 files put back. Not undone: 2 pushes, a message sent, npm install (node_modules), 1 protected file (never stored), 2 files over 25 MB (not stored).',
    );
    expect(coverLine({ restored: 0, removed: 0, effects: [], protectedCount: 0, largePaths: [] }).line).toBe(
      'No files on this computer were changed.',
    );
  });
});

describe('who may ask, and when', () => {
  it('every undo route is the paired browser’s alone', () => {
    for (const [m, p] of [
      ['POST', '/runs/run_1/undo'],
      ['POST', '/runs/run_1/undo-file'],
      ['POST', '/messages/msg_1/undo-to'],
      ['POST', '/undo/und_1/redo'],
      ['POST', '/undo/tidy'],
    ] as const)
      expect(accessFor(m, p), `${m} ${p}`).toBe('session');
    // Reading what Undo covers is open to a script with the key.
    expect(accessFor('GET', '/runs/run_1/undo')).not.toBe('session');
  });

  it('refuses a run that is still working and answers a run it has no record of', async () => {
    const runs = new MemoryRunStore();
    await runs.create({
      id: 'run_live',
      kind: 'chat_turn',
      traceId: 't'.repeat(32),
      threadId: 'thr_1',
      messageId: null,
      checkpoint: {},
    });
    const svc = new UndoService({ root: '/nonexistent/undo' });
    const app = new Hono<AppEnv>();
    app.onError(errorHandler);
    app.route('/', undoRoutes({ service: svc, runs }));
    const post = (path: string) =>
      app.request(path, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
    const live = await post('/runs/run_live/undo');
    expect(live.status).toBe(409);
    expect(((await live.json()) as { error: { code: string } }).error.code).toBe('run.already_running');
    const none = await post('/runs/run_none/undo');
    expect(none.status).toBe(404);
    expect(((await none.json()) as { error: { code: string } }).error.code).toBe('undo.nothing_recorded');
    // What Undo covers for a run with no record is a plain line, not an error.
    const cover = await app.request('/runs/run_none/undo');
    expect(((await cover.json()) as { line: string }).line).toBe('No files on this computer were changed.');
  });
});
