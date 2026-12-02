/**
 * ------------------------------------------------------------------
 *  Title    |  A real git memory and its transfer, for the in-memory
 *           |  Core
 *  Ref      |  LF1 · moved out of harness.ts unchanged
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Build the memory service and the export and import
 *           |  service over a git repository in the harness folder,
 *           |  seeded from memory-template/.
 *  How      |  memoryOver is called only when the test asked for
 *           |  memory. It starts the service and returns both objects;
 *           |  nothing else in the harness touches git.
 *  Note     |  When the test has a task state, a note a run proposed is
 *           |  told to it, as in the app.
 * ------------------------------------------------------------------
 */

import { join } from 'node:path';
import type { MemoryEventBus } from '../../src/events/bus';
import type { Gateway } from '../../src/gateway/gateway';
import type { ModelRegistry } from '../../src/gateway/registry';
import { MemoryIndex } from '../../src/memory/index';
import { utilityFrom } from '../../src/memory/llm';
import { MemoryProposalStore } from '../../src/memory/proposals';
import { GitMemoryProvider } from '../../src/memory/repo';
import { DEFAULT_MEMORY_CONFIG, MemoryService } from '../../src/memory/service';
import { MemoryTransfer } from '../../src/memory/transfer';
import type { MemorySettings } from '../../src/settings';
import type { MemoryThreadRepo } from '../../src/threads/repo';
import { MEMORY_TEMPLATE } from './harness-consts';
import type { HarnessOptions } from './harness-options';
import type { taskStateOver } from './task-state';

export async function memoryOver(d: {
  dir: string;
  opts: Pick<HarnessOptions, 'memoryNotebook' | 'memoryNow' | 'memoryNotebooks' | 'memoryReadOnly'>;
  settings: MemorySettings;
  bus: MemoryEventBus;
  task: ReturnType<typeof taskStateOver> | null;
  gateway: Gateway;
  registry: ModelRegistry;
  repo: MemoryThreadRepo;
}): Promise<{ memory: MemoryService; memoryTransfer: MemoryTransfer }> {
  const { dir, opts, settings, bus, task, gateway, registry, repo } = d;
  const memoryProvider = new GitMemoryProvider({
    root: join(dir, 'memory'),
    author: { name: 'NVX Ancile', email: 'memory@ancile.local' },
    template: MEMORY_TEMPLATE,
  });
  const memoryIndex = new MemoryIndex(memoryProvider);
  const memoryProposals = new MemoryProposalStore();
  const memory = new MemoryService({
    provider: memoryProvider,
    index: memoryIndex,
    proposals: memoryProposals,
    config: DEFAULT_MEMORY_CONFIG,
    user: { name: 'You', email: 'you@ancile.local' },
    settings,
    bus,
    ...(task && {
      onRunProposal: async (e: {
        runId: string;
        proposalId: string;
        targetPath: string;
        commit: string | null;
        applied: boolean;
      }) => {
        await task.recorder.mirrorMemoryProposal(e.runId, e.proposalId);
        if (e.applied && e.commit)
          await task.recorder.mirrorNote(e.runId, e.targetPath.slice(0, 120), e.commit);
      },
    }),
    utility: utilityFrom({ gateway, registry, promptsDir: join(dir, 'no-prompts') }),
    threads: repo,
    notebook: opts.memoryNotebook ?? (async (id) => ({ id, slug: 'test-notebook', title: 'Test notebook' })),
    ...(opts.memoryNow && { now: opts.memoryNow }),
    // Whose a notebook's memory file is (moving an entry out of a private one asks first).
    ...(opts.memoryNotebooks && { notebooks: async () => opts.memoryNotebooks ?? [] }),
    // Tests sweep for passive memory themselves; no timers left running.
    idleMs: 0,
  });
  await memory.start();
  const memoryTransfer = new MemoryTransfer({
    service: memory,
    provider: memoryProvider,
    index: memoryIndex,
    proposals: memoryProposals,
    user: { name: 'You', email: 'you@ancile.local' },
    notebooks: async () => opts.memoryNotebooks ?? [],
    memoryWritable: async (id) => !opts.memoryReadOnly?.includes(id),
  });
  return { memory, memoryTransfer };
}
