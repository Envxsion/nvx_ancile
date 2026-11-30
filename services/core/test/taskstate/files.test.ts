/**
 * ------------------------------------------------------------------
 *  Title    |  Task state: files the tools really changed
 *  Ref      |  spec RL1 (3.7, 7, HO2b) · services/core/src/taskstate/files.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The model-free writers for files: a lab run's changes
 *           |  against the copy taken before it, and Claude Code's
 *           |  write tools hashed before the edit and after it. Paths
 *           |  are relative with `/`, one spelling per file on
 *           |  Windows and macOS, nothing outside the folder is
 *           |  recorded, a refused call is `declined`, and no file
 *           |  text reaches the record.
 * ------------------------------------------------------------------
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LabFileMirror, ToolFileMirror } from '../../src/taskstate/files';
import { hashContent, TaskRecorder } from '../../src/taskstate/recorder';
import { MemoryTaskBackend, type RunStateContext, TaskStateLog } from '../../src/taskstate/store';

let dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
  dirs = [];
});
const tmp = async () => {
  const d = await mkdtemp(join(tmpdir(), 'ancile-files-'));
  dirs.push(d);
  return d;
};
const put = async (root: string, rel: string, text: string) => {
  const abs = join(root, ...rel.split('/'));
  await mkdir(join(abs, '..'), { recursive: true });
  await writeFile(abs, text);
};

function setup() {
  const log = new TaskStateLog(new MemoryTaskBackend());
  const ctx: RunStateContext = {
    runId: 'run_1',
    threadId: 'thr_1',
    notebookId: null,
    private: false,
    baseRunId: null,
    title: 'Fix it',
  };
  const recorder = new TaskRecorder(log, async () => ctx);
  return { log, recorder };
}

describe('a lab run', () => {
  it('records the files it changed with the hashes before and after, and says when an undo put them back', async () => {
    const { log, recorder } = setup();
    const mirror = new LabFileMirror(recorder);
    // What undo/labdiff.ts read against the run's baseline.
    const changes = [
      { path: 'edited.txt', before: hashContent('before'), after: hashContent('after') },
      { path: 'removed.txt', before: hashContent('will go'), after: null },
      { path: 'src/new.ts', before: null, after: hashContent('created') },
    ];
    expect(await mirror.record('run_1', changes)).toEqual(changes);
    const files = (await log.get('run_1'))?.state.files ?? [];
    expect(files.map((f) => f.path).sort()).toEqual(['edited.txt', 'removed.txt', 'src/new.ts']);
    const by = (p: string) => files.find((f) => f.path === p);
    expect(by('edited.txt')).toMatchObject({
      hash_before: hashContent('before'),
      hash_after: hashContent('after'),
      status: 'applied',
    });
    expect(by('src/new.ts')).toMatchObject({ hash_before: null, hash_after: hashContent('created') });
    expect(by('removed.txt')).toMatchObject({ hash_before: hashContent('will go'), hash_after: null });
    // The text of a file is never in the record.
    expect(JSON.stringify(await log.events('run_1'))).not.toContain('created');
    expect(JSON.stringify(await log.events('run_1'))).not.toContain('will go');

    // The undo tells the record.
    await mirror.undone('run_1', changes);
    const after = (await log.get('run_1'))?.state.files ?? [];
    expect(after.every((f) => f.status === 'reverted')).toBe(true);
    expect(after.find((f) => f.path === 'edited.txt')?.hash_after).toBe(hashContent('before'));
    // The first hash before is still the one from before the run.
    expect(after.find((f) => f.path === 'edited.txt')?.hash_before).toBe(hashContent('before'));
  });

  it('records nothing for a run that changed nothing', async () => {
    const { log, recorder } = setup();
    expect(await new LabFileMirror(recorder).record('run_1', [])).toEqual([]);
    expect(await log.get('run_1')).toBeNull();
  });
});

describe("Claude Code's write tools", () => {
  const ev = (cwd: string, input: unknown, callId = 'call_1', tool = 'Edit') => ({
    runId: 'run_1',
    callId,
    tool,
    input,
    cwd,
  });

  it('hashes the file before the edit can happen and again when the result arrives', async () => {
    const cwd = await tmp();
    await put(cwd, 'src/login.ts', 'old text');
    const { log, recorder } = setup();
    const m = new ToolFileMirror(recorder);
    const e = ev(cwd, { file_path: join(cwd, 'src', 'login.ts'), old_string: 'old', new_string: 'new' });
    await m.allowed(e);
    await put(cwd, 'src/login.ts', 'new text');
    await m.done({ ...e, ok: true });
    const f = (await log.get('run_1'))?.state.files[0];
    expect(f).toMatchObject({
      path: 'src/login.ts',
      hash_before: hashContent('old text'),
      hash_after: hashContent('new text'),
      status: 'applied',
      call_id: 'call_1',
    });
  });

  it('takes a relative path as the session folder’s, and records a file it created with no hash before', async () => {
    const cwd = await tmp();
    const { log, recorder } = setup();
    const m = new ToolFileMirror(recorder);
    const e = ev(cwd, { file_path: 'docs/new.md', content: 'hello' }, 'call_2', 'Write');
    await m.allowed(e);
    await put(cwd, 'docs/new.md', 'hello');
    await m.done({ ...e, ok: true });
    expect((await log.get('run_1'))?.state.files[0]).toMatchObject({
      path: 'docs/new.md',
      hash_before: null,
      hash_after: hashContent('hello'),
      status: 'applied',
    });
  });

  it('records a refused call as declined with the file as it was, and a failed call as nothing', async () => {
    const cwd = await tmp();
    await put(cwd, 'a.ts', 'text');
    const { log, recorder } = setup();
    const m = new ToolFileMirror(recorder);
    await m.denied(ev(cwd, { file_path: join(cwd, 'a.ts') }, 'call_3'));
    expect((await log.get('run_1'))?.state.files[0]).toMatchObject({
      path: 'a.ts',
      status: 'declined',
      hash_before: hashContent('text'),
      hash_after: null,
    });
    const failed = ev(cwd, { file_path: join(cwd, 'b.ts') }, 'call_4');
    await m.allowed(failed);
    await m.done({ ...failed, ok: false });
    expect((await log.get('run_1'))?.state.files.map((f) => f.path)).toEqual(['a.ts']);
  });

  it('ignores a path outside the folder and a tool that writes nothing', async () => {
    const cwd = await tmp();
    const other = await tmp();
    await put(other, 'x.ts', 'x');
    const { log, recorder } = setup();
    const m = new ToolFileMirror(recorder);
    const outside = ev(cwd, { file_path: join(other, 'x.ts') }, 'call_5');
    await m.allowed(outside);
    await m.done({ ...outside, ok: true });
    const read = ev(cwd, { file_path: join(cwd, 'a.ts') }, 'call_6', 'Read');
    await m.allowed(read);
    await m.done({ ...read, ok: true });
    await m.denied(ev(cwd, { file_path: join(other, 'x.ts') }, 'call_7'));
    expect(await log.get('run_1')).toBeNull();
  });

  it('keeps one spelling of a file where the disk ignores capitals', async () => {
    if (process.platform !== 'win32' && process.platform !== 'darwin') return;
    const cwd = await tmp();
    await put(cwd, 'Src/Login.ts', 'one');
    const { log, recorder } = setup();
    const m = new ToolFileMirror(recorder);
    const first = ev(cwd, { file_path: join(cwd, 'Src', 'Login.ts') }, 'call_8');
    await m.allowed(first);
    await put(cwd, 'Src/Login.ts', 'two');
    await m.done({ ...first, ok: true });
    const second = ev(cwd, { file_path: join(cwd, 'src', 'login.ts') }, 'call_9');
    await m.allowed(second);
    await put(cwd, 'Src/Login.ts', 'three');
    await m.done({ ...second, ok: true });
    const files = (await log.get('run_1'))?.state.files ?? [];
    expect(files).toHaveLength(1);
    expect(files[0]?.path).toBe('Src/Login.ts');
    expect(files[0]?.hash_before).toBe(hashContent('one'));
    expect(files[0]?.hash_after).toBe(hashContent('three'));
  });
});
