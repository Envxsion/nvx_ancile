/**
 * Every guide tour can run: its screens are real routes, and every step's
 * target is drawn by the components of the screen the step happens on (or
 * by the frame around every screen). A renamed data-tour, or a tour that
 * points at a screen it never opens, fails here instead of floating.
 */
import { describe, expect, it } from 'vitest';
import { pickFor, placeOf, routeMatches } from '../src/help/tourPlace';
import { TOURS } from '../src/help/tours';
import { CORE_ARTICLES as ARTICLES } from './guideCore';
import { draws, ROUTES, routeIssues, SHELL, targetIssues } from './tourCheck';

// The check itself is test/tourCheck.ts; test/tourCheck.test.ts proves it fails when a tour is wrong.
describe('guide tours', () => {
  it('finds the routes it checks against', () => {
    expect(ROUTES.get('/flows')).toMatch(/FlowsPage\.tsx$/);
    expect(ROUTES.get('/n/$notebookId')).toMatch(/Notebook\.tsx$/);
    expect(SHELL.size).toBeGreaterThan(10);
    // The frame alone does not draw a screen's own targets, so the check is real.
    expect(draws(SHELL, 'flow-canvas')).toBe(false);
    expect(draws(SHELL, 'notebook-ask')).toBe(false);
    expect(draws(SHELL, 'palette')).toBe(true);
  });

  for (const tour of Object.values(TOURS)) {
    describe(tour.title, () => {
      it('starts and moves only to routes that exist, with a way to fill their parameter', () => {
        expect(routeIssues(tour), tour.id).toEqual([]);
      });

      it('lights only targets drawn on the screen each step is on', () => {
        expect(targetIssues(tour), tour.id).toEqual([]);
      });
    });
  }

  it('each article that offers a tour names one that exists', () => {
    for (const a of ARTICLES) if (a.tour) expect(TOURS[a.tour], a.id).toBeDefined();
  });

  it('the flows tour starts on the Flows tab', () => {
    expect(placeOf(TOURS.flows as never, 0)?.route).toBe('/flows');
  });
});

describe('where a tour step happens', () => {
  it('matches route patterns', () => {
    expect(routeMatches('/flows', '/flows')).toBe(true);
    expect(routeMatches('/flows', '/flows/')).toBe(true);
    expect(routeMatches('/flows', '/flows/f1')).toBe(false);
    expect(routeMatches('/n/$notebookId', '/n/abc')).toBe(true);
    expect(routeMatches('/n/$notebookId', '/n/abc/flow')).toBe(false);
    expect(routeMatches('/', '/t/x')).toBe(false);
  });

  it('a step keeps the screen of the step before it until it names its own', () => {
    const flows = TOURS.flows as never;
    expect(placeOf(flows, 1)).toEqual({ route: '/flows/$flowId', needs: 'flow' });
    expect(placeOf(flows, 2)).toEqual({ route: '/flows/$flowId', needs: 'flow' });
  });

  it('picks a notebook with sources, a thread in one, and a workspace flow', () => {
    const lists = {
      notebooks: [
        { id: 'empty', sources: 0 },
        { id: 'full', sources: 3 },
      ],
      threads: [
        { id: 't-plain', notebookId: null },
        { id: 't-grounded', notebookId: 'full' },
      ],
      flows: [
        { id: 'block', scope: 'workspace', name: 'Block: x' },
        { id: 'nb', scope: 'notebook', name: 'N' },
        { id: 'ws', scope: 'workspace', name: 'W' },
      ],
    };
    expect(pickFor('notebook', lists)).toBe('full');
    expect(pickFor('thread', lists)).toBe('t-grounded');
    expect(pickFor('flow', lists)).toBe('ws');
    expect(pickFor('flow', { flows: [] })).toBeNull();
  });
});
