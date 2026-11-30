/**
 * ------------------------------------------------------------------
 *  Title    |  UX2: Settings rows, selects and glossary words
 *  Ref      |  UX2 (spec UX2), items 1 and 2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Keep three faults seen on screen
 *           |  on 25 Nov from coming back:
 *           |  - a Settings row whose words collapsed beside a long
 *           |    run of chips (the grid gave the control all it asked
 *           |    for and the words what was left);
 *           |  - a bare browser <select> (a Pro part's own, and one
 *           |    in the lab);
 *           |  - a glossary word drawn as a terminal card because it
 *           |    shared the class `term` with the tool-step terminal.
 *  How      |  The glossary word is rendered as the sentence mounts
 *           |  it and checked against every rule in tools.css. The
 *           |  Pro part's selects are adopted inside the section
 *           |  LocalPresets mounts. A source scan lists every raw
 *           |  <select> in the Cockpit. The row grid is read from
 *           |  settings.css (jsdom cannot lay a box out; the real
 *           |  boxes are measured in tests/gallery/specs/ux2.spec.ts).
 * ------------------------------------------------------------------
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { cleanup, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Term } from '../src/help/Term';
import { useScrollbarGap } from '../src/thread/scrollbarGap';
import { adoptSelects, useAdoptSelects } from '../src/ui/adoptSelects';

const SRC = join(__dirname, '..', 'src');
const read = (p: string) => readFileSync(join(SRC, p), 'utf8');

afterEach(cleanup);

describe('a glossary word in a sentence', () => {
  it('is not the terminal card: no rule for the tool-step terminal reaches it', () => {
    render(
      <p>
        Models grouped by who pays: your <Term id="plan-vs-key">plan</Term>.
      </p>,
    );
    const word = screen.getByRole('button', { name: 'plan' });
    expect(word.classList.contains('term')).toBe(false);
    // Every selector tools.css writes for the terminal card starts from the bare class `term`.
    const tools = read('styles/tools.css').replace(/\/\*[\s\S]*?\*\//g, '');
    const selectors = [...tools.matchAll(/([^{}]+)\{/g)]
      .flatMap((m) => (m[1] ?? '').split(','))
      .map((s) => s.trim())
      .filter((s) => /(^|[\s>:(])\.term(?![\w-])/.test(s) && !s.includes('::') && !s.includes('['));
    expect(selectors.length).toBeGreaterThan(0);
    for (const s of selectors) {
      const target = s.split(/\s+/).pop() ?? s;
      // Only the last compound matters: `.term` itself, or `.term .x`. The word has no children.
      if (/^\.term(?![\w-])/.test(target) && !target.includes(' ')) {
        expect(word.matches(target), s).toBe(false);
      }
    }
  });

  it('is styled by its own class in learn.css and keeps the sentence’s size in a Settings panel', () => {
    const learn = read('styles/learn.css');
    expect(learn).toMatch(/\.gloss-term\s*\{/);
    expect(learn).not.toMatch(/^\.term\s*\{/m);
    const settings = read('styles/settings.css');
    const floor = settings.match(/\.st-panel \.gloss-term\[role='button'\][^{]*\{([^}]*)\}/);
    expect(floor?.[1]).toBeTruthy();
    expect(floor?.[1]).toMatch(/font:\s*inherit/);
    expect(floor?.[1]).not.toMatch(/line-height:\s*24px/);
  });
});

describe('a bare select from a Pro part', () => {
  it('takes the Aperture Select’s look and keeps its value and its change handler', () => {
    let seen = '';
    function Section() {
      const box = useRef<HTMLElement>(null);
      useAdoptSelects(box);
      return (
        <section ref={box} className="local-presets">
          <select
            className="input"
            aria-label="Notebook"
            defaultValue="b"
            onChange={(e) => {
              seen = e.target.value;
            }}
          >
            <option value="a">A</option>
            <option value="b">B</option>
          </select>
        </section>
      );
    }
    render(<Section />);
    const sel = screen.getByRole('combobox', { name: 'Notebook' }) as HTMLSelectElement;
    expect(sel.classList.contains('ap-input')).toBe(true);
    expect(sel.classList.contains('ap-input--select')).toBe(true);
    expect(sel.classList.contains('input')).toBe(false);
    expect(sel.value).toBe('b');
    // The same change handler still runs.
    sel.value = 'a';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    expect(seen).toBe('a');
  });

  it('adopts a select that is drawn later, and leaves an Aperture Select alone', async () => {
    const root = document.createElement('div');
    root.innerHTML = '<select class="ap-input ap-input--select"></select>';
    expect(adoptSelects(root)).toBe(0);
    root.innerHTML = '<select></select>';
    expect(adoptSelects(root)).toBe(1);
  });
});

/** Every raw <select> in the Cockpit's own source, by path. */
function rawSelects(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) rawSelects(p, out);
    else if (
      /\.tsx$/.test(name) &&
      !/\.stories\.tsx$/.test(name) &&
      /<select[\s>]/.test(readFileSync(p, 'utf8'))
    )
      out.push(relative(SRC, p).split(sep).join('/'));
  }
  return out.sort();
}

describe('the Cockpit’s selects', () => {
  it('are Aperture’s Select, except one that is listed with a reason', () => {
    expect(rawSelects(SRC)).toEqual([
      // The Ctrl+K filters: drawn by the command surface (aperture command.css styles `.ap-cmd__filters select`).
      'palette/SearchFilters.tsx',
    ]);
  });
});

describe('one column for the thread (item 3)', () => {
  const thread = read('styles/thread.css');
  const column = thread.slice(thread.indexOf('One column for the whole thread'));
  // The list's measure is in ThreadView; the composer's, beside the track and the blocker, is in ComposerNotices.
  const view = `${read('thread/ThreadView.tsx')}\n${read('thread/ComposerNotices.tsx')}`;

  it('grows with the pane from the reading width and stops at a cap between 1040 and 1100 px', () => {
    const cap = Number(/--col-cap:\s*(\d+)px/.exec(thread)?.[1]);
    expect(cap).toBeGreaterThanOrEqual(1040);
    expect(cap).toBeLessThanOrEqual(1100);
    // The column is the pane's room, never more than the cap: no fixed width, no window width.
    expect(thread).toMatch(
      /\.thread__measure\[data-wide\] \{\s*max-width: min\(100%, var\(--col-cap\)\);?\s*\}/,
    );
    expect(column).not.toMatch(/@media/);
  });

  it('holds the list and the composer in the same column, so every block has the same edges', () => {
    // Both measures are marked; the loading skeleton and a measure in a story are not (they keep today's column).
    expect(view.match(/className="thread__measure" data-wide/g)?.length).toBe(2);
    expect(view).toMatch(/<div className="thread__measure">\s*<Skeleton/);
    // Nothing steps out of, or is padded in to, a narrower measure any more.
    expect(thread).not.toMatch(/--pad\b/);
    expect(thread).not.toMatch(/--span\b/);
    expect(thread).not.toMatch(/@property --(col-w|wide-w)/);
    expect(thread).not.toMatch(/margin-inline:\s*calc\(-1 \* /);
  });

  it('lets the prose and the surfaces take the column inside the thread, and keeps the measure elsewhere', () => {
    expect(column).toMatch(
      /\.thread__measure\[data-wide\] \.msg\[data-role='assistant'\] \.msg__body,\s*\.thread__measure\[data-wide\] \.msg-lazy \{\s*max-width: none/,
    );
    expect(column).toMatch(
      /\.thread__measure\[data-wide\] \.msg\[data-role='assistant'\] \.msg__body:has\(> \.sf, > \* > \.sf\) \{\s*width: 100%/,
    );
    // A message in a side panel or a card has no marked measure: its reading measure rules are as they were.
    expect(thread).toMatch(/\.msg\[data-role='assistant'\] \.msg__body \{[^}]*max-width: var\(--measure\)/);
    expect(read('styles/surfaces.css')).toMatch(
      /\.msg__body:has\(> \.sf, > \* > \.sf\) \{\s*width: min\(100%, var\(--measure\)\)/,
    );
  });

  it('keeps your message on its side and the hover toolbar on the column', () => {
    expect(thread).toMatch(/\.msg\[data-role='user'\] \{[^}]*justify-items: start/);
    expect(thread).toMatch(/\.msg__actions \{[^}]*right: 0/);
    // The row that holds the toolbar is as wide as the column, so right: 0 is the column's edge.
    expect(thread).not.toMatch(/\.msg\[data-role='assistant'\] \{\s*padding-inline/);
  });

  it('gives the composer the scrollbar’s room, so the list and the composer are centred on one line', () => {
    expect(thread).toMatch(
      /\.thread__composer \{\s*padding-inline-end: calc\(var\(--gutter\) \+ var\(--sb, 0px\)\)/,
    );
    expect(view).toContain('useScrollbarGap(scroller,');
    const watched: Element[] = [];
    let notify: () => void = () => undefined;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          notify = cb;
        }
        observe(el: Element) {
          watched.push(el);
        }
        disconnect() {}
      },
    );
    function Frame() {
      const scroller = useRef<HTMLDivElement>(null);
      useScrollbarGap(scroller, true);
      return (
        <div data-testid="frame">
          <div ref={scroller} data-testid="scroller">
            <div />
          </div>
        </div>
      );
    }
    render(<Frame />);
    const frame = screen.getByTestId('frame');
    const scroller = screen.getByTestId('scroller');
    // No scrollbar room (jsdom, or an overlay scrollbar): nothing is taken.
    expect(frame.style.getPropertyValue('--sb')).toBe('0px');
    // The scrollbar appears while the box itself does not change: the column inside is watched too.
    expect(watched).toContain(scroller.firstElementChild);
    Object.defineProperty(scroller, 'offsetWidth', { configurable: true, value: 1000 });
    Object.defineProperty(scroller, 'clientWidth', { configurable: true, value: 985 });
    notify();
    expect(frame.style.getPropertyValue('--sb')).toBe('15px');
    vi.unstubAllGlobals();
  });

  it('marks no layout opt-out in the list', () => {
    expect(read('thread/MessageList.tsx')).not.toContain('data-layout-ok');
  });
});

describe('the bottom tab (item 3)', () => {
  const css = read('styles/terminal.css');

  it('has a band of its own under the main pane while it is there, so nothing sits under it', () => {
    expect(css).toMatch(/--grab-h:\s*max\(22px, calc\(var\(--hit, 44px\) \/ 2\)\)/);
    expect(css).toMatch(
      /:root\[data-device='tablet'\] \.shell:has\(> \.term-grabber\) > \.shell__main \{\s*margin-bottom: var\(--grab-h\)/,
    );
  });
});

describe('a Settings row', () => {
  const css = read('styles/settings.css');
  const rule = (css.match(/\n\.st-row \{([^}]*)\}/) ?? [])[1] ?? '';

  it('gives the words a readable minimum and lets the control shrink so chips wrap', () => {
    expect(rule).toMatch(
      /grid-template-columns:\s*minmax\(min\(15rem,\s*100%\),\s*1fr\)\s*minmax\(0,\s*max-content\)/,
    );
    expect(rule).not.toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\)\s*auto/);
  });

  it('stacks the control under the words when the container is narrow, and chips line up on the left', () => {
    expect(css).toMatch(
      /@container st \(max-width: 600px\)\s*\{\s*\.st-row \{\s*grid-template-columns: minmax\(0, 1fr\);/,
    );
    const glance = (css.match(/\n\.st-glance \{([^}]*)\}/) ?? [])[1] ?? '';
    expect(glance).toMatch(/flex-wrap:\s*wrap/);
    expect(glance).toMatch(/justify-content:\s*flex-start/);
  });

  it('wraps the buttons of a panel’s bar under its sentence', () => {
    const pages = read('styles/pages.css');
    const bar = (pages.match(/\n\.admin__bar \{([^}]*)\}/) ?? [])[1] ?? '';
    expect(bar).toMatch(/flex-wrap:\s*wrap/);
    expect(pages).toMatch(/\.admin__lede \{[^}]*flex:\s*1 1 min\(100%, 28rem\)/);
  });
});
