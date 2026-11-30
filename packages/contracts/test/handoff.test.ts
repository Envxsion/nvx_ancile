/**
 * The resume and handoff contracts: a check line always says what to do, what a harness takes is declared (Claude
 * Code everything as text, a GPU node only its task), the export refuses stray fields, and the merge default is the
 * branch you came from.
 */
import { describe, expect, it } from 'vitest';
import { MergeThreadsRequest } from '../src/branching';
import {
  EXPORT_PARTS,
  HARNESS_CONSUMES,
  HARNESS_IDS,
  HandoverRequest,
  HandToRequest,
  RESUME_CODES,
  ResumeCheck,
  ResumeLine,
  ResumeRequest,
  RunRecordExport,
  UndoFileRequest,
} from '../src/handoff';

describe('what a harness takes', () => {
  it('names every part either as native, as text or not at all, and never twice', () => {
    for (const id of HARNESS_IDS) {
      const c = HARNESS_CONSUMES[id];
      expect(c.harness).toBe(id);
      const all = [...c.native, ...c.as_text];
      expect(new Set(all).size).toBe(all.length);
      for (const p of all) expect(EXPORT_PARTS).toContain(p);
    }
  });

  it('gives Claude Code the whole record as text and a GPU node only its task', () => {
    expect(HARNESS_CONSUMES.claude_code.native).toEqual([]);
    expect([...HARNESS_CONSUMES.claude_code.as_text].sort()).toEqual([...EXPORT_PARTS].sort());
    const gpu = [...HARNESS_CONSUMES.gpu_node.native, ...HARNESS_CONSUMES.gpu_node.as_text].sort();
    expect(gpu).toEqual(['goal', 'next']);
  });
});

describe('the exported record', () => {
  const ok = {
    v: 1,
    run_id: 'run_1',
    thread_id: 'thr_1',
    exported_at: '2026-11-04T00:00:00.000Z',
    goal: 'Fix the login',
    plan: [],
    decisions: [{ what: 'Keep the cookie name', why: 'Other apps read it' }],
    files: [{ path: 'src/a.ts', status: 'applied', hash_after: 'sha256:abcdef' }],
    open_items: [{ kind: 'question', text: 'Which port?' }],
    next: null,
    may_have_run: [{ step: 2, tool: 'shell' }],
    notes: [],
    sources: [],
    summary: null,
    parts: ['goal', 'decisions', 'files', 'open_items', 'steps'],
  };

  it('reads version 1 and refuses another version', () => {
    expect(RunRecordExport.safeParse(ok).success).toBe(true);
    expect(RunRecordExport.safeParse({ ...ok, v: 2 }).success).toBe(false);
  });

  it('carries no grant and no approval outcome', () => {
    expect(Object.keys(RunRecordExport.shape).some((k) => /grant|approval/.test(k))).toBe(false);
  });
});

describe('the resume check', () => {
  it('has a code for every line, and a line says what differs and what to do', () => {
    expect(RESUME_CODES).toContain('may_have_run');
    expect(RESUME_CODES).toContain('folder_gone');
    const line = ResumeLine.parse({
      code: 'file_changed',
      severity: 'asks',
      text: 'src/a.ts is not the file the run left.',
      todo: 'Read it again.',
      subject: 'src/a.ts',
    });
    expect(line.todo.length).toBeGreaterThan(0);
    expect(
      ResumeLine.safeParse({ code: 'made_up', severity: 'asks', text: 'x', todo: 'y', subject: null })
        .success,
    ).toBe(false);
  });

  it('reads back what it writes', () => {
    const c = {
      run_id: 'run_1',
      thread_id: 'thr_1',
      checked_at: '2026-11-04T00:00:00.000Z',
      status: 'interrupted',
      clear: true,
      lines: [],
      may_have_run: [],
      regated: [],
      can_resume: true,
      needs_folder: false,
    };
    expect(ResumeCheck.parse(c)).toEqual(c);
  });

  it('takes a resume request that says whether the lines were read, and nothing else', () => {
    expect(ResumeRequest.parse({})).toEqual({ acknowledged: false });
    expect(ResumeRequest.safeParse({ acknowledged: true, force: true }).success).toBe(false);
  });
});

describe('requests', () => {
  it('names the harness from a closed list', () => {
    expect(HandToRequest.safeParse({ harness: 'claude_code' }).success).toBe(true);
    expect(HandToRequest.safeParse({ harness: 'anywhere' }).success).toBe(false);
  });

  it('asks for the run and revision the person saw, so a stale handover is refused', () => {
    expect(HandoverRequest.safeParse({ model_id: 'x/y' }).success).toBe(false);
    expect(
      HandoverRequest.safeParse({ model_id: 'x/y', run_id: 'run_1', rev: 3, critical: true }).success,
    ).toBe(true);
  });

  it('puts one file back only by a relative path inside the folder', () => {
    expect(UndoFileRequest.safeParse({ path: 'src/a.ts' }).success).toBe(true);
    for (const bad of ['../a.ts', '/etc/passwd', 'C:/x', 'a\\b']) {
      expect(UndoFileRequest.safeParse({ path: bad }).success).toBe(false);
    }
  });
});

describe('merge', () => {
  it('keeps the state of the branch you came from unless a side is named', () => {
    const base = { thread_id: 't', a: 'a', b: 'b', strategy: 'manual' as const };
    expect(MergeThreadsRequest.parse(base).task_state).toBe('current');
    expect(MergeThreadsRequest.parse({ ...base, task_state: 'b' }).task_state).toBe('b');
    expect(MergeThreadsRequest.safeParse({ ...base, task_state: 'both' }).success).toBe(false);
  });
});
