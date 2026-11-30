/**
 * RF1c: off-peak scheduling. The rule agrees with the prices' own windows; a scheduled automation you marked
 * waits through peak hours and runs when they end; work you start yourself, urgent work, built-in jobs and
 * providers that publish nothing never wait; and nothing waits more than 12 hours.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ModelsFile,
  OFF_PEAK_MAX_WAIT_MS,
  OFF_PEAK_RULES,
  offPeakRuleFor,
  offPeakWaitUntil,
  peakAt,
} from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { AutomationRunner, MemoryAutomationStore } from '../../src/automations/runner';
import { offPeakHook, offPeakVerdict } from '../../src/efficiency/offpeak';
import { inWindows } from '../../src/gateway/usage';
import { testOwnerAction } from '../support/ownerAction';

const at = (iso: string) => Date.parse(`${iso}Z`);
const rule = OFF_PEAK_RULES[0] as (typeof OFF_PEAK_RULES)[number];

describe('the rule', () => {
  it('agrees, minute by minute for a week, with the off-peak windows in config/models.yaml', () => {
    const file = fileURLToPath(new URL('../../../../config/models.yaml', import.meta.url));
    const models = ModelsFile.parse(parse(readFileSync(file, 'utf8'))).models.filter(
      (m) => m.provider === rule.provider && m.price.off_peak,
    );
    expect(models.length).toBeGreaterThan(0);
    const windows = models[0]?.price.off_peak?.windows ?? [];
    const start = at('2026-11-16T00:00:00'); // a Monday
    for (let m = 0; m < 7 * 24 * 60; m += 5) {
      const t = start + m * 60_000;
      expect(peakAt(rule, t), new Date(t).toISOString()).toBe(!inWindows(windows, t));
    }
  });

  it('cites where it was read, and only covers a provider that publishes', () => {
    for (const r of OFF_PEAK_RULES) {
      expect(r.evidence.url).toMatch(/^https:\/\//);
      expect(r.evidence.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    expect(offPeakRuleFor('anthropic', at('2026-11-16T02:00:00'))).toBeUndefined();
    expect(offPeakRuleFor('deepseek', at('2026-11-16T02:00:00'))).toBeDefined();
    // Before the day the rule was read, it is not in force.
    expect(offPeakRuleFor('deepseek', at('2026-10-01T02:00:00'))).toBeUndefined();
  });

  it('says when peak hours end, and null when it is not peak', () => {
    expect(offPeakWaitUntil(rule, at('2026-11-16T02:30:00'))?.toISOString()).toBe('2026-11-16T04:00:00.000Z');
    expect(offPeakWaitUntil(rule, at('2026-11-16T06:00:00'))?.toISOString()).toBe('2026-11-16T10:00:00.000Z');
    expect(offPeakWaitUntil(rule, at('2026-11-16T05:00:00'))).toBeNull();
    // Saturday is all off-peak.
    expect(offPeakWaitUntil(rule, at('2026-11-21T02:30:00'))).toBeNull();
  });
});

describe('holidays', () => {
  it('a holiday weekday is off-peak all day, in UTC days', () => {
    // Wed 3 Feb 2027 is peak at 02:00 UTC; Fri 5 Feb 2027 is the first day of Spring Festival.
    expect(peakAt(rule, at('2027-02-03T02:00:00'))).toBe(true);
    expect(peakAt(rule, at('2027-02-05T02:00:00'))).toBe(false);
    expect(peakAt(rule, at('2027-02-12T07:00:00'))).toBe(false);
    // Mon 15 Feb 2027 is a normal weekday again.
    expect(peakAt(rule, at('2027-02-15T02:00:00'))).toBe(true);
    // The first and last minutes of a range, and the day around it.
    expect(peakAt(rule, at('2027-06-08T02:00:00'))).toBe(true);
    expect(peakAt(rule, at('2027-06-09T02:00:00'))).toBe(false);
    expect(peakAt(rule, at('2027-06-10T02:00:00'))).toBe(true);
    expect(offPeakWaitUntil(rule, at('2027-06-09T07:00:00'))).toBeNull();
  });

  it('weekends stay off-peak and an unlisted weekday stays peak', () => {
    expect(peakAt(rule, at('2026-11-21T02:00:00'))).toBe(false);
    expect(peakAt(rule, at('2026-11-17T02:00:00'))).toBe(true);
    expect(peakAt(rule, at('2026-11-17T05:00:00'))).toBe(false);
  });

  it('every holiday is dated, ordered, cites an official notice, and the rule was checked on 14 Nov 2026', () => {
    expect(rule.evidence.checked).toBe('2026-11-14');
    for (const h of rule.holidays ?? []) {
      expect(h.from <= h.to).toBe(true);
      expect(h.url).toMatch(/^https:\/\/www\.news\.cn\//);
    }
    expect(rule.holidays?.some((h) => h.from.startsWith('2027'))).toBe(true);
  });
});

describe('the verdict', () => {
  const now = at('2026-11-16T02:30:00'); // Monday, peak
  const job = (
    config: Record<string, unknown>,
    origin: 'user' | 'builtin' = 'user',
    dueAt = now - 60_000,
  ) => ({
    origin,
    config,
    dueAt,
  });
  const ask = (j: ReturnType<typeof job>, extra: { startedByYou?: boolean; providers?: string[] } = {}) =>
    offPeakVerdict({ job: j, providers: extra.providers ?? ['deepseek'], now, ...extra });

  it('waits for the end of peak hours when marked, and says why', () => {
    const v = ask(job({ off_peak: true }));
    expect(v).toMatchObject({ wait: true, provider: 'deepseek', until: at('2026-11-16T04:00:00') });
  });

  it.each([
    ['not marked', job({})],
    ['urgent', job({ off_peak: true, urgent: true })],
    ['a built-in job', job({ off_peak: true }, 'builtin')],
  ])('never waits when it is %s', (_n, j) => {
    expect(ask(j)).toEqual({ wait: false });
  });

  it('never waits for work you started yourself, or for a provider with no published hours', () => {
    expect(ask(job({ off_peak: true }), { startedByYou: true })).toEqual({ wait: false });
    expect(ask(job({ off_peak: true }), { providers: ['anthropic'] })).toEqual({ wait: false });
  });

  it('never waits more than 12 hours past when it was due', () => {
    expect(ask(job({ off_peak: true }, 'user', now - OFF_PEAK_MAX_WAIT_MS))).toEqual({ wait: false });
    const v = ask(job({ off_peak: true }, 'user', now - OFF_PEAK_MAX_WAIT_MS + 30 * 60_000));
    expect(v.wait && v.until).toBe(now + 30 * 60_000);
  });
});

describe('the scheduler', () => {
  function rig(config: Record<string, unknown>, on = true) {
    let now = new Date('2026-11-16T02:00:10Z'); // Monday, peak
    const ran: string[] = [];
    const store = new MemoryAutomationStore();
    const runner = new AutomationRunner({}, {}, store, () => now, {
      zone: 'UTC',
      userHandlers: {
        notify: async () => {
          ran.push(now.toISOString());
          return { status: 'succeeded' };
        },
      },
      offPeak: offPeakHook({
        enabled: async () => on,
        providers: () => ['deepseek'],
        now: () => now.getTime(),
      }),
    });
    const make = () =>
      runner.create(
        {
          kind: 'notify',
          title: 'Brief',
          cron: '0 2 * * *',
          config: { title: 'x', ...config },
          enabled: true,
        },
        testOwnerAction(),
      );
    return { runner, ran, make, set: (iso: string) => (now = new Date(iso)), store };
  }

  it('leaves a due automation unrun through peak hours, then runs it once when they end', async () => {
    const r = rig({ off_peak: true });
    const a = await r.make();
    // Due at 2:00; make it due now (the first run was scheduled for the next day).
    await r.store.patch(a.id, { next_run_at: '2026-11-16T02:00:00.000Z' });
    await r.runner.tick();
    expect(r.ran).toEqual([]);
    r.set('2026-11-16T03:59:00Z');
    await r.runner.tick();
    expect(r.ran).toEqual([]);
    r.set('2026-11-16T04:00:05Z');
    await r.runner.tick();
    expect(r.ran).toHaveLength(1);
    await r.runner.tick();
    expect(r.ran).toHaveLength(1);
    // It waited on purpose: no "was off or asleep" note.
    const v = (await r.runner.views()).find((x) => x.id === a.id);
    expect(v?.last_detail ?? '').not.toMatch(/asleep/);
  });

  it('runs at once without the mark, with the switch off, or from Run now', async () => {
    const plain = rig({});
    const p = await plain.make();
    await plain.store.patch(p.id, { next_run_at: '2026-11-16T02:00:00.000Z' });
    await plain.runner.tick();
    expect(plain.ran).toHaveLength(1);

    const off = rig({ off_peak: true }, false);
    const o = await off.make();
    await off.store.patch(o.id, { next_run_at: '2026-11-16T02:00:00.000Z' });
    await off.runner.tick();
    expect(off.ran).toHaveLength(1);

    const marked = rig({ off_peak: true });
    const m = await marked.make();
    await marked.runner.runNow(m.id);
    expect(marked.ran).toHaveLength(1);
  });
});
