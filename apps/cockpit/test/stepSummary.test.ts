/**
 * A finished turn's work in one line (25 Nov). "4 steps · 12s" said how much and nothing about what; the line now
 * says what was done, counted by kind, so a long turn can stay folded and still be read. And pressing it opens it
 * without the line you pressed sliding away.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { correction, holdPosition, scrollParent } from '../src/thread/holdPosition';
import {
  countSteps,
  elapsed,
  MAX_CLAUSES,
  type StepLike,
  summariseSteps,
  workedFor,
} from '../src/thread/stepSummary';

const s = (tool: string, args: unknown = {}): StepLike => ({ tool, args });
const edit = (file: string) => s('Edit', { file_path: file });
const read = (file: string) => s('Read', { file_path: file });
const many = (n: number, make: (i: number) => StepLike) => Array.from({ length: n }, (_, i) => make(i));

describe('countSteps', () => {
  it('counts files by distinct path, not by call', () => {
    const c = countSteps([
      edit('/a.ts'),
      edit('/a.ts'),
      edit('C:\\a.ts'),
      edit('/b.ts'),
      read('/a.ts'),
      read('/a.ts'),
    ]);
    expect(c.edited).toBe(3);
    expect(c.read).toBe(1);
    expect(c.total).toBe(6);
  });

  it('puts every kind of call in one family, with a catch-all so nothing is lost', () => {
    const c = countSteps([
      s('Write', { file_path: '/new.ts' }),
      s('MultiEdit', { file_path: '/m.ts' }),
      s('apply_patch', {}),
      s('apply_patch', {}),
      s('fs_delete', { path: '/old.ts' }),
      s('Bash', { command: 'ls' }),
      s('python_run', { code: '1' }),
      s('Grep', { pattern: 'x' }),
      s('Glob', { pattern: '*.ts' }),
      s('ls', { path: '.' }),
      s('WebSearch', { query: 'q' }),
      s('WebFetch', { url: 'https://example.com' }),
      s('Task', { description: 'look' }),
      s('TodoWrite', { todos: [] }),
      s('image_generate', { prompt: 'x' }),
      s('mcp__github__create_issue', {}),
      s('Frobnicate', {}),
    ]);
    expect(c).toMatchObject({
      // The write, the multi-edit and two patches with no path are four files.
      edited: 4,
      deleted: 1,
      ran: 2,
      searched: 3,
      web: 1,
      pages: 1,
      subagents: 1,
      plans: 1,
      images: 1,
      other: 2,
      total: 17,
    });
    // Every step is in a family and in only one: with no repeated files the families add up to the steps.
    const sum =
      c.edited +
      c.deleted +
      c.ran +
      c.read +
      c.searched +
      c.web +
      c.pages +
      c.subagents +
      c.plans +
      c.images +
      c.other;
    expect(sum).toBe(c.total);
  });
});

describe('summariseSteps', () => {
  it('says what was done, in the order changes, commands, looking', () => {
    const steps = [
      ...many(4, (i) => edit(`/f${i}.ts`)),
      s('Bash', { command: 'pnpm test' }),
      read('/x.ts'),
      s('Grep', { pattern: 'a' }),
      s('Grep', { pattern: 'b' }),
    ];
    expect(summariseSteps(steps)).toBe('Edited 4 files, ran 1 command, read 1 file, and searched twice');
  });

  it('is plain for one family, and joins two without a comma', () => {
    expect(summariseSteps(many(5, (i) => read(`/f${i}.ts`)))).toBe('Read 5 files');
    expect(summariseSteps([edit('/a.ts'), s('Bash', { command: 'x' }), s('Bash', { command: 'y' })])).toBe(
      'Edited 1 file and ran 2 commands',
    );
  });

  it('says how often in words for once and twice, then in digits', () => {
    const g = (n: number) => summariseSteps(many(n, (i) => s('Grep', { pattern: `p${i}` })));
    expect(g(1)).toBe('Searched once');
    expect(g(2)).toBe('Searched twice');
    expect(g(3)).toBe('Searched 3 times');
  });

  it('names the web and subagents by their own words', () => {
    expect(
      summariseSteps([
        s('WebSearch', { query: 'a' }),
        s('WebSearch', { query: 'b' }),
        s('WebFetch', { url: 'u' }),
      ]),
    ).toBe('Searched the web twice and fetched 1 page');
    expect(summariseSteps(many(3, () => s('Task', { description: 'x' })))).toBe('Asked 3 subagents');
  });

  it('folds the tail into "other steps" past four families, so it stays one line', () => {
    const steps = [
      edit('/a.ts'),
      s('fs_delete', { path: '/b' }),
      s('Bash', { command: 'x' }),
      read('/c'),
      s('Grep', { pattern: 'x' }),
      s('WebSearch', { query: 'x' }),
      s('TodoWrite', { todos: [] }),
    ];
    const line = summariseSteps(steps);
    expect(line).toBe('Edited 1 file, deleted 1 file, ran 1 command, and 4 other steps');
    // The count of the tail is the steps in it, however many families.
    expect(line.split(',').length).toBeLessThanOrEqual(MAX_CLAUSES);
  });

  it('is empty for no steps, and never invents a count', () => {
    expect(summariseSteps([])).toBe('');
    expect(summariseSteps([s('Frobnicate')])).toBe('Used 1 other tool');
  });
});

describe('workedFor', () => {
  it('reads as a person would, and says nothing under a second', () => {
    expect(workedFor(63_000)).toBe('Worked for 1m 3s');
    expect(workedFor(12_000)).toBe('Worked for 12s');
    expect(workedFor(3_900_000)).toBe('Worked for 1h 5m');
    expect(workedFor(900)).toBe('');
    expect(elapsed(0)).toBe('0s');
  });
});

describe('holding a line where it is', () => {
  /** A scroller and a line in it, whose screen position the test moves. */
  function stage() {
    const scroller = document.createElement('div');
    scroller.setAttribute('data-scrollable', '');
    const line = document.createElement('summary');
    scroller.append(line);
    document.body.append(scroller);
    let top = 300;
    let scrollTop = 1000;
    // The line moves on screen when the scroller scrolls, as it does in a page.
    Object.defineProperty(scroller, 'scrollTop', {
      get: () => scrollTop,
      set: (v: number) => {
        top -= v - scrollTop;
        scrollTop = v;
      },
    });
    line.getBoundingClientRect = () => ({ top }) as DOMRect;
    return {
      scroller,
      line,
      moveTo: (y: number) => {
        top = y;
      },
      scrolled: () => scrollTop,
      onScreen: () => top,
    };
  }

  beforeEach(() => vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] }));
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('is zero when nothing moved, and the distance when something did', () => {
    expect(correction(300, 300)).toBe(0);
    expect(correction(300, 300.4)).toBe(0);
    expect(correction(300, 340)).toBe(40);
    expect(correction(300, 260)).toBe(-40);
  });

  it('puts the scroller back by how far the line moved, so the line stays under the pointer', () => {
    const w = stage();
    holdPosition(w.line);
    // Something under the page's feet (the thread following its end) pushes the line down by 40.
    w.moveTo(340);
    vi.advanceTimersByTime(20);
    expect(w.scrolled()).toBe(1040);
    // And the line is where it was.
    expect(w.onScreen()).toBe(300);
  });

  it('does nothing while nothing moves', () => {
    const w = stage();
    holdPosition(w.line);
    vi.advanceTimersByTime(400);
    expect(w.scrolled()).toBe(1000);
  });

  it('lets go when the reader takes over, so it never fights a wheel', () => {
    const w = stage();
    holdPosition(w.line);
    w.scroller.dispatchEvent(new Event('wheel'));
    w.moveTo(380);
    vi.advanceTimersByTime(400);
    expect(w.scrolled()).toBe(1000);
  });

  it('stops by itself after its frames', () => {
    const w = stage();
    holdPosition(w.line, 3);
    vi.advanceTimersByTime(200);
    w.moveTo(500);
    vi.advanceTimersByTime(200);
    expect(w.scrolled()).toBe(1000);
  });

  it('finds the thread scroller, or the nearest box that scrolls', () => {
    const w = stage();
    expect(scrollParent(w.line)).toBe(w.scroller);
    const bare = document.createElement('p');
    document.body.append(bare);
    expect(scrollParent(bare)).toBeNull();
  });
});
