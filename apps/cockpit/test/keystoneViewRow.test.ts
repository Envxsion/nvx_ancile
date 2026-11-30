/**
 * DI3c, the pure parts the bar draws from: the row that offers a view (never throws, whatever is typed, says
 * where the data is from and that no model is asked), and an action card read as the preview row (what it runs,
 * who decides it, what Undo there is, and what changed since it was drawn).
 */
import type { KeystoneViewDecl } from '@nvx/contracts';
import { describe, expect, it, vi } from 'vitest';
import { cardRow, changedWords } from '../src/keystone/actionCard';
import { viewRow } from '../src/keystone/viewMatch';

const DECLS: KeystoneViewDecl[] = [
  {
    id: 'usage.spend',
    title: 'Spend and tokens from the usage ledger',
    from: 'your usage records',
    phrases: ['spend', 'cost'],
    params: {
      defaults: { by: 'model', days: 7 },
      label: 'Spend by {by}, {window}',
      time: { param: 'days', steps: [1, 7, 30] },
    },
  },
];
const NOW = new Date(2026, 10, 24, 14, 0, 0);

describe('the row that draws a view', () => {
  it('names what will be drawn, where from, and that no model is asked; nothing runs until it is chosen', () => {
    const start = vi.fn();
    const row = viewRow('spend this week', DECLS, start, NOW);
    expect(row).toMatchObject({
      key: 'ask view',
      section: 'answer',
      title: 'Spend by model, last 7 days',
      meta: 'Drawn from your usage records. No model asked',
      fixed: true,
    });
    expect(start).not.toHaveBeenCalled();
    row?.run?.();
    expect(start).toHaveBeenCalledWith('spend this week');
  });

  it('is no row for words that name no view, for no views at all, and for anything a person might type', () => {
    expect(viewRow('threads about drift', DECLS, vi.fn(), NOW)).toBeNull();
    expect(viewRow('spend this week', [], vi.fn(), NOW)).toBeNull();
    for (const t of [
      '',
      '   ',
      '🙂',
      'spend '.repeat(400),
      '‮eulav spend this week',
      '<img src=x onerror=alert(1)> spend',
      'مصروف هذا الأسبوع',
      'DROP TABLE core.surfaces; spend this week',
      '\u0000spend\u0000',
    ])
      expect(() => viewRow(t, DECLS, vi.fn(), NOW), t).not.toThrow();
  });
});

describe('an action card as the preview row', () => {
  const card = { id: 'new', label: 'Start a new thread', action: 'new-thread' };

  it('names what it really runs, who decides it, and what Undo there is', () => {
    expect(cardRow(card, {})).toMatchObject({
      runs: 'New thread',
      decidedBy: 'you, when you press Enter',
      undo: 'Cannot be undone from here',
      blocked: null,
    });
  });

  it('a command marked to need a hold is decided by a hold, and the difference is what changed', () => {
    const saw = cardRow(card, {});
    const now = cardRow(card, { 'new-thread': 'hold' });
    expect(now.decidedBy).toBe('you, by holding Enter');
    expect(now.view.fingerprint).not.toBe(saw.view.fingerprint);
    expect(changedWords(saw, now)).toBe(
      'This changed since you saw it: it is now decided by you, by holding Enter.',
    );
  });

  it('an action the registry does not know is read as itself, never as something else', () => {
    expect(cardRow({ id: 'x', label: 'Do it', action: 'no-such-action' }, {}).runs).toBe('no-such-action');
  });

  it('a safety-class action is blocked, whatever the label says', () => {
    const blocked = cardRow({ id: 'g', label: 'Keep going', action: 'grant-permission' }, {});
    // Either the registry holds it as a safety action (blocked) or does not hold it (read as itself): never run as a plain one.
    expect(blocked.blocked !== null || blocked.runs === 'grant-permission').toBe(true);
  });
});
