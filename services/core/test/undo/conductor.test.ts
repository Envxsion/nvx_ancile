/**
 * ------------------------------------------------------------------
 *  Title    |  Undo through the real conductor
 *  Ref      |  spec LB5 ("is each path called from
 *           |  something real: the conductor")
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A built-in agent turn that writes a file, through the
 *           |  real chat turn handler, the permission gate (the person
 *           |  approves the write) and the real fs tool, leaves a
 *           |  baseline and a step checkpoint, shows up in what Undo
 *           |  covers, and Undo puts the file back. Nothing in the test
 *           |  calls the undo hooks itself.
 * ------------------------------------------------------------------
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RunEvent } from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { wireUndo } from '../../src/undo/wire';
import { type Harness, harness } from '../support/harness';

let h: Harness;
let data = '';
afterEach(async () => {
  await h?.close();
  if (data) rmSync(data, { recursive: true, force: true });
});

const of = <T extends RunEvent['type']>(evs: RunEvent[], type: T) =>
  evs.filter((e): e is Extract<RunEvent, { type: T }> => e.type === type);

describe('a built-in agent turn', () => {
  it('is checkpointed around its file write, says what Undo covers, and Undo puts the file back', async () => {
    h = await harness();
    data = mkdtempSync(join(tmpdir(), 'undo-data-'));
    const undo = wireUndo({
      dataDir: data,
      tools: h.tools,
      workspace: { dir: h.dir },
      hostGuard: { guard: { diskLevel: () => 'ok' } },
      runStore: h.runs,
      threads: h.repo,
    });
    // The person's own file, there before the run.
    const target = join(h.dir, 'notes.md');
    await import('node:fs/promises').then((fs) => fs.writeFile(target, 'mine'));

    const t = await h.newThread();
    const sent = await h.send(t, '/tool fs_write {"path":"notes.md","content":"written by the agent"}');
    expect((await h.settle(sent.run_id)).status).toBe('waiting_approval');
    const ask = of(await h.eventsOf(sent.run_id), 'approval.required')[0];
    const ok = await h.call('POST', `/approvals/${ask?.approval_id}`, {
      decision: 'approve',
      scope: 'once',
    });
    expect(ok.status).toBe(200);
    expect((await h.settle(sent.run_id)).status).toBe('succeeded');
    expect(readFileSync(target, 'utf8')).toBe('written by the agent');

    // The conductor ran the tool through the registry: a baseline and one step are recorded for the run.
    const cover = await undo.service.covers(sent.run_id);
    expect(cover.files.put_back + cover.files.removed).toBe(1);
    expect(cover.folders[0]?.steps).toHaveLength(1);
    expect(cover.line).toContain('1 file put back.');

    // Undo, as the paired window would: the file is the person's again, and Redo brings the agent's back.
    const done = await undo.service.undoRun(sent.run_id);
    expect(done.state).toBe('done');
    expect(readFileSync(target, 'utf8')).toBe('mine');
    await undo.service.redo(done.undo_id as string);
    expect(readFileSync(target, 'utf8')).toBe('written by the agent');
    expect(existsSync(join(h.dir, 'notes.md'))).toBe(true);
  });
});
