/**
 * ------------------------------------------------------------------
 *  Title    |  The UI signal bus
 *  Ref      |  UR2 · runtime/signals.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Topics are typed and checked, only the Cockpit emits an
 *           |  Ancile topic (an extension emits under its own name),
 *           |  and a private signal never leaves the window.
 * ------------------------------------------------------------------
 */

import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { feedFromCore } from '../src/runtime/signalFeed';
import { emit, lastSignal, resetSignals, subscribe, tap, useSignal } from '../src/runtime/signals';

beforeEach(() => resetSignals());
afterEach(() => resetSignals());

describe('emit and subscribe', () => {
  it('deliver a typed payload to a subscriber, and keep the last one', () => {
    const seen = vi.fn();
    subscribe('agents.working', (m) => seen(m.payload.count));
    emit('agents.working', { count: 3 });
    expect(seen).toHaveBeenCalledWith(3);
    expect(lastSignal('agents.working')?.payload).toEqual({ count: 3 });
  });

  it('stop delivering once unsubscribed', () => {
    const seen = vi.fn();
    const off = subscribe('agents.working', seen);
    off();
    emit('agents.working', { count: 1 });
    expect(seen).not.toHaveBeenCalled();
  });

  it('refuse a payload that does not match the topic', () => {
    expect(() => emit('agents.working', { count: -2 } as never)).toThrow(/did not match its schema/);
    expect(() => emit('factcheck.verdict', { check: 'c', verdict: 'maybe' } as never)).toThrow();
  });

  it('refuse a topic that is not declared, naming the file that declares them', () => {
    try {
      emit('made.up', {});
      expect.unreachable();
    } catch (e) {
      expect(e).toMatchObject({ code: 'signal.undeclared' });
      expect((e as { hint: string }).hint).toContain('packages/contracts/src/bus.ts');
    }
  });

  it('give the hook the latest payload, and draw again when a new one arrives', () => {
    function Agents() {
      const p = useSignal('agents.working');
      return <p>{p ? `${p.count} working` : 'none yet'}</p>;
    }
    render(<Agents />);
    expect(screen.getByText('none yet')).toBeInTheDocument();
    act(() => emit('agents.working', { count: 2 }));
    expect(screen.getByText('2 working')).toBeInTheDocument();
  });
});

describe('who may emit', () => {
  it('lets an extension emit only under its own name', () => {
    const seen = vi.fn();
    subscribe('ext.tide-tables.updated', seen);
    emit('ext.tide-tables.updated', { at: 1 }, { from: { extension: 'tide-tables' } });
    expect(seen).toHaveBeenCalledOnce();
    try {
      emit('ext.other.updated', {}, { from: { extension: 'tide-tables' } });
      expect.unreachable();
    } catch (e) {
      expect(e).toMatchObject({ code: 'signal.undeclared' });
      expect((e as { hint: string }).hint).toContain('ext.tide-tables.<topic>');
    }
    // Not as the Cockpit either: a topic that is not declared is not emitted by anyone.
    expect(() => emit('ext.tide-tables.updated', {})).toThrow();
  });

  it('proves an extension cannot emit an Ancile topic, whatever the payload', () => {
    const seen = vi.fn();
    subscribe('approval.requested', seen);
    try {
      emit('approval.requested', { approval: 'apr_1' }, { from: { extension: 'tide-tables' } });
      expect.unreachable();
    } catch (e) {
      expect(e).toMatchObject({ code: 'signal.not_yours' });
    }
    for (const topic of ['agents.working', 'privacy', 'spend', 'run.updated', 'terminal.command.ended'])
      expect(() => emit(topic, {}, { from: { extension: 'x' } }), topic).toThrow();
    expect(seen).not.toHaveBeenCalled();
    expect(lastSignal('approval.requested')).toBeUndefined();
  });

  it('keeps an extension payload small', () => {
    expect(() =>
      emit('ext.tide-tables.big', { text: 'x'.repeat(9000) }, { from: { extension: 'tide-tables' } }),
    ).toThrow();
  });
});

describe('privacy stamps', () => {
  it('keep a private signal in the window: a tap never sees it', () => {
    const out = vi.fn();
    const inside = vi.fn();
    tap(out);
    subscribe('privacy', inside);
    emit('privacy', { private: true });
    expect(inside).toHaveBeenCalledOnce();
    expect(out).not.toHaveBeenCalled();
  });

  it('lets a standard signal reach a tap while no private notebook is in view', () => {
    const out = vi.fn();
    tap(out);
    emit('agents.working', { count: 1 });
    expect(out).toHaveBeenCalledOnce();
    expect(out.mock.calls[0]?.[0]).toMatchObject({
      topic: 'agents.working',
      privacy: 'standard',
      from: 'cockpit',
    });
  });

  it('stamps every signal private while a private notebook is in view, and standard again after', () => {
    const out = vi.fn();
    const inside = vi.fn();
    tap(out);
    subscribe('agents.working', inside);
    emit('privacy', { private: true });
    emit('agents.working', { count: 2 });
    emit('ext.tide-tables.updated', {}, { from: { extension: 'tide-tables' } });
    expect(inside).toHaveBeenCalledOnce();
    expect(out).not.toHaveBeenCalled();
    emit('privacy', { private: false });
    emit('agents.working', { count: 3 });
    expect(out).toHaveBeenCalledOnce();
  });

  it('honours a stamp the emitter raises', () => {
    const out = vi.fn();
    tap(out);
    emit('spend', { spent_cents: 1, soft_limit_cents: null, hard_limit_cents: null }, { private: true });
    expect(out).not.toHaveBeenCalled();
  });
});

describe('what feeds the signals', () => {
  it('turns Core events into ids-only signals, and drops what does not match', () => {
    const run = vi.fn();
    const asked = vi.fn();
    subscribe('run.updated', (m) => run(m.payload));
    subscribe('approval.requested', (m) => asked(m.payload));
    feedFromCore('run.updated', { run_id: 'run_1', status: 'running', thread_id: 'thr_1' });
    feedFromCore('approval.requested', {
      approval_id: 'apr_1',
      run_id: 'run_1',
      tool: 'shell',
      tier: 'gated',
    });
    expect(run).toHaveBeenCalledWith({ run: 'run_1', status: 'running' });
    expect(asked).toHaveBeenCalledWith({ approval: 'apr_1', run: 'run_1' });
    // A payload that does not match never throws into the screens.
    expect(() => feedFromCore('run.updated', { run_id: 'run_1', status: 'nonsense' })).not.toThrow();
    expect(run).toHaveBeenCalledOnce();
  });

  it('carries no words from a memory proposal', () => {
    const seen = vi.fn();
    subscribe('memory.proposed', (m) => seen(m.payload));
    feedFromCore('memory.proposal', {
      proposal_id: 'mpr_1',
      text: 'Prefers UK spelling',
      target_path: 'p.md',
    });
    expect(seen).toHaveBeenCalledWith({ proposal: 'mpr_1' });
  });
});
