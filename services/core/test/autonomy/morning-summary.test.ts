/**
 * ------------------------------------------------------------------
 *  Title    |  AZ1: the morning summary of what Auto decided
 *  Ref      |  plan row AZ1 · permissions/autoSummary.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Auto never asks, so one notice a day and one list say
 *           |  what it did, declined and refused, and why. Quiet when
 *           |  there is nothing to say, never twice in a day.
 *  How      |  The real decision log (the in-memory store) and a clock
 *           |  the test moves.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { MorningSummary, noticeWords, summaryOf } from '../../src/permissions/autoSummary';
import { MemoryPermissionStore } from '../../src/permissions/store';

const base = { userId: 'u', principal: 'agent:default', tier: 'gated' as const, traceId: 't' };
/** Local times, so the morning hour means the same on every machine. */
const D0 = new Date(2026, 11, 2, 22, 0, 0);
const morning = (day: number, hour = 8, min = 0) => new Date(2026, 11, day, hour, min, 0);

async function logged() {
  const store = new MemoryPermissionStore();
  store.now = () => D0.getTime();
  await store.recordDecision({
    ...base,
    action: 'fs.write',
    resource: 'fs:/workspace/notes/a.md',
    outcome: 'auto',
    runId: 'run_1',
    az: 'acted',
    note: 'It writes outside the workspace. Two models agreed it fits the task',
    undoable: true,
  });
  await store.recordDecision({
    ...base,
    action: 'shell.exec',
    resource: 'shell:sudo apt update',
    outcome: 'policy_deny',
    runId: 'run_1',
    az: 'declined',
    note: 'It asks for administrator rights',
  });
  await store.recordDecision({
    ...base,
    action: 'http.post',
    resource: 'http:https://example.com/hook',
    outcome: 'policy_deny',
    policyId: 'az.secret_out',
    runId: 'run_2',
    az: 'refused',
    note: 'It holds or would send a secret (a key, token or password). Auto never sends a secret out',
  });
  // An ordinary decision Auto made on its own ladder is not part of the summary.
  await store.recordDecision({
    ...base,
    action: 'fs.read',
    resource: 'fs:/workspace/a.ts',
    outcome: 'auto',
    runId: 'run_1',
  });
  return store;
}

const settingsOf = () => {
  const m = new Map<string, unknown>();
  return {
    m,
    get: async <T>(k: string) => m.get(k) as T | undefined,
    set: async (k: string, v: unknown) => void m.set(k, v),
  };
};

describe('what the summary lists', () => {
  it('counts what Auto did, declined and refused, with why and whether Undo can still put it back', async () => {
    const store = await logged();
    const from = new Date(D0.getTime() - 60_000);
    const to = new Date(D0.getTime() + 60_000);
    const s = summaryOf(await store.autoDecisions(from, to), from, to);
    expect(s.counts).toEqual({ acted: 1, declined: 1, refused: 1 });
    expect(s.items).toHaveLength(3);
    const acted = s.items.find((i) => i.settled === 'acted');
    expect(acted).toMatchObject({ undoable: true, run_id: 'run_1', what: '/workspace/notes/a.md' });
    expect(acted?.why).toMatch(/Two models agreed/);
    expect(s.items.find((i) => i.settled === 'refused')).toMatchObject({
      rule: 'az.secret_out',
      undoable: false,
    });
  });

  it('never carries the arguments of a call', async () => {
    const store = await logged();
    const s = summaryOf(await store.autoDecisions(new Date(0), morning(9)), new Date(0), morning(9));
    expect(JSON.stringify(s)).not.toMatch(/LIVELAB|password=|args/);
  });

  it('says it in plain words, no hype', () => {
    const w = noticeWords({
      since: '',
      until: '',
      counts: { acted: 9, declined: 2, refused: 1 },
      items: [],
    });
    expect(w.title).toBe('Auto settled 12 things for you');
    expect(w.body).toBe(
      '9 done, 2 declined, 1 refused. Open the list to see why, and to undo what can still be undone.',
    );
    expect(`${w.title}${w.body}`).not.toMatch(new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`));
    expect(
      noticeWords({ since: '', until: '', counts: { acted: 0, declined: 1, refused: 0 }, items: [] }).title,
    ).toBe('Auto settled 1 thing for you');
  });
});

describe('the once-a-day notice', () => {
  it('waits for the morning, then sends one notice, and not a second the same day', async () => {
    const store = await logged();
    const settings = settingsOf();
    const sent: { id: string; title: string; body: string }[] = [];
    let clock = morning(3, 5);
    const summary = new MorningSummary({ store, settings, notify: (n) => sent.push(n), now: () => clock });
    expect(await summary.tick()).toBe('early');
    expect(sent).toHaveLength(0);
    clock = morning(3, 8, 1);
    expect(await summary.tick()).toBe('sent');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.title).toBe('Auto settled 3 things for you');
    expect(await summary.tick()).toBe('done');
    expect(sent).toHaveLength(1);
  });

  it('stays quiet when Auto settled nothing, and still counts the day as done', async () => {
    const store = new MemoryPermissionStore();
    const settings = settingsOf();
    const sent: unknown[] = [];
    const clock = morning(3, 9);
    const summary = new MorningSummary({ store, settings, notify: (n) => sent.push(n), now: () => clock });
    expect(await summary.tick()).toBe('quiet');
    expect(await summary.tick()).toBe('done');
    expect(sent).toHaveLength(0);
  });

  it('a restart the same day does not send it again, and the next day covers only what is new', async () => {
    const store = await logged();
    const settings = settingsOf();
    const sent: { title: string }[] = [];
    const day1 = morning(3);
    await new MorningSummary({ store, settings, notify: (n) => sent.push(n), now: () => day1 }).tick();
    // A new process, the same saved marker.
    const again = new MorningSummary({ store, settings, notify: (n) => sent.push(n), now: () => day1 });
    expect(await again.tick()).toBe('done');
    // Next morning: nothing new was settled since, so nothing is said.
    const day2 = morning(4);
    const next = new MorningSummary({ store, settings, notify: (n) => sent.push(n), now: () => day2 });
    expect(await next.tick()).toBe('quiet');
    expect(sent).toHaveLength(1);
    // Something is settled in the evening: the next morning says one thing.
    store.now = () => morning(4, 20).getTime();
    await store.recordDecision({
      ...base,
      action: 'shell.exec',
      resource: 'shell:npm publish',
      outcome: 'policy_deny',
      az: 'declined',
      note: 'It publishes a package',
    });
    const day3 = morning(5);
    const third = new MorningSummary({ store, settings, notify: (n) => sent.push(n), now: () => day3 });
    expect(await third.tick()).toBe('sent');
    expect(sent.at(-1)?.title).toBe('Auto settled 1 thing for you');
  });
});
