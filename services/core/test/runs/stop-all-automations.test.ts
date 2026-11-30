/**
 * ------------------------------------------------------------------
 *  Title    |  Stop everything holds your automations
 *  Ref      |  spec RL1 (RL1b) · services/core/src/automations/runner.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Your own automations do not start while Stop everything
 *           |  holds them, keep their schedules, run after Resume, and
 *           |  stay held across a restart. Built-in housekeeping never
 *           |  waits.
 *  How      |  A fake clock and the in-memory automation store.
 * ------------------------------------------------------------------
 */
import { describe, expect, it } from 'vitest';
import { AutomationRunner, MemoryAutomationStore } from '../../src/automations/runner';
import { testOwnerAction } from '../support/ownerAction';

const now = () => new Date('2026-10-08T00:30:00Z');

function build(heldStore?: { read(): Promise<boolean>; write(h: boolean): Promise<void> }) {
  const ran: string[] = [];
  const store = new MemoryAutomationStore();
  const runner = new AutomationRunner(
    { cleanup: { enabled: true, cron: '0 3 * * *', config: {} } },
    {
      cleanup: async () => {
        ran.push('cleanup');
        return { status: 'succeeded' as const };
      },
    },
    store,
    now,
    {
      zone: 'Australia/Melbourne',
      userHandlers: {
        notify: async () => {
          ran.push('yours');
          return { status: 'succeeded' as const };
        },
      },
      ...(heldStore && { heldStore }),
    },
  );
  return { runner, store, ran };
}

async function dueUserAutomation(runner: AutomationRunner, store: MemoryAutomationStore) {
  const made = await runner.create(
    { kind: 'notify', title: 'Nudge', cron: '0 9 * * *', config: { title: 'x' }, enabled: true },
    testOwnerAction(),
  );
  await store.patch(made.id, { next_run_at: '2026-10-07T22:00:00.000Z' });
  return made.id;
}

describe('automations held by Stop everything', () => {
  it('does not start your automations while held, starts them once after Resume, never housekeeping', async () => {
    const { runner, store, ran } = build();
    await runner.start();
    runner.stop();
    await dueUserAutomation(runner, store);
    await store.patch('cleanup', { next_run_at: '2026-10-07T22:00:00.000Z' });

    await runner.hold(true);
    expect(runner.heldByStop).toBe(true);
    await runner.tick();
    expect(ran).toEqual(['cleanup']);

    const list = await runner.upcoming(now(), new Date('2026-10-09T00:30:00Z'));
    expect(list.find((i) => i.title === 'Nudge')?.note).toBe('Held: it runs after you press Resume.');

    await runner.hold(false);
    await runner.tick();
    expect(ran).toEqual(['cleanup', 'yours']);
  });

  it('stays held across a restart until Resume, because the hold is written down', async () => {
    let saved = false;
    const heldStore = {
      read: async () => saved,
      write: async (h: boolean) => {
        saved = h;
      },
    };
    const first = build(heldStore);
    await first.runner.start();
    first.runner.stop();
    await first.runner.hold(true);
    expect(saved).toBe(true);

    const second = build(heldStore);
    await second.runner.start();
    second.runner.stop();
    expect(second.runner.heldByStop).toBe(true);
    await second.runner.hold(false);
    expect(saved).toBe(false);
  });
});
