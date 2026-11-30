/**
 * H5a item 3: the check itself must be able to fail. test/tours.test.ts runs it over every real tour; this
 * file feeds it tours that are wrong in each way it claims to catch, and a What is new collection whose
 * feature has no tour, and expects each to be named. Without this, a check that passes everything would pass.
 */
import { describe, expect, it } from 'vitest';
import { TOURS } from '../src/help/tours';
import type { Tour } from '../src/help/tourTypes';
import { featuresOf, missingTours, RELEASES, type Release } from '../src/help/whatsNew';
import { drawsIn, ROUTES, routeIssues, SHELL, stripComments, targetIssues } from './tourCheck';

const tour = (steps: Tour['steps'], start: Tour['start'] = { route: '/flows' }): Tour => ({
  id: 'bad',
  title: 'Bad',
  minutes: 1,
  start,
  steps,
});
const step = (over: Partial<Tour['steps'][number]> = {}): Tour['steps'][number] => ({
  title: 'A step',
  body: 'It says something.',
  ...over,
});

describe('the check finds the routes and screens it reads', () => {
  it('reads the router, and every tour of the app', () => {
    expect(ROUTES.get('/flows')).toMatch(/FlowsPage\.tsx$/);
    expect(ROUTES.get('/n/$notebookId')).toMatch(/Notebook\.tsx$/);
    expect(ROUTES.get('/t/$threadId')).toBeDefined();
    expect(SHELL.size).toBeGreaterThan(10);
  });

  it('finds nothing wrong with the real tours', () => {
    for (const t of Object.values(TOURS)) {
      expect(routeIssues(t), t.id).toEqual([]);
      expect(targetIssues(t), t.id).toEqual([]);
    }
  });
});

describe('a target that is not on its screen', () => {
  it('is named when no component of the screen draws it', () => {
    const issues = targetIssues(tour([step({ target: 'no-such-target-anywhere' })]));
    expect(issues).toHaveLength(1);
    expect(issues[0]?.step).toBe(1);
    expect(issues[0]?.what).toContain('no-such-target-anywhere');
  });

  it('is named when another screen draws it, not this one', () => {
    // The notebook's ask box is drawn on a notebook's page, not on the Flows list.
    expect(targetIssues(tour([step({ target: 'notebook-ask' })]))).toHaveLength(1);
    expect(
      targetIssues(tour([step({ target: 'notebook-ask' })], { route: '/n/$notebookId', needs: 'notebook' })),
    ).toEqual([]);
  });

  it('is found when the frame around every screen draws it', () => {
    expect(targetIssues(tour([step({ target: 'palette' })]))).toEqual([]);
    expect(targetIssues(tour([step({ target: 'drawer-notes' })]))).toEqual([]);
  });

  it('is named when a setting row is not a row, or not of the group the step is on', () => {
    expect(
      targetIssues(
        tour([step({ target: 'setting:no.such.row' })], {
          route: '/settings/$group',
          exact: '/settings/models',
        }),
      ),
    ).toHaveLength(1);
    expect(
      targetIssues(
        tour([step({ target: 'setting:models.free' })], {
          route: '/settings/$group',
          exact: '/settings/privacy',
        }),
      ),
    ).toHaveLength(1);
    expect(
      targetIssues(
        tour([step({ target: 'setting:models.free' })], {
          route: '/settings/$group',
          exact: '/settings/models',
        }),
      ),
    ).toEqual([]);
  });

  it('is not found in a comment', () => {
    expect(drawsIn('<div data-tour="real" />', 'real')).toBe(true);
    expect(drawsIn('// <div data-tour="real" />', 'real')).toBe(false);
    expect(drawsIn('/**\n *  data-tour="real" is drawn by x\n */\nconst a = 1;', 'real')).toBe(false);
    expect(drawsIn("const x = { tour: 'real' };", 'real')).toBe(true);
    // A web address in a string is not a comment, and what follows it is still code.
    expect(stripComments('const u = \'https://a.b\'; const t = <i data-tour="real" />;')).toContain(
      'data-tour="real"',
    );
  });
});

describe('a screen that is not there', () => {
  it('is named when the route is not in the router', () => {
    expect(routeIssues(tour([step()], { route: '/no/such/screen' }))).toHaveLength(1);
  });

  it('is named when a route with a parameter has nothing to fill it with', () => {
    expect(routeIssues(tour([step()], { route: '/n/$notebookId' }))).toHaveLength(1);
    expect(routeIssues(tour([step()], { route: '/flows', needs: 'notebook' }))).toHaveLength(1);
    expect(routeIssues(tour([step()], { route: '/n/$notebookId', needs: 'notebook' }))).toEqual([]);
  });

  it('is named when the row to open at is not a row of the group', () => {
    const at = { route: '/settings/$group', exact: '/settings/models', hash: 'noSuchRow' };
    expect(routeIssues(tour([step()], at))).toHaveLength(1);
    expect(routeIssues(tour([step()], { ...at, hash: 'free' }))).toEqual([]);
  });

  it('is named when a step opens a drawer tab that does not exist', () => {
    expect(routeIssues(tour([step({ tab: 'nope' as never })]))).toHaveLength(1);
    expect(routeIssues(tour([step({ tab: 'notes' })]))).toEqual([]);
  });
});

describe('a main feature with no tour', () => {
  const release = (tours: string[]): Release => ({
    id: '9.9.9',
    article: 'whats-new-9-9-9',
    lead: 'Lead.',
    groups: [
      {
        title: 'Things',
        features: tours.map((t, i) => ({ id: `f${i}`, title: `Feature ${i}`, line: 'A line.', tour: t })),
      },
    ],
  });

  it('is named when its tour does not exist, or has no steps', () => {
    const tours = { have: tour([step()]), empty: { ...tour([]), id: 'empty' } };
    expect(missingTours(release(['have']), tours)).toEqual([]);
    expect(missingTours(release(['have', 'gone']), tours)).toEqual(['f1']);
    expect(missingTours(release(['empty']), tours)).toEqual(['f0']);
  });

  it('is named when two features share a tour, so a Show me would not say which', () => {
    expect(missingTours(release(['have', 'have']), { have: tour([step()]) })).toEqual(['f1']);
  });

  it('finds no such feature in any release of the app', () => {
    for (const r of RELEASES) {
      expect(missingTours(r, TOURS), r.id).toEqual([]);
      expect(featuresOf(r).length, r.id).toBeGreaterThan(0);
    }
  });
});
