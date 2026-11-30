/**
 * ------------------------------------------------------------------
 *  Title    |  DI3f: the kinds `schedule` and `memory` in the contracts
 *  Ref      |  roadmap DI1, GU1 · packages/contracts/src/surface-kinds
 *  ID       |  contracts/test
 * ------------------------------------------------------------------
 *  Purpose  |  A schedule is proposed in words the automations' own
 *           |  parser reads, never as a cron string a model made up; a
 *           |  memory line is one short statement that is never a
 *           |  secret. Both read as plain text for history, and both
 *           |  compile to a valid A2UI createSurface.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import {
  AVAILABLE_SURFACE_KINDS,
  estimateTokens,
  SURFACE_CATALOG,
  SURFACE_GUIDE_MAX_TOKENS,
  surfaceGuide,
  surfaceToolDescription,
} from '../src/surface-catalog';
import { checkSurface, surfaceProblemsText } from '../src/surface-check';
import { readWhen } from '../src/surface-kinds/schedule';
import { surfaceLine, surfaceText } from '../src/surface-text';
import { compileSurface } from '../src/surface-wire';

const schedule = (spec: Record<string, unknown>) => ({
  kind: 'schedule',
  spec: { request: 'Summarise what changed in my repos last week', when: 'every Monday at 9 am', ...spec },
});
const memory = (spec: Record<string, unknown>) => ({
  kind: 'memory',
  spec: { line: 'Uses pnpm, not npm', scope: 'everywhere', ...spec },
});
const refused = (input: unknown) => {
  const r = checkSurface(input);
  if (r.ok) throw new Error('should have been refused');
  return surfaceProblemsText(r);
};

describe('schedule', () => {
  it('passes with a time in words, and the example passes', () => {
    expect(checkSurface(schedule({})).ok).toBe(true);
    expect(checkSurface(SURFACE_CATALOG.schedule.example).ok).toBe(true);
  });

  it('reads the time with the automations own parser, and gives the same answer every time', () => {
    const a = readWhen('every Monday at 9 am');
    expect(a).toEqual({ ok: true, cron: '0 9 * * 1' });
    expect(readWhen('every Monday at 9 am')).toEqual(a);
    expect(readWhen('weekdays at 6 pm')).toEqual({ ok: true, cron: '0 18 * * 1-5' });
  });

  it.each(['0 9 * * 1', '*/15 * * * *', '0 9 * * 1-5', '30 2 1 * *'])(
    'refuses a cron string a model made up: %s',
    (when) => {
      const text = refused(schedule({ when }));
      expect(text).toContain('in words');
      expect(text).toContain('cron');
    },
  );

  it('refuses a time the parser cannot read, with the parser’s own hint', () => {
    const text = refused(schedule({ when: 'whenever it feels right' }));
    expect(text).toContain('is not a time NVX Ancile reads');
  });

  it('refuses a run more often than every five minutes', () => {
    expect(refused(schedule({ when: 'every minute' }))).toMatch(/5 minutes/);
  });

  it('refuses a request that is only a time, a field it does not know and a model id that is not one', () => {
    expect(refused(schedule({ request: 'every Monday at 9 am' }))).toContain('request');
    expect(refused(schedule({ colour: 'blue' }))).toContain('colour');
    expect(refused(schedule({ model: 'not a model!' }))).toContain('model');
  });

  it('refuses Markdown and over-long text like every other kind', () => {
    expect(refused(schedule({ request: 'Summarise **everything** that changed' }))).toContain('Markdown');
    expect(refused(schedule({ title: 'x'.repeat(81) }))).toContain('80');
  });

  it('says a person can read it in plain words, and what the line for history holds', () => {
    const r = checkSurface(schedule({ title: 'Weekly repo summary' }));
    if (!r.ok) throw new Error('should pass');
    expect(surfaceText(r.call)).toContain('Nothing is made until the person presses Create.');
    expect(surfaceLine(r.call)).toBe('Proposed schedule: Weekly repo summary');
    expect(estimateTokens(surfaceLine(r.call))).toBeLessThanOrEqual(60);
  });
});

describe('memory', () => {
  it('passes with one short line, and the example passes', () => {
    expect(checkSurface(memory({})).ok).toBe(true);
    expect(checkSurface(SURFACE_CATALOG.memory.example).ok).toBe(true);
  });

  it('refuses a secret, a question, one word and a paragraph', () => {
    expect(refused(memory({ line: 'My password is hunter2 for the server' }))).toContain('password');
    expect(refused(memory({ line: 'My api key is on the sticky note' }))).toContain('token');
    expect(refused(memory({ line: 'Do I use pnpm or npm?' }))).toContain('question');
    expect(refused(memory({ line: 'pnpm' }))).toContain('short sentence');
    expect(refused(memory({ line: Array.from({ length: 70 }, (_, i) => `word${i}`).join(' ') }))).toContain(
      'one short line',
    );
  });

  it('refuses a scope it does not have, Markdown and a hidden character', () => {
    expect(refused(memory({ scope: 'private' }))).toContain('scope');
    expect(refused(memory({ line: 'Uses **pnpm** always' }))).toContain('Markdown');
    expect(refused(memory({ line: 'Uses pnpm‮ not npm' }))).toContain('control');
  });

  it('says what memory will hold in plain text and keeps the history line short', () => {
    const r = checkSurface(memory({ scope: 'notebook', why: 'You said so.' }));
    if (!r.ok) throw new Error('should pass');
    const t = surfaceText(r.call);
    expect(t).toContain('Remember this? Uses pnpm, not npm');
    expect(t).toContain('this notebook');
    expect(t).toContain('Nothing is kept until the person presses Keep.');
    expect(estimateTokens(surfaceLine(r.call))).toBeLessThanOrEqual(60);
  });
});

describe('the catalogue holds both', () => {
  it('lists them as drawn kinds, each with its shape in the use line the tool description carries', () => {
    expect(AVAILABLE_SURFACE_KINDS).toContain('schedule');
    expect(AVAILABLE_SURFACE_KINDS).toContain('memory');
    for (const k of ['schedule', 'memory'] as const) {
      expect(SURFACE_CATALOG[k].use.startsWith(`${k} {`), k).toBe(true);
      expect(surfaceToolDescription()).toContain(SURFACE_CATALOG[k].use);
    }
  });

  it('keeps each guide, with its example, under the limit and names every field in it', () => {
    for (const k of ['schedule', 'memory'] as const) {
      expect(estimateTokens(surfaceGuide(k)), k).toBeLessThanOrEqual(SURFACE_GUIDE_MAX_TOKENS);
    }
    for (const f of ['request', 'when', 'title', 'where', 'model'])
      expect(surfaceGuide('schedule')).toContain(f);
    for (const f of ['line', 'scope', 'why']) expect(surfaceGuide('memory')).toContain(f);
  });

  it('tells a model that nothing is made or kept until the person presses', () => {
    expect(surfaceGuide('schedule')).toContain('until the person presses Create');
    expect(surfaceGuide('memory')).toContain('until the person presses Keep');
  });

  it('compiles each to an inside-wire createSurface that binds the editable value', () => {
    const s = checkSurface(schedule({}));
    const m = checkSurface(memory({}));
    if (!s.ok || !m.ok) throw new Error('should pass');
    const base = {
      id: 'sf_0123456789abcdef',
      source: 'model' as const,
      run_id: 'run_1',
      wait: false,
      private: false,
      tainted: false,
    };
    const cs = compileSurface({ ...base, kind: 'schedule', spec: s.call.spec as never });
    const cm = compileSurface({ ...base, kind: 'memory', spec: m.call.spec as never });
    expect(cs.createSurface.components[0]).toMatchObject({ id: 'root', component: 'Schedule' });
    expect(cs.createSurface.dataModel).toMatchObject({ when: 'every Monday at 9 am' });
    expect(cm.createSurface.components[0]).toMatchObject({
      id: 'root',
      component: 'Memory',
      line: { '@path': '/line' },
    });
    expect(cm.createSurface.dataModel).toEqual({ line: 'Uses pnpm, not npm' });
  });
});
