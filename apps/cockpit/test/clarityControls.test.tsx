/**
 * ------------------------------------------------------------------
 *  Title    |  Clarity pass: controls you can read
 *  Ref      |  Clarity pass (25 Nov) · design note: clarity pass
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Hold the three Aperture parts the clarity pass added or
 *           |  changed, so no screen can quietly lose them:
 *           |    IconButton   a 32 px floor (44 on touch), a name it
 *           |                 must carry, a tooltip by default, and a
 *           |                 lint that fails on an icon-only button
 *           |                 with no name anywhere in the app;
 *           |    Segmented    the chosen option is unmistakable in
 *           |                 every look: an edge that holds 3:1
 *           |                 against the unchosen ground, words at
 *           |                 4.5:1, weight 500 against 400;
 *           |    Section      a header, a caption and a body on the
 *           |                 closed spacing scale, folding with the
 *           |                 right ARIA.
 *  How      |  Real components in jsdom for behaviour; the token CSS
 *           |  read the way the browser would (tokenCss.ts) for the
 *           |  contrast; the source read for the lint and the scale.
 *  Note     |  3:1 is WCAG 1.4.11's floor for the shape that marks a
 *           |  state. The measure is the chosen option's edge against
 *           |  the well the unchosen options sit in, because that is
 *           |  the line the eye follows to find the choice.
 * ------------------------------------------------------------------
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { IconButton, Section, Segmented, TooltipProvider } from '@nvx/aperture';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { unnamedIconButtons } from './iconButtonScan';
import { contrast, type Look, parse, read, stripComments, tokensFor, topRules } from './tokenCss';

const A = '../../../packages/aperture/src/';

/* ---- IconButton ---------------------------------------------------------------- */

describe('IconButton', () => {
  it('is named by `label`, and shows the name with its shortcut in a tooltip by default', async () => {
    render(
      <TooltipProvider>
        <IconButton label="Search" shortcut="Ctrl K">
          <svg aria-hidden="true" />
        </IconButton>
      </TooltipProvider>,
    );
    const btn = screen.getByRole('button', { name: 'Search' });
    expect(btn).toHaveAccessibleName('Search');
    btn.focus();
    fireEvent.focus(btn);
    const tip = await screen.findByRole('tooltip');
    expect(tip).toHaveTextContent('Search');
    expect(tip).toHaveTextContent('Ctrl');
    expect(tip.querySelectorAll('kbd')).toHaveLength(2);
  });

  it('works with no provider above it, so a standalone screen or a test never throws', () => {
    expect(() =>
      render(
        <IconButton label="Close">
          <svg aria-hidden="true" />
        </IconButton>,
      ),
    ).not.toThrow();
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
  });

  it('draws no tooltip of its own for a call site that says tip={false} (it wraps a Tip, or keeps a title)', () => {
    render(
      <IconButton label="Pin" tip={false} data-demo="b">
        <svg aria-hidden="true" />
      </IconButton>,
    );
    const btn = document.querySelector<HTMLElement>('[data-demo="b"]');
    btn?.focus();
    if (btn) fireEvent.focus(btn);
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(screen.getByRole('button', { name: 'Pin' })).toBeInTheDocument();
  });

  it('stays quiet when focus arrives without the keyboard (a dialog opening), and speaks for a keyboard focus', async () => {
    const real = Element.prototype.matches;
    const keyboard = { on: false };
    const spy = vi.spyOn(Element.prototype, 'matches').mockImplementation(function (
      this: Element,
      sel: string,
    ) {
      return sel === ':focus-visible' ? keyboard.on : real.call(this, sel);
    });
    try {
      render(
        <IconButton label="Close" data-demo="c">
          <svg aria-hidden="true" />
        </IconButton>,
      );
      const btn = document.querySelector<HTMLElement>('[data-demo="c"]') as HTMLElement;
      btn.focus();
      fireEvent.focus(btn);
      expect(screen.queryByRole('tooltip')).toBeNull();
      btn.blur();
      fireEvent.blur(btn);
      keyboard.on = true;
      btn.focus();
      fireEvent.focus(btn);
      expect(await screen.findByRole('tooltip')).toHaveTextContent('Close');
    } finally {
      spy.mockRestore();
    }
  });

  it('refuses a raw aria-label in the types, so new code names the button with `label` and gets the tooltip', () => {
    // The directive is the test: if aria-label ever type-checks again, `pnpm typecheck` fails on this line.
    render(
      // @ts-expect-error aria-label is not a prop of IconButton; use label
      <IconButton aria-label="Copy" data-demo="a">
        <svg aria-hidden="true" />
      </IconButton>,
    );
    expect(document.querySelector('[data-demo="a"]')).not.toBeNull();
  });

  it('keeps the button when it is disabled, so it does not remount and lose its place', () => {
    const { rerender } = render(
      <IconButton label="Undo">
        <svg aria-hidden="true" />
      </IconButton>,
    );
    const before = screen.getByRole('button', { name: 'Undo' });
    rerender(
      <IconButton label="Undo" disabled>
        <svg aria-hidden="true" />
      </IconButton>,
    );
    expect(screen.getByRole('button', { name: 'Undo' })).toBe(before);
    expect(before).toBeDisabled();
  });

  it('is never smaller than 32 px, and 44 px on touch, in the stylesheet', () => {
    const css = stripComments(read(`${A}button.css`));
    const sized = topRules(css).filter((r) => /ap-btn--icon/.test(r.prelude) && /--h\s*:/.test(r.body));
    expect(sized.length).toBeGreaterThan(0);
    for (const r of sized) {
      const h = /--h\s*:\s*(\d+)px/.exec(r.body);
      if (!h) continue;
      // The large form (lg) is bigger; every other icon button is at the floor or above it.
      expect(Number(h[1]), r.prelude).toBeGreaterThanOrEqual(32);
    }
    // The drawn control grows to --ctl, which is 44 on touch (context.css).
    expect(css).toMatch(/\.ap-btn--icon,[\s\S]*?min-width: max\(var\(--h\), var\(--ctl, 24px\)\)/);
    const ctx = read(`${A}context.css`);
    expect(ctx).toMatch(/\[data-sized-for='touch'\]\s*\{[^}]*--ctl: max\(44px/);
  });
});

/* ---- the lint: an icon-only button with no name fails -------------------------- */

describe('an icon-only button must say what it does', () => {
  it('finds each way of leaving it out (so the lint below can fail)', () => {
    const bad = [
      '<IconButton onClick={go}><Icon name="close" /></IconButton>',
      '<IconButton type="button" size="xs" onClick={go}>x</IconButton>',
      '<Button icon variant="bar" onClick={go}><Icon name="more" /></Button>',
      '<button type="button" className="x" onClick={go}>\n  <Icon name="more" size={14} />\n</button>',
      '<button type="button"><svg viewBox="0 0 16 16"><path d="M1 1" /></svg></button>',
    ];
    for (const src of bad) expect(unnamedIconButtons(src), src).toHaveLength(1);
  });

  it('lets a named one through: label, aria-label, aria-labelledby, title or a spread', () => {
    const good = [
      '<IconButton label="Close" onClick={go}><Icon name="close" /></IconButton>',
      '<Button icon aria-label="Close" onClick={go}><Icon name="close" /></Button>',
      '<IconButton aria-labelledby={id}><Icon name="close" /></IconButton>',
      '<button type="button" title="Close"><Icon name="close" /></button>',
      '<button type="button" {...rest}><Icon name="close" /></button>',
      '<button type="button"><Icon name="close" /> Close</button>',
      '<Button variant="primary">Send message</Button>',
    ];
    for (const src of good) expect(unnamedIconButtons(src), src).toHaveLength(0);
  });

  it('holds for every screen in the app', () => {
    const root = join(__dirname, '..', 'src');
    const found: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx$/.test(name) && !/\.(test|stories)\.tsx$/.test(name)) {
          for (const u of unnamedIconButtons(readFileSync(p, 'utf8')))
            found.push(`${relative(root, p).split(sep).join('/')}:${u.line} <${u.tag}>`);
        }
      }
    };
    walk(root);
    expect(
      found,
      `Give each a label (IconButton label="...") or an aria-label:\n${found.join('\n')}`,
    ).toEqual([]);
  });
});

/* ---- Segmented: the chosen option is unmistakable ------------------------------- */

const LOOKS: Look[] = [];
for (const contrastPref of ['standard', 'high']) {
  LOOKS.push({ theme: 'dark', contrast: contrastPref }, { theme: 'light', contrast: contrastPref });
  for (const tint of ['graphite', 'ink', 'obsidian'])
    LOOKS.push({ theme: 'dark', tint, contrast: contrastPref });
  for (const [theme, ids] of [
    ['light', ['lime', 'ivory-silk', 'sandstone', 'chalk-paper']],
    ['dark', ['basalt', 'obsidian', 'ember', 'maroon-silk']],
  ] as const)
    for (const look of ids) LOOKS.push({ theme, look, contrast: contrastPref });
}
const nameOf = (l: Look) => `${l.theme}/${l.look ?? 'default'}/${l.tint ?? 'graphite'}/${l.contrast}`;

describe('Segmented: the chosen option reads at a glance', () => {
  it('draws an edge that holds 3:1 against the unchosen ground, in every look', () => {
    const bad: string[] = [];
    for (const l of LOOKS) {
      const t = tokensFor(l);
      const edge = parse(t['--ink-3']);
      const ratio = contrast(edge, parse(t['--well']));
      if (!(ratio >= 3)) bad.push(`${nameOf(l)}: edge on the well ${ratio.toFixed(2)}`);
      for (const face of ['--raise', '--surface-2']) {
        const onFace = contrast(edge, parse(t[face]));
        if (!(onFace >= 3)) bad.push(`${nameOf(l)}: edge on ${face} ${onFace.toFixed(2)}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('holds 4.5:1 for the chosen words on the plate and the others on the well, in every look', () => {
    const bad: string[] = [];
    for (const l of LOOKS) {
      const t = tokensFor(l);
      for (const face of ['--raise', '--surface-2']) {
        const r = contrast(parse(t['--ink']), parse(t[face]));
        if (!(r >= 4.5)) bad.push(`${nameOf(l)}: chosen on ${face} ${r.toFixed(2)}`);
      }
      const r = contrast(parse(t['--ink-2']), parse(t['--well']));
      if (!(r >= 4.5)) bad.push(`${nameOf(l)}: unchosen on the well ${r.toFixed(2)}`);
    }
    expect(bad).toEqual([]);
  });

  it('measures what it claims: a choice drawn only as raised-on-well would fail the 3:1 floor', () => {
    // The old plate (a raise-to-surface gradient on the well, no edge) is the case this test exists to catch.
    const t = tokensFor({ theme: 'dark' });
    expect(contrast(parse(t['--raise']), parse(t['--well']))).toBeLessThan(3);
    const day = tokensFor({ theme: 'light' });
    expect(contrast(parse(day['--raise']), parse(day['--well']))).toBeLessThan(3);
  });

  it('marks the choice a second way that is not colour: weight 500 against 400, and an edge layer', () => {
    const css = stripComments(read(`${A}toggle.css`));
    const rules = topRules(css);
    const weight = (sel: RegExp) =>
      Number(
        /font-weight:\s*(\d+)/.exec(
          rules.find((r) => sel.test(r.prelude) && /font-weight/.test(r.body))?.body ?? '',
        )?.[1],
      );
    expect(weight(/^\.ap-seg__opt$/)).toBe(400);
    expect(weight(/aria-checked='true'\]/)).toBe(500);
    // The edge is --ink-3, drawn as the plate's own shape (its ::before), the face a cut layer inside it (its
    // ::after), and the choice is never signal violet. The plate paints nothing itself, so a checker that reads
    // the colour behind the words reads the well, not the 1 px edge.
    const edge = rules.find((r) => /^\.ap-seg__plate::before,/.test(r.prelude) && /--ink-3/.test(r.body));
    expect(edge?.body).toContain('background: var(--ink-3)');
    const face = rules.find((r) => /^\.ap-seg__plate::after,/.test(r.prelude));
    expect(face?.body).toContain('inset: 1px');
    const plate = rules.find((r) => /^\.ap-seg__plate,\s*\.ap-seg__opt\[data-plate\],/.test(r.prelude));
    expect(plate?.body).not.toMatch(/(^|[\s;{])background:/);
    const seg = css.slice(css.indexOf('Segmented: one well'), css.indexOf('A bare native checkbox'));
    expect(seg).not.toMatch(/var\(--signal/);
  });

  it('is a radio group: the arrow keys, Home and End move the choice and the focus together', () => {
    const picked = vi.fn();
    function Demo() {
      return (
        <Segmented
          label="World"
          value="night"
          onChange={picked}
          options={[
            { value: 'day', label: 'Day' },
            { value: 'night', label: 'Night' },
            { value: 'schedule', label: 'Day and night' },
          ]}
        />
      );
    }
    render(<Demo />);
    const night = screen.getByRole('radio', { name: 'Night' });
    expect(night).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'Day' })).toHaveAttribute('aria-checked', 'false');
    // The label carries its own text so the heavier form can hold its width.
    expect(night.querySelector('.ap-seg__label')).toHaveAttribute('data-seg', 'Night');
    night.focus();
    fireEvent.keyDown(night, { key: 'ArrowRight' });
    expect(picked).toHaveBeenLastCalledWith('schedule');
    fireEvent.keyDown(night, { key: 'Home' });
    expect(picked).toHaveBeenLastCalledWith('day');
    fireEvent.keyDown(night, { key: 'End' });
    expect(picked).toHaveBeenLastCalledWith('schedule');
  });
});

/* ---- Section ------------------------------------------------------------------- */

describe('Section', () => {
  it('is a region named by its title, with one caption line and an action', () => {
    render(
      <Section
        title="Effects"
        caption="How richly blur and motion are drawn."
        actions={<a href="#x">Reset</a>}
      >
        <p>body</p>
      </Section>,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Effects' })).toBeInTheDocument();
    expect(screen.getByText('How richly blur and motion are drawn.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Reset' })).toBeInTheDocument();
    expect(screen.getByText('body')).toBeInTheDocument();
  });

  it('folds with aria-expanded and aria-controls, and a shut body is inert but still in the page', () => {
    const toggle = vi.fn();
    const { rerender } = render(
      <Section
        title="Type"
        collapsible
        open={false}
        onToggle={toggle}
        summary="Interface font, heading width"
      >
        <p>fonts</p>
      </Section>,
    );
    const head = screen.getByRole('button', { name: /Type/ });
    expect(head).toHaveAttribute('aria-expanded', 'false');
    const body = document.getElementById(head.getAttribute('aria-controls') ?? '');
    expect(body).not.toBeNull();
    expect(body).toHaveAttribute('inert');
    expect(screen.getByText('fonts')).toBeInTheDocument();
    expect(screen.getByText('Interface font, heading width')).toBeInTheDocument();
    fireEvent.click(head);
    expect(toggle).toHaveBeenCalledOnce();
    rerender(
      <Section title="Type" collapsible open onToggle={toggle} summary="Interface font, heading width">
        <p>fonts</p>
      </Section>,
    );
    expect(screen.getByRole('button', { name: /Type/ })).toHaveAttribute('aria-expanded', 'true');
    expect(body).not.toHaveAttribute('inert');
    // The summary says what is inside only while it is shut.
    expect(screen.queryByText('Interface font, heading width')).toBeNull();
  });

  it('spaces itself on the closed scale only: no pixel literal for padding, margin or gap', () => {
    const css = stripComments(read(`${A}section.css`));
    const bad: string[] = [];
    for (const r of topRules(css))
      for (const d of r.body.split(';')) {
        const m = /^\s*(padding[\w-]*|margin[\w-]*|gap|row-gap|column-gap)\s*:\s*([\s\S]*)$/.exec(d);
        if (!m) continue;
        const value = m[2] ?? '';
        const literal = value
          .replace(/var\(--sp-[1-7]\)/g, '')
          .replace(/\b0\b/g, '')
          .replace(/auto/g, '');
        if (/\d/.test(literal)) bad.push(`${r.prelude} { ${d.trim()} }`);
      }
    expect(bad).toEqual([]);
    // The scale itself is closed at seven steps (tokens.css): 4, 8, 12, 16, 24, 32, 48.
    const tokens = read(`${A}tokens.css`);
    const scale = [...tokens.matchAll(/--sp-([1-7]):\s*(\d+)px/g)].map((m) => `${m[1]}=${m[2]}`);
    expect(scale).toEqual(['1=4', '2=8', '3=12', '4=16', '5=24', '6=32', '7=48']);
  });
});
