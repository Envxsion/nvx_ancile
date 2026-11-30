/**
 * ------------------------------------------------------------------
 *  Title    |  An answer taller than the Ctrl K bar
 *  Ref      |  Clarity pass: a tall answer was cut at 560 px with no
 *           |  sign it scrolled, and "0%" was set in a different face
 *           |  from "22" and "26"
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Hold the fix: the answer is a scroll region between its
 *           |  head and its actions, up to 85vh, with a hairline and a
 *           |  fade at the cut edge, and every figure shares one face.
 *  How      |  The stylesheet is read for the rules (a screenshot is
 *           |  the gallery's job: palette.keystone tallAnswer); the
 *           |  real AnswerView is driven with scroll events to see
 *           |  that the cue follows the scroll.
 * ------------------------------------------------------------------
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AnswerView } from '../src/keystone/AnswerView';
import { IDLE } from '../src/keystone/ask';

const css = readFileSync(join(__dirname, '..', 'src', 'keystone', 'keystone.css'), 'utf8');

describe('an answer taller than the bar', () => {
  it('is a scroll region between its head and its actions, up to 85vh, with a fade at the cut edge', () => {
    expect(css).toMatch(/\.keystone__ask--scroll \{[^}]*max-height: calc\(85vh/);
    expect(css).toMatch(/\.keystone__ask-body \{[^}]*overflow-y: auto/);
    for (const edge of ['below', 'above', 'both'])
      expect(css, edge).toMatch(
        new RegExp(`\\.keystone__ask-body\\[data-more='${edge}'\\] \\{[^}]*mask-image`),
      );
    // Hairlines at both cut edges: under the head and over the actions.
    expect(css).toMatch(
      /\.keystone__ask--scroll > \.keystone__ask-head \{[^}]*border-bottom: 1px solid var\(--hair\)/,
    );
    expect(css).toMatch(
      /\.keystone__ask--scroll > \.keystone__ask-actions \{[^}]*border-top: 1px solid var\(--hair\)/,
    );
  });

  it('tells the CSS which edge has more beyond it as it scrolls', () => {
    render(
      <AnswerView
        state={{ ...IDLE, phase: 'done', question: 'q', text: 'words' }}
        onBack={() => undefined}
        onOpenThread={() => undefined}
        onOpenCitation={() => undefined}
      />,
    );
    const body = screen.getByRole('region', { name: 'Answer details' });
    Object.defineProperty(body, 'scrollHeight', { value: 900, configurable: true });
    Object.defineProperty(body, 'clientHeight', { value: 300, configurable: true });
    body.scrollTop = 0;
    fireEvent.scroll(body);
    expect(body.dataset.more).toBe('below');
    body.scrollTop = 200;
    fireEvent.scroll(body);
    expect(body.dataset.more).toBe('both');
    body.scrollTop = 600;
    fireEvent.scroll(body);
    expect(body.dataset.more).toBe('above');
    // Short enough to fit: no cue at all.
    Object.defineProperty(body, 'scrollHeight', { value: 300, configurable: true });
    body.scrollTop = 0;
    fireEvent.scroll(body);
    expect(body.dataset.more).toBeUndefined();
  });

  it('draws every figure in the data face: chart ticks too, so 0% sits with 22 and 26', () => {
    const views = readFileSync(join(__dirname, '..', 'src', 'styles', 'surface-views.css'), 'utf8');
    expect(views).toMatch(/\.sf-plot__tick \{[^}]*font-family: var\(--font-mono\)/);
    const tokens = readFileSync(
      join(__dirname, '..', '..', '..', 'packages', 'aperture', 'src', 'tokens.css'),
      'utf8',
    );
    expect(tokens).toMatch(/\[data-num\] \{[^}]*font-family: var\(--font-mono\)/);
  });
});
