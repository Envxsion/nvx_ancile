/**
 * The tool that draws a card reads as one plain line, never as its own
 * answer (PX3 item 3): thread/ToolSteps.tsx describe() and resultLine().
 */
import { describe, expect, it } from 'vitest';
import {
  describe as describeStep,
  oneLiner,
  resultLine,
  type ToolCall,
  type ToolResult,
} from '../src/thread/ToolSteps';

const call = (kind: string, spec: unknown = {}): ToolCall =>
  ({ type: 'tool_call', call_id: 'c1', tool: 'surface_emit', args: { kind, spec } }) as unknown as ToolCall;
const answer = {
  type: 'tool_result',
  call_id: 'c1',
  ok: true,
  result: { ok: true, block: '```ancile-surface\nsf_x\n```' },
  duration_ms: 800,
} as unknown as ToolResult;
const failed = { ...answer, ok: false, result: 'Not drawn: a form needs fields.' } as unknown as ToolResult;

describe('surface_emit step', () => {
  it('says what was drawn in one plain line', () => {
    expect(oneLiner(describeStep(call('chart'), answer, 'ok', null))).toBe('Drew a chart');
    expect(oneLiner(describeStep(call('choices'), answer, 'ok', null))).toBe('Asked a question');
    expect(oneLiner(describeStep(call('plan'), answer, 'ok', null))).toBe('Showed a plan');
    expect(oneLiner(describeStep(call('chart'), undefined, 'running', null))).toBe('Drawing a chart');
  });

  it('says a failed try plainly', () => {
    expect(oneLiner(describeStep(call('form'), failed, 'failed', null))).toBe('Tried a form');
  });

  it('shows nothing of the tool answer under the line', () => {
    expect(resultLine(call('chart'), answer, 'ok')).toBeNull();
    expect(resultLine(call('form'), failed, 'failed')).toBeNull();
  });

  it('reads a guide request as reading, not drawing', () => {
    const guide = {
      type: 'tool_call',
      call_id: 'c2',
      tool: 'surface_emit',
      args: { kind: 'chart' },
    } as unknown as ToolCall;
    expect(oneLiner(describeStep(guide, answer, 'ok', null))).toBe('Read how to draw a chart');
  });
});
