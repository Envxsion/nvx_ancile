/**
 * The pure decision behind "Earlier branches in threads: keep up to N GB" (threads/branch-prune.ts):
 * the active path is never touched, nothing written or viewed in the last 7 days goes, a kept or
 * referenced branch is spared with its parents, whole units go oldest first, a met budget is a
 * no-op. Random trees check the invariants that must hold for every shape.
 */
import { describe, expect, it } from 'vitest';
import {
  BRANCH_GRACE_DAYS,
  type PruneMark,
  type PruneMessage,
  type PruneThread,
  planBranches,
  planThread,
} from '../../src/threads/branch-prune';

const NOW = new Date('2026-10-22T12:00:00.000Z');
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();

const msg = (
  id: string,
  parent: string | null,
  daysOld: number,
  bytes = 100,
  extra: Partial<PruneMessage> = {},
): PruneMessage => ({
  id,
  parent_id: parent,
  created_at: ago(daysOld),
  size_bytes: bytes,
  status: 'complete',
  ...extra,
});

const thread = (
  messages: PruneMessage[],
  head: string | null,
  extra: Partial<PruneThread> = {},
): PruneThread => ({
  id: 'thr_1',
  messages,
  active_head_id: head,
  marks: new Map(),
  spared: new Set(),
  ...extra,
});

/**
 * u1 -> a1 (the answer on screen)            -> u2 -> a2   (the active path ends at a2)
 *   \-> a1b (a regenerated answer, 30 d old)
 * u1b (an edit of the first message, 40 d old) -> a1c
 */
const base = (): PruneMessage[] => [
  msg('u1', null, 60),
  msg('a1', 'u1', 60),
  msg('u2', 'a1', 59),
  msg('a2', 'u2', 59),
  msg('a1b', 'u1', 30, 500),
  msg('u1b', null, 40, 200),
  msg('a1c', 'u1b', 40, 300),
];

describe('the active path', () => {
  it('is the ancestors of the deepest leaf under the head, and is never in a unit', () => {
    const p = planThread(thread(base(), 'u1b'), NOW);
    // The head u1b is on screen: the path is u1b -> a1c.
    expect([...p.active].sort()).toEqual(['a1c', 'u1b']);
    expect(p.units.flatMap((u) => u.message_ids).some((id) => p.active.has(id))).toBe(false);
    // u1's whole tree is off the path now and can go as one unit (roots have no parent to hang from).
    const roots = p.units.filter((u) => u.fork_id === null).map((u) => u.root_id);
    expect(roots).toEqual(['u1']);
  });

  it('follows a head that is not a leaf down to the newest leaf', () => {
    const p = planThread(thread(base(), 'u1'), NOW);
    // The newest child of u1 is a1b (created 30 days ago, after a1 at 60): the path ends there.
    expect([...p.active].sort()).toEqual(['a1b', 'u1']);
    // a1 (with u2 and a2) is the unit that can go.
    expect(p.units.map((u) => u.root_id)).toEqual(expect.arrayContaining(['a1', 'u1b']));
    expect(p.units.find((u) => u.root_id === 'a1')?.message_ids.sort()).toEqual(['a1', 'a2', 'u2']);
  });

  it('falls back to the newest root when the head is missing, and counts that path as active', () => {
    const p = planThread(thread(base(), 'gone'), NOW);
    expect(p.active.has('u1b')).toBe(true);
    expect(p.active.has('a1c')).toBe(true);
  });

  it('keeps the exact head even when it has children, so the message on screen is never removed', () => {
    const p = planThread(thread(base(), 'a1'), NOW);
    expect(p.active.has('a1')).toBe(true);
    expect(p.active.has('u1')).toBe(true);
  });

  it('holds for random trees, random heads and a limit of zero: no active message is ever planned, and what stays is parent-closed', () => {
    let seed = 7;
    const rand = () => {
      seed = (seed * 1_103_515_245 + 12_345) & 0x7fff_ffff;
      return seed / 0x7fff_ffff;
    };
    for (let round = 0; round < 200; round++) {
      const ms: PruneMessage[] = [];
      const n = 1 + Math.floor(rand() * 40);
      for (let i = 0; i < n; i++) {
        const parent =
          i === 0 || rand() < 0.1 ? null : (ms[Math.floor(rand() * ms.length)] as PruneMessage).id;
        ms.push(msg(`m${i}`, parent, 8 + rand() * 80, 10 + Math.floor(rand() * 90)));
      }
      const head = rand() < 0.15 ? 'missing' : `m${Math.floor(rand() * n)}`;
      const t = thread(ms, head);
      const plan = planBranches([t], 0, NOW);
      const removed = new Set(plan.remove.flatMap((u) => u.message_ids));
      const active = planThread(t, NOW).active;
      for (const id of active) expect(removed.has(id), `round ${round}: ${id}`).toBe(false);
      // Whatever stays has its parent staying: nothing is orphaned.
      for (const m of ms) {
        if (removed.has(m.id) || m.parent_id === null) continue;
        expect(removed.has(m.parent_id), `round ${round}: ${m.id} loses ${m.parent_id}`).toBe(false);
      }
      // A removed message takes its whole subtree with it.
      for (const m of ms) if (m.parent_id && removed.has(m.parent_id)) expect(removed.has(m.id)).toBe(true);
    }
  });
});

describe('what is spared', () => {
  const thr = (extra: Partial<PruneThread> = {}) => thread(base(), 'u1', extra);
  const unitRoots = (t: PruneThread) =>
    planThread(t, NOW)
      .units.map((u) => u.root_id)
      .sort();

  it('removes the off-path branches that nothing protects', () => {
    expect(unitRoots(thr())).toEqual(['a1', 'u1b']);
  });

  it(`spares a branch written or viewed inside ${BRANCH_GRACE_DAYS} days, and not one just outside`, () => {
    const justInside = new Map<string, PruneMark>([
      [
        'a1',
        { viewed_at: new Date(NOW.getTime() - (7 * 86_400_000 - 3_600_000)).toISOString(), kept_at: null },
      ],
    ]);
    const justOutside = new Map<string, PruneMark>([
      [
        'a1',
        { viewed_at: new Date(NOW.getTime() - (7 * 86_400_000 + 3_600_000)).toISOString(), kept_at: null },
      ],
    ]);
    expect(unitRoots(thr({ marks: justInside }))).toEqual(['u1b']);
    expect(unitRoots(thr({ marks: justOutside }))).toEqual(['a1', 'u1b']);
    // Never viewed: the written date decides.
    const fresh = base().map((m) => (m.id === 'a1c' ? { ...m, created_at: ago(6) } : m));
    expect(planThread(thread(fresh, 'u1'), NOW).units.map((u) => u.root_id)).not.toContain('u1b');
  });

  it('spares a kept message, its parents and everything that follows it', () => {
    const kept = new Map<string, PruneMark>([['u2', { viewed_at: null, kept_at: ago(1) }]]);
    const p = planThread(thr({ marks: kept }), NOW);
    expect(p.units.map((u) => u.root_id)).toEqual(['u1b']);
    for (const id of ['u2', 'a2', 'a1']) expect(p.protected.has(id)).toBe(true);
  });

  it('spares everything below a kept message even when part of it is protected for another reason', () => {
    const marks = new Map<string, PruneMark>([['a1', { viewed_at: null, kept_at: ago(1) }]]);
    const sp = new Set(['u2']);
    const p = planThread(thr({ marks, spared: sp }), NOW);
    expect(p.protected.has('a2')).toBe(true);
  });

  it('spares what a reference points at, with its parents (a proposal, a note, a named branch, a pinned summary)', () => {
    const p = planThread(thr({ spared: new Set(['a1c']) }), NOW);
    expect(p.units.map((u) => u.root_id)).toEqual(['a1']);
    expect(p.protected.has('u1b')).toBe(true);
  });

  it('spares a message still being answered, and a Claude Code message the next sync would bring back', () => {
    const ms = base().map((m) => (m.id === 'a2' ? { ...m, status: 'streaming' as const } : m));
    expect(planThread(thread(ms, 'u1'), NOW).units.map((u) => u.root_id)).toEqual(['u1b']);
    const cc = base().map((m) => (m.id === 'a1c' ? { ...m, claude_code: true } : m));
    expect(planThread(thread(cc, 'u1'), NOW).units.map((u) => u.root_id)).toEqual(['a1']);
  });
});

describe('the budget', () => {
  const t = () => thread(base(), 'u1');

  it('measures what is off the active path, and counts the bytes that cannot go', () => {
    const plan = planBranches([t()], 10_000, NOW);
    // Off the path: u1b 200 + a1c 300 + a1 100 + u2 100 + a2 100 = 800 (u1 and a1b are active).
    expect(plan.used_bytes).toBe(800);
    expect(plan.held_bytes).toBe(0);
    expect(plan.remove).toEqual([]);
  });

  it('is a no-op when the budget is already met, or there is no limit', () => {
    expect(planBranches([t()], 800, NOW).remove).toEqual([]);
    expect(planBranches([t()], 5_000, NOW).freed_bytes).toBe(0);
    expect(planBranches([t()], null, NOW).remove).toEqual([]);
  });

  it('takes whole units, oldest first, and stops the moment what is left fits', () => {
    // a1's unit (3 messages, 300 bytes) was last touched 59 days ago; u1b's (500) 40 days ago.
    const plan = planBranches([t()], 600, NOW);
    expect(plan.remove.map((u) => u.root_id)).toEqual(['a1']);
    expect(plan.freed_bytes).toBe(300);
    expect(plan.messages).toBe(3);
    // A lower budget needs both, oldest first.
    expect(planBranches([t()], 100, NOW).remove.map((u) => u.root_id)).toEqual(['a1', 'u1b']);
    expect(planBranches([t()], 0, NOW).freed_bytes).toBe(800);
  });

  it('orders units across threads by when they were last touched, then by id', () => {
    const a = thread(base(), 'u1', { id: 'thr_a' });
    const b = thread(
      [msg('x1', null, 70), msg('x2', 'x1', 70), msg('x3', 'x1', 50, 400), msg('x4', 'x1', 10, 50)],
      'x1',
      { id: 'thr_b' },
    );
    const plan = planBranches([a, b], 0, NOW);
    // Oldest touch first across threads: x2 (70 days), a1 (59), x3 (50), u1b (40).
    expect(plan.remove.map((u) => `${u.thread_id}:${u.root_id}`)).toEqual([
      'thr_b:x2',
      'thr_a:a1',
      'thr_b:x3',
      'thr_a:u1b',
    ]);
    expect(plan.threads).toBe(2);
  });

  it('says how many bytes stay because something protects them', () => {
    const marks = new Map<string, PruneMark>([['u1b', { viewed_at: null, kept_at: ago(1) }]]);
    const plan = planBranches([thread(base(), 'u1', { marks })], 0, NOW);
    expect(plan.held_bytes).toBe(500); // u1b and a1c are kept
    expect(plan.freed_bytes).toBe(300); // a1, u2, a2
  });
});
