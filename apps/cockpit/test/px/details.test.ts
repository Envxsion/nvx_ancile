/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: PX1's rules (the back, resize, the start, lamps)
 *  Ref      |  PX1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The parts of each detail that are rules, not drawing:
 *           |  what a back may hold (registry rows only, never an
 *           |  approval), how far a corner must be lifted, which side
 *           |  of a gutter keeps its content, which light a service
 *           |  shows and when the start is up, and which lamp lights
 *           |  from which state.
 * ------------------------------------------------------------------
 */

import type { ServiceHealthView } from '@nvx/contracts';
import { ALL_ACTIONS } from '@nvx/contracts/key-actions-registry';
import { entryById } from '@nvx/contracts/settings-registry';
import { WORKSPACE_KEY_BINDINGS } from '@nvx/contracts/workspace-actions';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  allLit,
  anyComing,
  lightOf,
  rowsOf,
  START_WINDOW_MS,
  startingNow,
} from '../../src/app/startingState';
import { beginDeviceUse, useDeviceUse } from '../../src/runtime/deviceUse';
import { isCloudModel, LAMP_IDS, type LampInput, lampsOf } from '../../src/shell/lampState';
import {
  BACK_MIN,
  BACK_ROW_IDS,
  backSections,
  COMMIT_SHARE,
  fitsInPane,
  peelRadius,
  staysTurned,
  threadOfSurface,
  toggleBack,
  useBack,
} from '../../src/workspace/back';
import { revealOf } from '../../src/workspace/reveal';

/* ---- the back ---------------------------------------------------------------------------- */

describe('the tile’s back', () => {
  it('lists only rows the registry has: one home for each setting', () => {
    expect(BACK_ROW_IDS.length).toBeGreaterThan(8);
    for (const id of BACK_ROW_IDS) expect(entryById(id), `${id} is not a registry row`).toBeDefined();
  });

  it('never lists an approval, a grant or a permission, or a row whose risk is safety', () => {
    for (const id of BACK_ROW_IDS) {
      expect(id).not.toMatch(/approv|grant|permission|policy/i);
      expect(entryById(id)?.risk, `${id} is a safety row`).not.toBe('safety');
    }
  });

  it('shows a thread’s own model and history, and the screen’s deleted shelf', () => {
    const thread = backSections('thread:t1', 't1').map((s) => s.id);
    expect(thread).toEqual(['privacy', 'model', 'history', 'layout']);
    expect(backSections('thread:t1', 't1').find((s) => s.id === 'history')?.history).toEqual({
      kind: 'thread',
      id: 't1',
    });
    // The screen on a thread behaves as that thread; off a thread it has no model.
    expect(backSections('view', 't9').map((s) => s.id)).toContain('model');
    expect(backSections('view', null).map((s) => s.id)).toEqual(['privacy', 'history', 'layout']);
    expect(backSections('view', null).find((s) => s.id === 'history')?.history?.kind).toBe('deleted');
  });

  it('asks the route only for the screen', () => {
    expect(threadOfSurface('thread:abc', 'zzz')).toBe('abc');
    expect(threadOfSurface('view', 'zzz')).toBe('zzz');
    expect(threadOfSurface('panel:sources', 'zzz')).toBeNull();
  });

  it('fits in a pane of 320 by 260 and up; smaller opens as a popover', () => {
    expect(fitsInPane({ w: BACK_MIN.w, h: BACK_MIN.h })).toBe(true);
    expect(fitsInPane({ w: BACK_MIN.w - 1, h: 400 })).toBe(false);
    expect(fitsInPane({ w: 600, h: BACK_MIN.h - 1 })).toBe(false);
  });

  it('measures the lift from the corner and clamps it to the diagonal', () => {
    const size = { w: 300, h: 400 };
    const corner = { x: 300, y: 0 };
    expect(peelRadius(corner, { x: 300, y: 0 }, size)).toBe(0);
    expect(peelRadius(corner, { x: 200, y: 0 }, size)).toBe(100);
    expect(peelRadius(corner, { x: 0, y: 400 }, size)).toBe(500);
    expect(peelRadius(corner, { x: -900, y: 900 }, size)).toBe(500);
  });

  it('stays turned past 30% of the diagonal, and settles back before', () => {
    const size = { w: 300, h: 400 };
    const diag = 500;
    expect(staysTurned(diag * COMMIT_SHARE - 1, size)).toBe(false);
    expect(staysTurned(diag * COMMIT_SHARE, size)).toBe(true);
  });

  it('toggles by key: open, then closed', () => {
    useBack.getState().close();
    toggleBack('view');
    expect(useBack.getState()).toMatchObject({ surface: 'view', phase: 'open', how: 'key' });
    toggleBack('view');
    expect(useBack.getState().phase).toBe('closed');
  });

  it('has a key of its own, unique among the pane keys, and Keystone can reach it', () => {
    const b = WORKSPACE_KEY_BINDINGS.find((k) => k.binding === 'pane.back');
    expect(b?.keys).toBe('mod+alt+,');
    expect(WORKSPACE_KEY_BINDINGS.filter((k) => k.keys === b?.keys)).toHaveLength(1);
    expect(ALL_ACTIONS.some((a) => a.id === 'turn-pane-over')).toBe(true);
  });
});

/* ---- resize --------------------------------------------------------------------------------- */

describe('resize: which side keeps its content', () => {
  const box = { x: 0, y: 0, w: 1000, h: 600 };
  const row = { dir: 'row' as const, rect: { x: 497, y: 0, w: 6, h: 600 }, box };
  const column = { dir: 'column' as const, rect: { x: 0, y: 297, w: 1000, h: 6 }, box };

  it('fixes the left pane to its start and the right pane to its end', () => {
    expect(revealOf({ x: 0, y: 32, w: 497, h: 568 }, row)).toEqual({ axis: 'x', anchor: 'start' });
    expect(revealOf({ x: 503, y: 32, w: 497, h: 568 }, row)).toEqual({ axis: 'x', anchor: 'end' });
  });

  it('does the same on the other axis for a stacked pair', () => {
    expect(revealOf({ x: 0, y: 32, w: 1000, h: 265 }, column)).toEqual({ axis: 'y', anchor: 'start' });
    expect(revealOf({ x: 0, y: 303, w: 1000, h: 297 }, column)).toEqual({ axis: 'y', anchor: 'end' });
  });

  it('leaves alone a surface outside the box the gutter shares out', () => {
    const inner = {
      dir: 'row' as const,
      rect: { x: 197, y: 0, w: 6, h: 300 },
      box: { x: 0, y: 0, w: 400, h: 300 },
    };
    expect(revealOf({ x: 503, y: 0, w: 497, h: 300 }, inner)).toBeNull();
  });
});

/* ---- the start ------------------------------------------------------------------------------ */

const svc = (over: Partial<ServiceHealthView>): ServiceHealthView => ({
  service: 'knowledge',
  status: 'ok',
  consecutive_failures: 0,
  last_ok_at: '2026-11-09T01:00:00.000Z',
  last_error: null,
  needs_attention: false,
  remediation: null,
  restarts: [],
  latency_ms: 12,
  restartable: false,
  ...over,
});

describe('starting as light', () => {
  it('lights a service that answers, even slowly', () => {
    expect(lightOf(svc({ status: 'ok' }))).toBe('lit');
    expect(lightOf(svc({ status: 'degraded' }))).toBe('lit');
  });

  it('keeps one that has not answered yet, or is restarting, coming', () => {
    expect(lightOf(svc({ status: 'down', last_ok_at: null, consecutive_failures: 1 }))).toBe('coming');
    expect(lightOf(svc({ status: 'restarting' }))).toBe('coming');
  });

  it('leaves a failed one dark with its reason and what to do', () => {
    const rows = rowsOf([
      svc({
        status: 'down',
        last_ok_at: null,
        consecutive_failures: 3,
        last_error: 'Port 8000 is taken',
        remediation: 'Stop the other program, then try again.',
      }),
    ]);
    expect(rows[1]).toMatchObject({
      light: 'dark',
      reason: 'Port 8000 is taken',
      fix: 'Stop the other program, then try again.',
    });
    // One that answered once and then stopped is a fault, not a start.
    expect(lightOf(svc({ status: 'down', consecutive_failures: 1 }))).toBe('dark');
  });

  it('puts Core first and always lit: the report came from it', () => {
    const rows = rowsOf([svc({})]);
    expect(rows[0]).toEqual({ id: 'core', light: 'lit', reason: null, fix: null });
    expect(allLit(rows)).toBe(true);
    expect(anyComing(rows)).toBe(false);
  });

  it('is up only while something is coming, and only in the first minute', () => {
    const coming = rowsOf([svc({ status: 'restarting' })]);
    expect(startingNow(coming, 5_000)).toBe(true);
    expect(startingNow(coming, START_WINDOW_MS)).toBe(false);
    expect(startingNow(rowsOf([svc({})]), 1_000)).toBe(false);
    // A service that is simply never running does not hold the screen up.
    const never = rowsOf([svc({ status: 'down', last_ok_at: null, consecutive_failures: 9 })]);
    expect(startingNow(never, 1_000)).toBe(false);
  });
});

/* ---- lamps ---------------------------------------------------------------------------------- */

const quiet: LampInput = {
  agentsRunning: 0,
  cloudModel: null,
  network: 0,
  microphone: 0,
  camera: 0,
  privateHeld: false,
};

describe('lamps beside the clock', () => {
  it('are all dark when nothing is happening: nothing is drawn', () => {
    expect(lampsOf(quiet)).toEqual([]);
  });

  it.each([
    ['agent', { agentsRunning: 2 }],
    ['cloud', { cloudModel: 'Claude Sonnet 5.5' }],
    ['network', { network: 1 }],
    ['microphone', { microphone: 1 }],
    ['camera', { camera: 1 }],
    ['private', { privateHeld: true }],
  ] as const)(
    'lights the %s lamp from its own state, with words for the tooltip and the label',
    (id, input) => {
      const lit = lampsOf({ ...quiet, ...input });
      const lamp = lit.find((l) => l.id === id);
      expect(lamp, `${id} should be lit`).toBeDefined();
      expect(lamp?.tip.length).toBeGreaterThan(8);
      expect(lamp?.label.length).toBeGreaterThan(5);
      // And no other lamp, except that a cloud model is also the network.
      const others = lit.filter((l) => l.id !== id).map((l) => l.id);
      expect(others).toEqual(id === 'cloud' ? ['network'] : []);
    },
  );

  it('keeps one order and names every lamp it can light', () => {
    const all = lampsOf({
      agentsRunning: 1,
      cloudModel: 'x',
      network: 1,
      microphone: 1,
      camera: 1,
      privateHeld: true,
    });
    expect(all.map((l) => l.id)).toEqual([...LAMP_IDS]);
  });

  it('says one agent or several', () => {
    expect(lampsOf({ ...quiet, agentsRunning: 1 })[0]?.tip).toBe('1 agent is running');
    expect(lampsOf({ ...quiet, agentsRunning: 3 })[0]?.label).toBe('3 agents running');
  });

  it('calls a model cloud unless it runs here or on a node of yours', () => {
    expect(isCloudModel({ provider: 'anthropic' })).toBe(true);
    expect(isCloudModel({ provider: 'ollama' })).toBe(false);
    expect(isCloudModel({ provider: 'openrouter', via: 'controller' })).toBe(false);
    expect(isCloudModel(undefined)).toBe(false);
  });
});

describe('what the window is using (device use)', () => {
  beforeEach(() => useDeviceUse.setState({ counts: { microphone: 0, camera: 0, network: 0 } }));

  it('counts users, so one finishing does not switch off another', () => {
    const a = beginDeviceUse('microphone');
    const b = beginDeviceUse('microphone');
    expect(useDeviceUse.getState().counts.microphone).toBe(2);
    a();
    a();
    expect(useDeviceUse.getState().counts.microphone).toBe(1);
    b();
    expect(useDeviceUse.getState().counts.microphone).toBe(0);
  });
});
