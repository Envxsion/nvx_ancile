/**
 * ------------------------------------------------------------------
 *  Title    |  Every surface's provenance line reads true
 *  Ref      |  roadmap DI1, XP7 · PX3 item 1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A chart is not a question: its line names the data it
 *           |  was drawn from. "Asked by the model" stays on choices
 *           |  and forms only.
 *  How      |  provenanceOf is the one function every frame uses.
 *  Note     |  The mounted chart is covered in surfaceViews.test.tsx.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { provenanceOf } from '../src/surfaces/a2ui/provenance';

const model = (kind: string, spec: Record<string, unknown> = {}) => ({
  source: 'model' as const,
  origin: null,
  kind,
  spec,
});

describe('provenance lines', () => {
  it('names the data of a view, with its range', () => {
    expect(provenanceOf(model('chart', { view: 'usage.spend', params: { days: 30 } }))).toBe(
      'From your usage records, last 30 days',
    );
    expect(provenanceOf(model('figures', { view: 'usage.figures', params: { days: 7 } }))).toBe(
      'From your usage records, last 7 days',
    );
    expect(provenanceOf(model('table', { view: 'runs.recent', params: { days: 1 } }))).toBe(
      'From your run history, today',
    );
    expect(provenanceOf(model('timeline', { view: 'runs.timeline', params: { run: 'latest' } }))).toBe(
      'From your run history',
    );
  });

  it('says "Asked" only for a question', () => {
    expect(provenanceOf(model('choices'))).toBe('Asked by the model');
    expect(provenanceOf(model('form'))).toBe('Asked by the model');
    for (const kind of ['chart', 'compare', 'action', 'schedule', 'memory', 'diagram', 'plan'])
      expect(provenanceOf(model(kind, { view: 'usage.spend', params: {} }))).not.toBe('Asked by the model');
    expect(provenanceOf(model('plan'))).toBe('The model’s plan');
  });

  it('names a surface from outside by its source, never as asked', () => {
    expect(
      provenanceOf({ source: 'outside', origin: { from: 'mcp', server: 'Docs' }, kind: 'a2ui', spec: {} }),
    ).toBe('From Docs');
    expect(
      provenanceOf({ source: 'outside', origin: { from: 'file', name: 'x.json' }, kind: 'a2ui', spec: {} }),
    ).toBe('From a file you opened');
  });

  it('says NVX Ancile made what the Cockpit drew itself', () => {
    expect(provenanceOf({ source: 'ancile', origin: null, kind: 'changes', spec: {} })).toBe(
      'From NVX Ancile',
    );
  });
});
