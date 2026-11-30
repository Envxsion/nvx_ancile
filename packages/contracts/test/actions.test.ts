import { describe, expect, it } from 'vitest';
import {
  ACTIONS,
  actionsFor,
  checkRegistry,
  FACTS,
  isLive,
  LIVE_KINDS,
  MENU_KINDS,
  NOW_MAX,
  OBJECT_KINDS,
  QUICK_MAX,
} from '../src/index';

describe('the action registry (CX1)', () => {
  it('is sound: no duplicate, no unknown kind, a quick row that names real actions', () => {
    expect(checkRegistry()).toEqual([]);
  });

  it('gives every kind a home: a menu entry, and the live kinds have live actions', () => {
    for (const k of OBJECT_KINDS) expect(MENU_KINDS[k]).toBeDefined();
    for (const k of LIVE_KINDS) expect(actionsFor(k).length, k).toBeGreaterThan(0);
    // CX1 section 2 has 18 rows: thread, notebook, message, selected text, source, note, memory item, model,
    // flow and flow node, run, approval, file, tile, tab, bars and empty space, citation, image or artifact,
    // branch tree node. Here the flow, node, bar, space, image and artifact are separate kinds.
    expect(OBJECT_KINDS.length).toBeGreaterThanOrEqual(18);
  });

  it('never renders what is planned, and names what builds it', () => {
    for (const x of ACTIONS.filter((a) => a.planned)) {
      expect(isLive(x)).toBe(false);
      expect(x.by, x.id).toBeTruthy();
    }
    expect(actionsFor('thread').every(isLive)).toBe(true);
    expect(actionsFor('thread', { planned: true }).length).toBeGreaterThan(actionsFor('thread').length);
  });

  it('keeps the approval items safety-class: all four, in order, with no quick row and nothing ranked', () => {
    const items = actionsFor('approval');
    expect(items.map((x) => x.id)).toEqual(['approve-once', 'always-for-this', 'deny', 'ask-why']);
    expect(items.every((x) => x.safety)).toBe(true);
    expect(MENU_KINDS.approval.quick).toEqual([]);
    expect(items.some((x) => x.now)).toBe(false);
    // Answering is privileged (IB1 section 8); asking why only reads.
    for (const x of items.filter((i) => i.id !== 'ask-why')) expect(x.risk, x.id).toBe('privileged');
    // Nothing outside approvals is safety-class.
    expect(ACTIONS.filter((x) => x.safety).every((x) => x.kinds.join() === 'approval')).toBe(true);
  });

  it('says how every destructive action is undone: undo first, not a confirm dialog', () => {
    for (const x of ACTIONS.filter((a) => a.group === 'destructive')) {
      expect(x.undo, x.id).not.toBe('none');
    }
  });

  it('uses only declared facts, and the quick row never exceeds four', () => {
    const facts = new Set<string>(FACTS);
    for (const x of ACTIONS) {
      for (const f of [...(x.applies ?? []), ...(x.needs ?? []).map((n) => n.fact), x.now, x.toggle?.fact])
        if (f) expect(facts.has(f), `${x.id}: ${f}`).toBe(true);
    }
    for (const k of OBJECT_KINDS) expect(MENU_KINDS[k].quick.length).toBeLessThanOrEqual(QUICK_MAX);
    expect(NOW_MAX).toBe(2);
  });

  it('writes labels in sentence case with no dashes, and no two actions share an id', () => {
    const ids = ACTIONS.map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const x of ACTIONS) {
      expect(x.label, x.id).not.toMatch(/[\u2014–]/);
      expect(x.label, x.id).toMatch(/^[A-Z0-9]/);
    }
  });
});
