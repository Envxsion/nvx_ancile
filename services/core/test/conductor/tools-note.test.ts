/**
 * ------------------------------------------------------------------
 *  Title    |  The tools note says to draw, and how
 *  Ref      |  roadmap DI1, GU1 (CMP1b)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  In a real thread Sonnet said "I have no map tool" until
 *           |  it was pushed, redrew a rotatable page as a flat sketch
 *           |  when told "use a2ui", and needed the person to edge it
 *           |  towards a card at all. The note a model reads with its
 *           |  tools now says plainly to draw a picture, a map, a
 *           |  diagram, a 3D view, a chart or a comparison, names the
 *           |  three tiers and when each fits, says what a person
 *           |  means by "a2ui", prefers a canvas card to a fenced html
 *           |  block in a thread, and allows three cards in an answer.
 *           |  It keeps what it said before about asking, memory,
 *           |  schedules, the person's own data and short answers.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { TOOLS_NOTE } from '../../src/conductor/prompt';

describe('the tools note', () => {
  it('tells a model to draw, and never to say it has no map or drawing tool', () => {
    expect(TOOLS_NOTE).toMatch(
      /When a picture, map, diagram, 3D view, chart or comparison would help, draw it with surface_emit instead of describing it/,
    );
    expect(TOOLS_NOTE).toMatch(/never say you have no map or drawing tool: this is it/);
    expect(TOOLS_NOTE).toMatch(/does not have to ask twice/);
  });

  it('says what the person means by a2ui, a card, a visual or a surface', () => {
    expect(TOOLS_NOTE).toMatch(/if they say a2ui, a card, a visual or a surface, they mean surface_emit/);
  });

  it('names the three tiers in order, each only if it is offered', () => {
    const pre = TOOLS_NOTE.indexOf('a pre-made kind');
    const compose = TOOLS_NOTE.indexOf('else compose');
    const canvas = TOOLS_NOTE.indexOf(
      'a canvas, a self-contained page of HTML, CSS and JavaScript with no network',
    );
    expect(pre).toBeGreaterThan(-1);
    expect(compose).toBeGreaterThan(pre);
    expect(canvas).toBeGreaterThan(compose);
    expect(TOOLS_NOTE).toMatch(/sketch block for a still picture, map or diagram/);
    expect(TOOLS_NOTE).toMatch(/should move, turn or be explored/);
    expect(TOOLS_NOTE).toMatch(/Compose and canvas only if they are offered/);
  });

  it('prefers a canvas card to a fenced html block in a thread, when it is offered', () => {
    expect(TOOLS_NOTE).toMatch(
      /a canvas card is the native way to show a live page, so when it is offered prefer it to a fenced html block/,
    );
  });

  it('allows up to three cards in one answer', () => {
    expect(TOOLS_NOTE).toMatch(/up to three cards in one answer/);
    expect(TOOLS_NOTE).not.toMatch(/one card an answer|one surface an answer|only one card/i);
  });

  it('keeps what it said before: ask with a card, the person’s own data, remember, schedule, short answers', () => {
    expect(TOOLS_NOTE).toMatch(
      /ask with surface_emit \(a form for several questions, choices for one pick\)/,
    );
    expect(TOOLS_NOTE).toMatch(
      /spend, runs, cache or usage, show it with a chart, table, timeline or figures bound to a view/,
    );
    expect(TOOLS_NOTE).toMatch(/asks you to remember something, use surface_emit with kind memory/);
    expect(TOOLS_NOTE).toMatch(/propose it at once with kind schedule/);
    expect(TOOLS_NOTE).toMatch(/A short answer is better in words\.$/);
  });
});
