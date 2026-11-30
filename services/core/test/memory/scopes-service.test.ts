/**
 * ------------------------------------------------------------------
 *  Title    |  Thread and task notes through the real memory service (M5)
 *  Ref      |  ROADMAP 0.2.0 M5
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A thread's notes are offered to that thread only; a
 *           |  finished run retires its task file; merging a thread
 *           |  carries its notes to the new one.
 *  How      |  The test harness with memory on; files written by hand.
 * ------------------------------------------------------------------
 */

import type { MemoryFileContent } from '@nvx/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Harness, harness } from '../support/harness';

let h: Harness;
beforeAll(async () => {
  h = await harness({ memory: true });
});
afterAll(async () => {
  await h.close();
});

const mem = () => h.memory as NonNullable<typeof h.memory>;
const note = (title: string, text: string) =>
  `---\ntype: threads\nscope: thread\n---\n# ${title}\n\n## Notes\n\n- ${text}\n`;
const put = (path: string, content: string) =>
  h.call('PUT', `/memory/files/${path}`, { content, base_sha: null });
const get = (path: string) => h.call<MemoryFileContent>('GET', `/memory/files/${path}`);
const pack = (threadId: string, taskId?: string) =>
  mem().pack({ notebookId: null, modelId: 'm', contextWindow: 200_000, query: 'anything', threadId, taskId });

describe('thread and task notes (M5)', () => {
  it('offers a thread its own notes and nobody else', async () => {
    await put('THREADS/thr_a.md', note('Thread A', 'Answer in French here.'));
    expect((await pack('thr_a')).text).toContain('Answer in French here.');
    expect((await pack('thr_b')).text).not.toContain('Answer in French here.');
    expect((await pack('thr_a', 'task_x')).text).toContain('Answer in French here.');
  });

  it('retires a finished task file in one commit', async () => {
    await put('TASKS/task_done.md', note('Task', 'Use the staging server.').replace(/thread/g, 'task'));
    expect((await pack('thr_a', 'task_done')).text).toContain('Use the staging server.');
    expect(await mem().retireTask('task_done')).toBe(true);
    expect((await get('TASKS/task_done.md')).status).toBe(404);
    expect((await pack('thr_a', 'task_done')).text).not.toContain('Use the staging server.');
  });

  it("carries a thread's notes into the thread it was merged into, and keeps the source", async () => {
    await put('THREADS/thr_src.md', note('Source', 'Keep answers short.'));
    expect(await mem().mergeThreadScope('thr_src', 'thr_dst')).toBe(1);
    expect((await pack('thr_dst')).text).toContain('Keep answers short.');
    expect((await pack('thr_src')).text).toContain('Keep answers short.');
    expect(await mem().mergeThreadScope('thr_src', 'thr_dst')).toBe(0);
  });
});
