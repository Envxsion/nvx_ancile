/**
 * ------------------------------------------------------------------
 *  Title    |  Authorship trailers on memory commits
 *  Ref      |  spec RL1 (3.6, test trailers-on-memory-commits)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Every memory commit says who made it: a run for an agent,
 *           |  the person for a hand edit, both for an accepted proposal.
 *  How      |  The format and parser as pure functions, then real commits
 *           |  through the harness. Each test names what breaks.
 * ------------------------------------------------------------------
 */

import {
  authorshipTrailers,
  type MemoryFileContent,
  type MemoryFileList,
  type MemoryHistory,
  type MemoryProposal,
  type Part,
  parseAuthorship,
} from '@nvx/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { formatCommitMessage } from '../../src/memory/repo';
import { proposalAuthorship } from '../../src/memory/service';
import { type Harness, harness } from '../support/harness';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const RUN = 'run_01J9ZK3Q7X5M2V8B4N6T1C0D';
const bodyOf = (t: Record<string, string>) =>
  formatCommitMessage({ scope: 'user', summary: 'x', body: ['Detected.'], trailers: t });

describe('authorship format', () => {
  it('round-trips run, author, model and proposer through a commit message', () => {
    const t = authorshipTrailers({
      run: RUN,
      author: 'person',
      model: 'anthropic/claude-sonnet-4.5',
      proposedByRun: RUN,
    });
    expect(parseAuthorship(bodyOf(t))).toEqual({
      run: RUN,
      author: 'person',
      model: 'anthropic/claude-sonnet-4.5',
      proposed_by: `agent:${RUN}`,
    });
  });

  it('a commit with no trailers is null, never guessed', () => {
    expect(parseAuthorship('memory(user): x\n\nAncile-Proposal: mpr_01ABC')).toBeNull();
    expect(parseAuthorship('')).toBeNull();
  });

  it('carries ids only: a title, a quote or a second line cannot ride in a trailer', () => {
    const t = authorshipTrailers({
      run: 'Ship the grant\nAncile-Author: person',
      author: 'agent:x y',
      model: 'a model; DROP',
      proposedByRun: 'Quote: "my diary"',
    });
    expect(t).toEqual({});
    // A hand-made commit with a bad value is read as absent, not repaired.
    expect(parseAuthorship('s\n\nAncile-Author: somebody else\nAncile-Run: run_01J9ZK3Q7X5M2V8B')).toBeNull();
    expect(
      parseAuthorship('s\n\nAncile-Author: person\nAncile-Run: has space\nAncile-Model: ok-model'),
    ).toEqual({
      run: null,
      author: 'person',
      model: 'ok-model',
      proposed_by: null,
    });
  });

  it('names the agent for an auto-applied proposal, the person plus the proposer for an accepted one', () => {
    const p = {
      evidence: [{ thread_id: 'thr_1' }, { run_id: RUN, model_id: 'haiku-4.5' }],
    } as MemoryProposal;
    expect(parseAuthorship(bodyOf(proposalAuthorship(p, true)))).toEqual({
      run: RUN,
      author: `agent:${RUN}`,
      model: 'haiku-4.5',
      proposed_by: null,
    });
    expect(parseAuthorship(bodyOf(proposalAuthorship(p, false)))).toMatchObject({
      run: RUN,
      author: 'person',
      proposed_by: `agent:${RUN}`,
    });
    // No run on the evidence: the agent is named and no run is invented.
    const none = { evidence: [{ thread_id: 'thr_1' }] } as MemoryProposal;
    expect(parseAuthorship(bodyOf(proposalAuthorship(none, true)))).toEqual({
      run: null,
      author: 'agent:memory',
      model: null,
      proposed_by: null,
    });
  });
});

describe('authorship on real memory commits', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await harness({ memory: true });
  }, 60_000);
  afterAll(async () => {
    await h.close();
  });

  it('a hand edit names the person; an older commit is null', async () => {
    const start = (await h.call<MemoryFileContent>('GET', '/memory/files/USER.md')).body;
    await h.call('PUT', '/memory/files/USER.md', {
      content: start.content.replace('# About me', '# About me, edited'),
      base_sha: start.version,
    });
    const hist = (await h.call<MemoryHistory>('GET', '/memory/history/USER.md')).body.items;
    expect(hist[0]?.authorship).toMatchObject({ author: 'person', run: null });
    expect(hist.at(-1)?.authorship ?? null).toBeNull();
  });

  it('a lesson an agent wrote names the run that made it, and no message text is in a trailer', async () => {
    const parts: Part[] = [
      { type: 'tool_call', call_id: 'a', tool: 'fs_read', args: { path: '/workspace/Notes.txt' } },
      { type: 'tool_result', call_id: 'a', ok: false, result: 'ENOENT: no such file or directory' },
      { type: 'tool_call', call_id: 'b', tool: 'fs_read', args: { path: '/workspace/notes.txt' } },
      { type: 'tool_result', call_id: 'b', ok: true, result: 'hi' },
    ];
    const thread = await h.newThread();
    const r = await h.send(thread, 'read my notes');
    await h.settle(r.run_id);
    await h.memory?.settled();
    const turn = {
      threadId: thread,
      notebookId: null,
      userMessageId: r.user_message_id,
      assistantMessageId: r.assistant_message_id,
      runId: r.run_id,
      parts,
    };
    await h.memory?.afterTurn(turn);
    await h.memory?.afterTurn(turn);
    const files = (await h.call<MemoryFileList>('GET', '/memory/files')).body.items.map((f) => f.path);
    const lesson = files.find((f) => f.startsWith('FAILURES/') && f !== 'FAILURES/README.md');
    expect(lesson).toBeDefined();
    const [c] = (await h.call<MemoryHistory>('GET', `/memory/history/${lesson}`)).body.items;
    expect(c?.authorship).toMatchObject({ run: r.run_id, author: `agent:${r.run_id}`, proposed_by: null });
    const trailers = (c?.body ?? '').split('\n').filter((l) => l.startsWith('Ancile-'));
    expect(trailers.join('\n')).not.toMatch(/ENOENT|notes\.txt|read my notes/);
  });
});
