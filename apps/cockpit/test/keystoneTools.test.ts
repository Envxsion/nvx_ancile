/**
 * K2a: the inline tools, all offline, each with its numbers checked. The cost
 * estimate is checked against the model list's own prices.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const notices = vi.hoisted(() => [] as { title: string }[]);
vi.mock('../src/state/notify', () => ({ notify: (n: { title: string }) => notices.push(n) }));

import { mightBeTool } from '../src/keystone/toolHint';
import { calc, evaluate } from '../src/keystone/tools/calc';
import { cost, usd, willFit } from '../src/keystone/tools/cost';
import { runTools, timerRows } from '../src/keystone/tools/index';
import { base64, colour, contrast, hash, json, parseColour, regex, risky } from '../src/keystone/tools/text';
import { offsetMinutes, readDate, time, zoneOf } from '../src/keystone/tools/time';
import { readDuration, resetTimers, runningTimers, timer } from '../src/keystone/tools/timers';
import type { ToolCtx } from '../src/keystone/tools/types';
import { convert, units } from '../src/keystone/tools/units';

const NOW = new Date('2026-11-07T01:30:00Z'); // Saturday 7 November, 12:30 pm in Sydney
const ctx: ToolCtx = {
  now: NOW,
  zone: 'Australia/Sydney',
  models: [
    { id: 'anthropic/claude-sonnet-5.5', name: 'Sonnet 5.5', price: { in: 3, out: 15 } },
    { id: 'anthropic/claude-haiku-5', name: 'Haiku 5', price: { in: 0.8, out: 4 } },
    { id: 'ollama/qwen3:14b', name: 'Qwen3 14B', price: { in: 0, out: 0 } },
  ],
  hardware: {
    os: 'windows',
    ram_gb: 32,
    gpu: { name: 'RTX 4070', vram_gb: 12, shared: false },
    disk_free_gb: 200,
    disk_where: 'C:',
  },
};

describe('the calculator', () => {
  it.each([
    ['2+2', 4],
    ['(3 + 4) * 2', 14],
    ['2^10', 1024],
    ['15% of 80', 12],
    ['80 + 15%', 92],
    ['100 - 10%', 90],
    ['10 / 4', 2.5],
    ['3 x 4', 12],
    ['-(2 + 3)', -5],
    ['sqrt(16) + 1', 5],
    ['1,000 * 3', 3000],
    ['= 7 * 6', 42],
    ['2 ^ 3 ^ 2', 512],
  ])('%s = %d', (q, v) => {
    expect(evaluate(q)).toBeCloseTo(v, 10);
  });

  it('says it in the person’s grouping and copies the plain number', () => {
    expect(calc('1234 * 1000')).toMatchObject({ title: '= 1,234,000', copy: '1234000' });
    expect(calc('pi * 2')?.title).toBe('= 6.283185307');
  });

  it('leaves alone what is not a sum: a number, a date, a version, words', () => {
    for (const q of ['2026', '2026-11-07', '0.2.0', 'drift 2', '-5', 'thread 12'])
      expect(calc(q), q).toBeNull();
  });
});

describe('units', () => {
  it.each([
    ['5 km in miles', '3.1068560 miles'.replace('560', '56')],
    ['100 f to c', '37.777778 degrees Celsius'],
    ['0 c in f', '32 degrees Fahrenheit'],
    ['2 gib in mb', '2,147.4836 megabytes'],
    ['90 min in hours', '1.5 hours'],
    ['10 kg to lb', '22.046226 pounds'],
    ['1 mile in km', '1.609344 kilometres'],
  ])('%s', (q, title) => {
    expect(units(q)?.title).toBe(title);
  });

  it('converts exactly', () => {
    expect(convert(1, 'in', 'cm')).toBeCloseTo(2.54, 12);
    expect(convert(212, 'f', 'c')).toBeCloseTo(100, 12);
    expect(convert(1, 'mib', 'kib')).toBe(1024);
  });

  it('says when two units measure different things', () => {
    expect(units('5 kg in km')).toMatchObject({
      problem: true,
      title: 'kilograms and kilometres measure different things',
    });
  });
});

describe('dates and time zones', () => {
  it('knows cities, abbreviations and IANA names', () => {
    expect(zoneOf('tokyo')).toBe('Asia/Tokyo');
    expect(zoneOf('PST')).toBe('America/Los_Angeles');
    expect(zoneOf('Europe/Paris')).toBe('Europe/Paris');
    expect(zoneOf('atlantis')).toBeNull();
    expect(offsetMinutes('Australia/Sydney', NOW)).toBe(660);
    expect(offsetMinutes('UTC', NOW)).toBe(0);
  });

  it('tells the time elsewhere, in the 12-hour clock', () => {
    const a = time('time in tokyo', NOW, ctx.zone);
    expect(a?.title).toBe('10:30 am in Tokyo');
    expect(a?.detail).toMatch(/2 hours behind you/);
    expect(time('what time is it in london', NOW, ctx.zone)?.title).toBe('1:30 am in London');
  });

  it('moves a time between zones', () => {
    expect(time('3pm sydney in london', NOW, ctx.zone)?.title).toBe('4:00 am in London');
    expect(time('9am in new york', NOW, ctx.zone)?.title).toMatch(/^5:00 pm in New York/);
  });

  it('adds to a date and counts days', () => {
    expect(time('today + 3 weeks', NOW, ctx.zone)?.title).toBe('Saturday 28 November 2026');
    expect(time('in 10 days', NOW, ctx.zone)?.title).toBe('Tuesday 17 November 2026');
    expect(time('2 months ago', NOW, ctx.zone)?.title).toBe('Monday 7 September 2026');
    expect(time('days until 25 dec', NOW, ctx.zone)?.title).toBe('48 days');
    expect(time('2026-12-25 - 2026-11-07', NOW, ctx.zone)?.title).toBe('48 days');
    expect(time('next friday', NOW, ctx.zone)?.title).toBe('Friday 13 November 2026');
  });

  it('reads dates written several ways', () => {
    const d = (s: string) => new Date(readDate(s, NOW, ctx.zone) as number).toISOString().slice(0, 10);
    expect(d('25 dec')).toBe('2026-12-25');
    expect(d('dec 25')).toBe('2026-12-25');
    expect(d('3 march')).toBe('2027-03-03');
    expect(d('christmas')).toBe('2026-12-25');
    expect(d('tomorrow')).toBe('2026-11-08');
  });
});

describe('what tokens cost', () => {
  it('works it out from the model list’s prices: tokens / 1,000,000 × the price per million', () => {
    const a = cost('200k tokens on Sonnet 5.5', ctx);
    // 200,000 / 1,000,000 × $3 = $0.60 in; × $15 = $3.00 out.
    expect(a?.title).toBe('$0.60 as input, $3.00 as output on Sonnet 5.5');
    expect(a?.detail).toContain('200,000 tokens at $3.00 in and $15.00 out per million');
    expect(cost('1.5m input tokens on haiku', ctx)?.title).toBe('$1.20 as input on Haiku 5');
    expect(cost('how much is 50k output tokens on sonnet', ctx)?.title).toBe('$0.75 as output on Sonnet 5.5');
    expect(cost('300 tokens on haiku', ctx)?.title).toBe('$0.0002 as input, $0.0012 as output on Haiku 5');
  });

  it('says a plan or local model has no price per token, and names no model it cannot find', () => {
    expect(cost('1m tokens on qwen3', ctx)?.title).toBe('Qwen3 14B has no price per token');
    expect(cost('1m tokens on gemini ultra', ctx)).toMatchObject({ problem: true });
  });

  it('formats money plainly', () => {
    expect(usd(0)).toBe('$0.00');
    expect(usd(0.00001)).toBe('under $0.0001');
    expect(usd(1234.5)).toBe('$1,234.50');
  });
});

describe('will it fit', () => {
  it('answers from the size, the precision and this computer’s memory', () => {
    const small = willFit('will a 7b fit', ctx);
    expect(small?.title).toMatch(/^Fits: a 7b model at /);
    const big = willFit('does llama 70b q4 fit my card', ctx);
    expect(big?.title).toBe("Won't fit: a 70b model at q4_K_M");
    expect(willFit('will qwen 14b q8 run', ctx)?.title).toMatch(/at q8_0$/);
  });

  it('says when the memory is not known yet', () => {
    expect(willFit('will a 7b fit', { ...ctx, hardware: null })).toMatchObject({ problem: true });
  });

  it('is not a sum', () => {
    expect(willFit('7 + 7', ctx)).toBeNull();
  });
});

describe('colour and contrast', () => {
  it('reads hex and rgb, and works out WCAG contrast', () => {
    expect(parseColour('#fff')).toEqual([255, 255, 255]);
    expect(parseColour('rgb(10, 20, 30)')).toEqual([10, 20, 30]);
    expect(contrast([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 5);
    const a = colour(`${'#'}333 on ${'#'}fff`);
    expect(a?.title).toBe('Contrast 12.63 to 1');
    expect(a?.detail).toMatch(/^Passes for all text \(AAA\)/);
    expect(colour(`${'#'}949494 on ${'#'}fff`)?.detail).toMatch(/^Large text only/);
    expect(colour(`${'#'}999 on ${'#'}fff`)?.detail).toMatch(/^Fails for text/);
  });

  it('describes one colour', () => {
    expect(colour(`${'#'}5a3fd6`)?.title).toBe(`${'#'}5a3fd6 · rgb(90, 63, 214) · hsl(251, 65%, 54%)`);
  });
});

describe('regex and JSON', () => {
  it('tests a pattern, with its groups', () => {
    expect(regex('regex /(\\d+)-(\\d+)/ on call 555-1234 now')).toMatchObject({
      title: '1 match: “555-1234”',
      detail: 'Groups: “555”, “1234”',
    });
    expect(regex('regex ^a.*z$ on abcz')?.title).toBe('1 match: “abcz”');
    expect(regex('regex /x/ on abc')?.title).toBe('No match');
  });

  it('refuses a pattern that can freeze the window, and one that is not valid', () => {
    expect(risky('(a+)+$')).toBe(true);
    expect(risky('(\\w*)*')).toBe(true);
    expect(risky('(ab)+c')).toBe(false);
    expect(regex('regex /(a+)+$/ on aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaab')).toMatchObject({ problem: true });
    expect(regex('regex /(/ on x')).toMatchObject({ problem: true, title: 'Not a valid pattern' });
  });

  it('checks JSON and lays it out', () => {
    expect(json('{"a":1,"b":[1,2]}')).toMatchObject({
      title: 'Valid JSON: an object with 2 keys',
      copy: '{\n  "a": 1,\n  "b": [\n    1,\n    2\n  ]\n}',
    });
    expect(json('json [1,2,3]')?.title).toBe('Valid JSON: a list of 3 items');
    expect(json('{"a":1,}')).toMatchObject({ title: 'Not valid JSON', problem: true });
  });
});

describe('base64 and hashes', () => {
  it('encodes and decodes UTF-8', () => {
    expect(base64('base64 hello')?.copy).toBe('aGVsbG8=');
    expect(base64('base64 decode aGVsbG8=')?.copy).toBe('hello');
    expect(base64('base64 héllo')?.copy).toBe('aMOpbGxv');
    expect(base64('base64 decode !!!')).toMatchObject({ problem: true });
  });

  it('hashes with Web Crypto', async () => {
    expect((await hash('sha256 hello'))?.copy).toBe(
      '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
    );
    expect((await hash('sha1 hello'))?.copy).toBe('aaf4c61ddcc5e8a2dabede0f3b482cd9aea9434d');
    expect(await hash('md5 hello')).toMatchObject({ problem: true });
  });
});

describe('timers', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetTimers();
    notices.length = 0;
  });
  afterEach(() => vi.useRealTimers());

  it('reads durations', () => {
    expect(readDuration('15 min')).toBe(900_000);
    expect(readDuration('1h 30m')).toBe(5_400_000);
    expect(readDuration('1 hour and 30 minutes')).toBe(5_400_000);
    expect(readDuration('half an hour')).toBe(1_800_000);
    expect(readDuration('15 minutes of fame')).toBeNull();
  });

  it('offers a timer or a reminder, starts it on Enter, and says when it is up', () => {
    const r = timer('remind me to check the build in 20 min');
    expect(r?.title).toBe('Remind me to check the build in 20 minutes');
    expect(r?.detail).toBe('On this computer: closing NVX Ancile stops it.');
    r?.action?.run();
    expect(runningTimers()).toHaveLength(1);
    expect(timerRows(Date.now())[0]).toMatchObject({
      title: 'Reminder: check the build',
      detail: '20 min left',
    });
    vi.advanceTimersByTime(20 * 60_000);
    expect(notices.at(-1)?.title).toBe('Reminder: check the build');
    expect(runningTimers()).toHaveLength(0);
    expect(timer('timer 5 min')?.title).toBe('Start a 5 minutes timer');
    expect(timer('25 hours')).toMatchObject({ problem: true });
  });

  it('stops one', () => {
    timer('timer 10 min')?.action?.run();
    const [row] = timerRows();
    row?.stop();
    expect(runningTimers()).toHaveLength(0);
    expect(timer('stop timer')?.title).toBe('No timers are running');
  });
});

describe('the door to the chunk', () => {
  it('loads the tools only for what could be one', () => {
    for (const q of [
      '2+2',
      'time in tokyo',
      'regex /a/ on a',
      '{"a":1}',
      'sha256 x',
      'timer 5 min',
      `${'#'}fff`,
    ])
      expect(mightBeTool(q), q).toBe(true);
    for (const q of ['tide tables', 'open settings', 'drift']) expect(mightBeTool(q), q).toBe(false);
  });

  it('answers once, cost and fit before the calculator', async () => {
    expect((await runTools('200k tokens on sonnet', ctx))[0]?.tool).toBe('cost');
    expect((await runTools('12 * 12', ctx))[0]?.title).toBe('= 144');
    expect(await runTools('open settings', ctx)).toEqual([]);
  });
});
