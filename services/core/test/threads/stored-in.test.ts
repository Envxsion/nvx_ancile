/**
 * ------------------------------------------------------------------
 *  Title    |  Where a thread is stored, and cleaning up the engine copy
 *  Ref      |  ROADMAP CS1
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The Stored in line names Ancile's folder and each engine
 *           |  copy; a clean-up deletes only what Ancile made for this
 *           |  thread, asks first, and leaves yours, excluded, busy and
 *           |  outside files alone.
 * ------------------------------------------------------------------
 */

import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CleanEngineCopiesRequest } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MessageRecord, ThreadRecord } from '../../src/threads/repo';
import { type StoredInDeps, StoredInService } from '../../src/threads/stored-in';

const SID = (n: number) => `0000000${n}-aaaa-bbbb-cccc-000000000000`;
let root: string;
let proj: string;
let patched: unknown[];
let forgotten: string[];

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ancile-storedin-'));
  proj = join(root, 'claude', 'projects');
  await mkdir(join(proj, 'p1'), { recursive: true });
  patched = [];
  forgotten = [];
});
afterEach(() => rm(root, { recursive: true, force: true }));

const put = async (n: number) => {
  const p = join(proj, 'p1', `${SID(n)}.jsonl`);
  await writeFile(p, '{"x":1}\n');
  return p;
};
const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );

const bare = (notebook: string | null = null) =>
  ({ id: 'thr_1', workspace_id: 'ws', notebook_id: notebook, settings: {} }) as unknown as ThreadRecord;
function thread(over: Record<string, unknown> = {}, notebook: string | null = null): ThreadRecord {
  return {
    id: 'thr_1',
    workspace_id: 'ws',
    notebook_id: notebook,
    settings: { claude_code: { session_id: SID(1), cwd: '/work', started_in: 'ancile', ...over } },
  } as unknown as ThreadRecord;
}
const ans = (sid: string, live: boolean, model = 'claude-code/x'): MessageRecord =>
  ({
    id: `m${sid}${live}`,
    role: 'assistant',
    model_id: model,
    deleted_at: null,
    provenance: { claude_code: { session_id: sid, live } },
  }) as unknown as MessageRecord;

function svc(t: ThreadRecord, msgs: MessageRecord[], o: Partial<StoredInDeps> = {}) {
  return new StoredInService({
    workspaceId: 'ws',
    dataDir: join(root, 'data'),
    threads: {
      getThread: async (id: string) => (id === t.id ? t : null),
      messages: async () => msgs,
      patchThread: async (_id: string, p: unknown) => void patched.push(p),
    } as unknown as StoredInDeps['threads'],
    sessions: async () => [],
    forgetSession: async (id) => void forgotten.push(id),
    claudeDir: () => join(root, 'claude'),
    projectsDir: async () => proj,
    excluded: async () => false,
    busy: async () => false,
    notebookPrivate: async () => false,
    ...o,
  });
}
const go = { confirm: true as const, include_yours: false };

describe('Stored in (CS1)', () => {
  it('names Ancile always, and no engine when only models answered', async () => {
    const r = await svc(bare(), []).storedIn('thr_1');
    expect(r.ancile.folder).toContain('data');
    expect(r.engines).toEqual([]);
    expect(r.model_mode_only).toBe(false);
  });
  it('says Claude Code answered as a model, run without saving a session', async () => {
    const r = await svc(bare(), [
      {
        id: 'm',
        role: 'assistant',
        model_id: 'claude-code/x',
        deleted_at: null,
        provenance: null,
      } as unknown as MessageRecord,
    ]).storedIn('thr_1');
    expect(r.engines).toEqual([]);
    expect(r.model_mode_only).toBe(true);
  });
  it('lists the session file with its path and size', async () => {
    const p = await put(1);
    const r = await svc(thread(), []).storedIn('thr_1');
    expect(r.engines[0]?.folder).toBe(join(root, 'claude'));
    expect(r.engines[0]?.always_saves).toBe(true);
    expect(r.engines[0]?.copies[0]).toMatchObject({ path: p, exists: true, made_here: true, keep: null });
    expect(r.engines[0]?.copies[0]?.bytes).toBeGreaterThan(0);
  });
  it('shows a session whose file is gone as not there', async () => {
    const r = await svc(thread(), []).storedIn('thr_1');
    expect(r.engines[0]?.copies[0]).toMatchObject({ exists: false, path: null });
  });
  it('refuses a thread from another workspace', async () => {
    const other = { ...thread(), workspace_id: 'other' } as ThreadRecord;
    await expect(svc(other, []).storedIn('thr_1')).rejects.toMatchObject({ status: 404 });
  });
  it('flags a private notebook only when an engine holds a copy', async () => {
    await put(1);
    const priv = { notebookPrivate: async () => true };
    expect((await svc(thread({}, 'nb'), [], priv).storedIn('thr_1')).private_flag).toBe(true);
    expect((await svc(bare('nb'), [], priv).storedIn('thr_1')).private_flag).toBe(false);
  });
});

describe('Clean up the engine copy (CS1)', () => {
  it('needs confirm: true', () => {
    expect(CleanEngineCopiesRequest.safeParse({}).success).toBe(false);
    expect(CleanEngineCopiesRequest.safeParse({ confirm: false }).success).toBe(false);
  });
  it('deletes the copy Ancile made and its side folder, forgets it, and starts fresh next turn', async () => {
    const p = await put(1);
    const side = join(proj, 'p1', SID(1));
    await mkdir(side);
    await writeFile(join(side, 'a.txt'), 'x');
    const other = await put(2);
    const r = await svc(thread(), []).clean('thr_1', go);
    expect(r.deleted).toEqual([SID(1)]);
    expect(r.fresh_next).toBe(true);
    expect(await exists(p)).toBe(false);
    expect(await exists(side)).toBe(false);
    expect(await exists(other)).toBe(true);
    expect(forgotten).toEqual([SID(1)]);
    expect(patched).toHaveLength(1);
  });
  it('leaves a session you started in the terminal unless you tick it', async () => {
    const p = await put(1);
    const t = thread({ started_in: 'terminal' });
    const r = await svc(t, [ans(SID(1), false)]).clean('thr_1', go);
    expect(r.deleted).toEqual([]);
    expect(r.kept).toEqual([{ session_id: SID(1), keep: 'yours' }]);
    expect(await exists(p)).toBe(true);
    const r2 = await svc(t, [ans(SID(1), false)]).clean('thr_1', { ...go, include_yours: true });
    expect(r2.deleted).toEqual([SID(1)]);
    expect(await exists(p)).toBe(false);
  });
  it('treats a terminal session continued here as yours', async () => {
    await put(1);
    const t = thread({ started_in: 'terminal' });
    const r = await svc(t, [ans(SID(1), true), ans(SID(1), false)]).storedIn('thr_1');
    expect(r.engines[0]?.copies[0]?.keep).toBe('yours');
  });
  it('never touches a folder you excluded', async () => {
    const p = await put(1);
    const r = await svc(thread(), [], { excluded: async () => true }).clean('thr_1', {
      ...go,
      include_yours: true,
    });
    expect(r.deleted).toEqual([]);
    expect(r.kept[0]?.keep).toBe('excluded');
    expect(await exists(p)).toBe(true);
  });
  it('refuses with stored_in.busy while the session is answering, deleting nothing', async () => {
    const p = await put(1);
    await expect(svc(thread(), [], { busy: async () => true }).clean('thr_1', go)).rejects.toMatchObject({
      code: 'stored_in.busy',
      status: 409,
    });
    expect(await exists(p)).toBe(true);
  });
  it('never follows a link out of the projects folder', async () => {
    const outside = join(root, 'precious.jsonl');
    await writeFile(outside, 'keep me');
    try {
      await symlink(outside, join(proj, 'p1', `${SID(1)}.jsonl`));
    } catch {
      return; // links need a privilege on some Windows set-ups
    }
    const r = await svc(thread(), []).clean('thr_1', { ...go, include_yours: true });
    expect(r.deleted).toEqual([]);
    expect(r.kept[0]?.keep).toBe('outside');
    expect(await readFile(outside, 'utf8')).toBe('keep me');
  });
  it('does not look up a malformed session id', async () => {
    const r = await svc(thread({ session_id: '../../etc/passwd' }), []).clean('thr_1', go);
    expect(r.deleted).toEqual([]);
  });
  it('keeps going past something that is not a plain file, and names what it left', async () => {
    const p1 = join(proj, 'p1', `${SID(1)}.jsonl`);
    await mkdir(p1);
    const p2 = await put(2);
    const r = await svc(thread(), [ans(SID(2), true)]).clean('thr_1', go);
    expect(r.deleted).toEqual([SID(2)]);
    expect(r.kept).toEqual([{ session_id: SID(1), keep: 'outside' }]);
    expect(await exists(p2)).toBe(false);
    expect(await exists(p1)).toBe(true);
  });
});
