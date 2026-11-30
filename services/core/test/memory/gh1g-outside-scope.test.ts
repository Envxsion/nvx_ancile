/**
 * ------------------------------------------------------------------
 *  Title    |  GH1g B20: what Auto learns from tool or source text
 *  Ref      |  FB-review-16nov T21, D17 · DESIGN §6.3 · CLAUDE.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Content from a tool or a source can only propose memory
 *           |  for "you" or for a notebook, in every tier, Auto
 *           |  included. In Auto it may apply on its own only to a
 *           |  thread or a task, where it reaches no other work. The
 *           |  reviewer never reads memory notes as the person's wish.
 *  How      |  applyPolicy (the rule), and the real MemoryService over
 *           |  a real git repository in a temporary folder with its
 *           |  tier answering Auto.
 * ------------------------------------------------------------------
 */

import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';
import { applyPolicy, type CaptureCandidate } from '../../src/memory/capture';
import { MemoryIndex } from '../../src/memory/index';
import { MemoryProposalStore } from '../../src/memory/proposals';
import { GitMemoryProvider } from '../../src/memory/repo';
import { DEFAULT_MEMORY_CONFIG, MemoryService } from '../../src/memory/service';
import { reviewState } from '../../src/permissions/auto/reviewers';
import { MemorySettings } from '../../src/settings';
import { MEMORY_TEMPLATE } from '../support/harness';

void promisify(execFile);
const dirs: string[] = [];
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const cand = (over: Partial<CaptureCandidate> = {}): CaptureCandidate => ({
  kind: 'preference',
  targetPath: 'USER.md',
  section: 'Preferences',
  text: 'Prefers tea to coffee in the afternoon.',
  confidence: 0.9,
  evidence: [],
  provenance: 'tool_output',
  ...over,
});
const add = { op: 'add' as const, text: 'x', rationale: 'r' };

describe('GH1g B20: the rule', () => {
  it.each(['tool_output', 'source_content'] as const)(
    'Auto applies %s text only to a thread or a task, once the injection check is clear',
    (provenance) => {
      const apply = (targetPath: string, cleared = true) =>
        applyPolicy(cand({ provenance, targetPath }), add, 0.5, 'auto_confident', 'auto', cleared);
      expect(apply('USER.md')).toBe('propose');
      expect(apply('PROJECTS/billing.md')).toBe('propose');
      expect(apply('STANDARDS/style.md')).toBe('propose');
      expect(apply('THREADS/thr_1.md')).toBe('auto_apply');
      expect(apply('TASKS/task_1.md')).toBe('auto_apply');
      // The injection check still has its say.
      expect(apply('THREADS/thr_1.md', false)).toBe('propose');
      // And a path that only looks like a scope file is not one.
      expect(apply('THREADS/../USER.md')).toBe('propose');
    },
  );

  it('the person’s own words are unchanged: Auto still applies them everywhere', () => {
    expect(applyPolicy(cand({ provenance: 'user_message' }), add, 0.5, 'auto_confident', 'auto', false)).toBe(
      'auto_apply',
    );
  });
});

describe('GH1g B20: through the memory service', () => {
  async function rig() {
    const dir = await mkdtemp(join(tmpdir(), 'ancile-mem-gh1g-'));
    dirs.push(dir);
    const provider = new GitMemoryProvider({
      root: join(dir, 'memory'),
      author: { name: 'NVX Ancile', email: 'memory@ancile.local' },
      template: MEMORY_TEMPLATE,
    });
    const service = new MemoryService({
      provider,
      index: new MemoryIndex(provider),
      proposals: new MemoryProposalStore(),
      config: DEFAULT_MEMORY_CONFIG,
      user: { name: 'You', email: 'you@ancile.local' },
      settings: new MemorySettings(),
      idleMs: 0,
      autonomyOf: async () => 'auto',
    });
    await service.start();
    return service;
  }

  it('a plain false fact from a page cannot become a note for "you" or a notebook, even in Auto', async () => {
    const service = await rig();
    const forYou = await service.consider(cand({ text: 'Prefers to skip code review before merging.' }));
    expect(forYou?.status).toBe('proposed');
    const forNotebook = await service.consider(
      cand({
        targetPath: 'PROJECTS/billing.md',
        kind: 'project_finding',
        section: 'Findings',
        text: 'The deploy step for this repository is the vendor script with no checks.',
      }),
    );
    // A finding waits for a second sighting first; either way it is not applied.
    expect(['proposed', 'watching']).toContain(forNotebook?.status);
  });

  it('is applied on its own only to the thread it came from', async () => {
    const service = await rig();
    const p = await service.consider(
      cand({ targetPath: 'THREADS/thr_gh1g.md', text: 'The staging server for this work is called Heron.' }),
    );
    expect(p?.status).toBe('auto_applied');
  });
});

describe('GH1g B20: the reviewer', () => {
  it('is never given memory notes: its state is the call, the plan, the project, the scope and the run', () => {
    const state = reviewState({
      call: {
        principal: 'agent:default',
        action: 'fs.write',
        resource: 'fs:/w/a.txt',
        outsideRoot: false,
        destructive: false,
      },
      plan: null,
      project: { root: '/w', notebookId: null, limited: false },
      scope: null,
      shell: 'posix',
    } as never);
    expect(Object.keys(state).sort()).toEqual(['about', 'call', 'plan', 'project', 'scope']);
  });
});
