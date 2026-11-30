/**
 * ------------------------------------------------------------------
 *  Title    |  Undo records: a failed save is told, never silent
 *  Ref      |  services/core/src/undo/records.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A run's undo record that cannot be written to disk keeps
 *           |  the run going (the record stays in memory) but is logged
 *           |  with the run id, so a lost Undo after a restart can be
 *           |  traced; the next save of the run is not held up by it.
 * ------------------------------------------------------------------
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { setLogTap } from '../../src/obs/logger';
import { Records } from '../../src/undo/records';
import type { RunRec } from '../../src/undo/types';

let dir: string;
afterEach(() => {
  setLogTap(null);
  if (dir) rmSync(dir, { recursive: true, force: true });
});

const run = (runId: string): RunRec => ({
  v: 1,
  runId,
  threadId: null,
  userMessageId: null,
  answerMessageId: null,
  engine: 'builtin',
  model: null,
  startedAt: 1,
  folders: {},
  effects: [],
});

describe('Records.save', () => {
  it('logs a save that fails, with the run id, and does not stop the run', async () => {
    dir = mkdtempSync(join(tmpdir(), 'undo-records-'));
    // The undo folder is a file, so the folder for run records cannot be made: the write throws.
    const blocked = join(dir, 'not-a-folder');
    writeFileSync(blocked, 'x');
    const records = new Records(blocked);
    const logged: Record<string, unknown>[] = [];
    setLogTap((l) => logged.push(l));

    const r = run('run_lost');
    records.put(r);
    await expect(records.save(r)).resolves.toBeUndefined();

    const told = logged.filter((l) => l.level === 'warn' && l.run_id === 'run_lost');
    expect(told).toHaveLength(1);
    expect(String(told[0]?.msg)).toContain('undo record');
    // The record is still known in memory, so Undo works until the restart.
    expect(await records.run('run_lost')).toBe(r);
    // A later save of the same run goes on to be tried (and told again), not skipped.
    await records.save(r);
    expect(logged.filter((l) => l.run_id === 'run_lost')).toHaveLength(2);
  });
});
