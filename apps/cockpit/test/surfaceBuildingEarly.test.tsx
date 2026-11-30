/**
 * GEN2: the wireframe starts when the model begins a surface_emit call (tool.call.started), switches its skeleton as
 * the arguments name the kind (tool.call.args), and hands over once to the whole call (tool.call). Mounted the way the
 * app mounts it: the run's own fold() makes the part, the thread's own tool step draws it, and the bar's own reducer
 * and answer view draw the bar.
 */

import type { KeystoneAnswerEvent, RunEvent } from '@nvx/contracts';
import { act, render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { AnswerView } from '../src/keystone/AnswerView';
import { IDLE, reduce } from '../src/keystone/ask';
import { fold, type LiveTurn } from '../src/lib/run';
import { resetBuilding } from '../src/surfaces/building/pending';
import { loadToolStepCards, ToolStep } from '../src/thread/ToolStepLazy';
import type { ToolCall } from '../src/thread/ToolSteps';

await loadToolStepCards();

const blank: LiveTurn = {
  runId: 'r',
  threadId: 'thr_1',
  messageId: 'm1',
  parts: [],
  status: 'running',
  modelId: null,
  modelName: null,
  fallback: null,
  waking: null,
  approvalId: null,
  approvals: {},
  error: null,
  done: false,
  lastSeq: 0,
  startedAt: null,
  calls: {},
  streamedChars: 0,
  reportedTokens: null,
  activity: null,
};
let seq = 0;
const ev = (e: Record<string, unknown>) =>
  ({ seq: ++seq, at: '2026-11-25T01:00:00.000Z', ...e }) as unknown as RunEvent;
const started = (id = 'c1') => ev({ type: 'tool.call.started', call_id: id, tool: 'surface_emit' });
const args = (partial: string, id = 'c1') => ev({ type: 'tool.call.args', call_id: id, partial });
const whole = (id = 'c1') =>
  ev({
    type: 'tool.call',
    call_id: id,
    tool: 'surface_emit',
    args_preview: { kind: 'chart', spec: { series: [] } },
    tier: 'safe',
    title: 'Drew a chart',
  });
const run = (...events: RunEvent[]) => events.reduce(fold, blank);
const callOf = (t: LiveTurn): ToolCall => t.parts.find((p) => p.type === 'tool_call') as ToolCall;
const mount = (t: LiveTurn) =>
  render(<ToolStep call={callOf(t)} result={undefined} waiting={false} folded live />);
const wires = (c: HTMLElement) => c.querySelectorAll('[data-building]');
const kindOf = (c: HTMLElement) => c.querySelector('[data-building]')?.getAttribute('data-kind');

beforeEach(() => {
  seq = 0;
  resetBuilding();
});

describe('the thread, from the start of the call', () => {
  it('shows the wireframe on tool.call.started, before any tool.call', async () => {
    const t = run(started());
    expect(t.parts).toHaveLength(1);
    const { container } = mount(t);
    await waitFor(() => expect(wires(container)).toHaveLength(1));
    expect(container.textContent).toContain('Drawing a card');
  });

  it('switches the skeleton as soon as the kind is named, and not before its closing quote', async () => {
    const view = mount(run(started(), args('{"kind":"ch')));
    await waitFor(() => expect(kindOf(view.container)).toBe('generic'));
    view.unmount();
    const named = mount(run(started(), args('{"kind":"chart","spec":{"ser')));
    await waitFor(() => expect(kindOf(named.container)).toBe('chart'));
    expect(named.container.textContent).toContain('Drawing a chart');
  });

  it('hands over to the whole call once: one wireframe, no flicker, the step keeps its place', async () => {
    const early = run(started(), args('{"kind":"chart","sp'));
    const view = mount(early);
    await waitFor(() => expect(wires(view.container)).toHaveLength(1));
    const first = view.container.querySelector('[data-building]');
    const full = fold(early, whole());
    expect(full.parts.filter((p) => p.type === 'tool_call')).toHaveLength(1);
    expect(full.early).toEqual({});
    expect(full.calls.c1?.title).toBe('Drew a chart');
    act(() => view.rerender(<ToolStep call={callOf(full)} result={undefined} waiting={false} folded live />));
    expect(wires(view.container)).toHaveLength(1);
    // The same element, not a new one: nothing was redrawn.
    expect(view.container.querySelector('[data-building]')).toBe(first);
    expect(kindOf(view.container)).toBe('chart');
  });

  it('is idempotent when a reconnect replays the same events', () => {
    const once = run(started(), args('{"kind":"chart"'), whole());
    const again = [started(), args('{"kind":"chart"'), whole()].reduce(fold, once);
    expect(again.parts.filter((p) => p.type === 'tool_call')).toHaveLength(1);
  });

  it('draws nothing for a call that never came whole once the run is done', () => {
    const t = run(started(), args('{"kind":"form"'), ev({ type: 'done' }));
    expect(t.parts.filter((p) => p.type === 'tool_call')).toHaveLength(0);
  });

  it('ignores args for a call it never saw begin', () => {
    expect(run(args('{"kind":"chart"')).parts).toHaveLength(0);
  });
});

describe('the bar, from the start of the surface', () => {
  const answer: Extract<KeystoneAnswerEvent, { type: 'start' }> = {
    type: 'start',
    model: null,
    private: false,
    read: { notebook: false, thread: false, note: false },
    citations: [],
  };
  const view = (state: typeof IDLE) =>
    render(
      <AnswerView
        state={state}
        onBack={() => {}}
        onOpenThread={() => {}}
        onOpenCitation={() => {}}
        opening={false}
      />,
    );

  it('holds a wireframe in the box from surface_building until surface_open', async () => {
    const s = reduce(reduce({ ...IDLE, phase: 'asking' }, answer), { type: 'surface_building' });
    expect(s.building).toEqual({ kind: null });
    const { container, rerender } = view(s);
    await waitFor(() => expect(container.querySelectorAll('[data-building]').length).toBeGreaterThan(0));
    expect(container.querySelector('.keystone__surface')?.getAttribute('data-box')).toBe('regular');
    const named = reduce(s, { type: 'surface_building', kind: 'chart' });
    expect(named.building).toEqual({ kind: 'chart' });
    rerender(
      <AnswerView
        state={named}
        onBack={() => {}}
        onOpenThread={() => {}}
        onOpenCitation={() => {}}
        opening={false}
      />,
    );
    expect(container.querySelector('.keystone__surface')?.getAttribute('data-box')).toBe('tall');
  });

  it('never draws one for a plain answer, and ends at done, error and surface_open', () => {
    const plain = reduce(reduce({ ...IDLE, phase: 'asking' }, answer), { type: 'delta', text: 'Hello' });
    expect(plain.building ?? null).toBeNull();
    expect(view(plain).container.querySelectorAll('.keystone__surface')).toHaveLength(0);
    const b = reduce(plain, { type: 'surface_building', kind: 'form' });
    expect(
      reduce(b, { type: 'done', model_id: 'm', cited: [], input_tokens: 1, output_tokens: 1, cost_usd: null })
        .building,
    ).toBeNull();
    expect(reduce(b, { type: 'error', error: { code: 'x', title: 't', hint: 'h' } }).building).toBeNull();
  });
});
