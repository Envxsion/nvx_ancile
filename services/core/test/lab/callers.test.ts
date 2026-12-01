/**
 * What happens when a model call uses the lab's key but belongs to no lab run Core is following: the guard's ledger
 * gets a line, the person is told once a minute, and what the mirror follows decides who is accepted.
 */
import { describe, expect, it } from 'vitest';
import type { EventBus } from '../../src/events/bus';
import { MemoryGuardLedger } from '../../src/guard/ledger';
import { labCallers } from '../../src/lab/callers';

function setup(follows: ((id?: string, parent?: string) => boolean) | null = (id) => id === 'ses_live') {
  const ledger = new MemoryGuardLedger();
  const notes: Record<string, unknown>[] = [];
  const bus = {
    publish: async (e: Record<string, unknown>) => {
      notes.push(e);
    },
  } as unknown as EventBus;
  const clock = { at: 1_000_000 };
  const callers = labCallers({ follows, ledger, bus, now: () => clock.at });
  return { callers, ledger, notes, clock };
}

describe('labCallers', () => {
  it('accepts what the mirror follows, and nothing else', () => {
    const t = setup();
    expect(t.callers.accepts('ses_live', undefined)).toBe(true);
    expect(t.callers.accepts('ses_guess', undefined)).toBe(false);
    expect(t.callers.accepts(undefined, undefined)).toBe(false);
  });

  it('accepts nothing when no lab is wired', () => {
    const t = setup(null);
    expect(t.callers.accepts('ses_live', undefined)).toBe(false);
  });

  it('writes a ledger line for a refusal and tells the person in plain words', async () => {
    const t = setup();
    t.callers.refused('ses_guess');
    await new Promise((r) => setTimeout(r, 5));
    expect(t.ledger.events).toHaveLength(1);
    expect(t.ledger.events[0]).toMatchObject({ resource: 'lab', kind: 'unmatched_call', count: 1 });
    // No content in the ledger: not the session's name, which is a guess or a stolen id.
    expect(JSON.stringify(t.ledger.events)).not.toContain('ses_guess');
    const note = t.notes[0];
    expect(note).toMatchObject({ type: 'notification', level: 'error' });
    expect(note).toHaveProperty('title', 'A model call used the lab’s key without a lab run');
    expect(note).not.toHaveProperty('category');
    expect(String(note?.body)).toContain('nothing was spent');
  });

  it('keeps the ledger and the notices from filling up when a caller keeps trying', async () => {
    const t = setup();
    for (let i = 0; i < 50; i++) t.callers.refused(undefined);
    await new Promise((r) => setTimeout(r, 5));
    expect(t.ledger.events).toHaveLength(1);
    expect(t.notes).toHaveLength(1);
    // A minute on, the next one is written and told again, with the count of those held back.
    t.clock.at += 61_000;
    t.callers.refused(undefined);
    await new Promise((r) => setTimeout(r, 5));
    expect(t.ledger.events).toHaveLength(2);
    expect(t.ledger.events[1]?.count).toBe(50);
    expect(t.notes).toHaveLength(2);
  });
});
