/**
 * ------------------------------------------------------------------
 *  Title    |  The "May have run" tag in a resume check
 *  Ref      |  drawer/ResumeLines.tsx · styles/taskstate.css
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  The words "May have run" wore .task__mark, a 6px dot, so
 *           |  in the cut-off answer card their letters stacked one per
 *           |  line over the text beside them. They are a worded tag.
 * ------------------------------------------------------------------
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ResumeCheck } from '@nvx/contracts';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ResumeLines } from '../src/drawer/ResumeLines';

const check = {
  run_id: 'run_1',
  thread_id: 'thr_1',
  checked_at: '2026-11-25T02:31:00.000Z',
  status: 'interrupted',
  clear: false,
  lines: [
    {
      severity: 'warns',
      code: 'may_have_run',
      text: 'Step 3 (tool_call) may have run before the run stopped.',
      todo: 'Check its result. It will not run again unless you ask for it.',
    },
  ],
  may_have_run: [{ step: 3, tool: 'tool_call' }],
  regated: [],
  can_resume: true,
  needs_folder: false,
} as unknown as ResumeCheck;

describe('the "May have run" tag', () => {
  it('is a worded tag, not the 6px dot', () => {
    render(<ResumeLines check={check} />);
    const tag = screen.getByText('May have run');
    expect(tag.className).toBe('task__flag');
    expect(tag.className).not.toContain('task__mark');
  });

  it('keeps its words on one line and never shrinks', () => {
    const css = readFileSync(join(__dirname, '..', 'src', 'styles', 'taskstate.css'), 'utf8');
    const rule = /\.task__flag\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toMatch(/white-space:\s*nowrap/);
    expect(rule).toMatch(/flex:\s*none/);
    expect(rule).not.toMatch(/width:\s*6px/);
  });
});
