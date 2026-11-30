/**
 * ------------------------------------------------------------------
 *  Title    |  DI3e: the plan and changes kinds (contracts)
 *  Ref      |  roadmap DI1, GU1 · DI3e
 *  ID       |  contracts/test
 * ------------------------------------------------------------------
 *  Purpose  |  A plan is written once and moved with a short call. The
 *           |  first spec a model writes (tasks, todos, in_progress,
 *           |  a step by its number, Markdown in a title, a file list
 *           |  with the changes) is read as ours and drawn; only a plan
 *           |  with no steps or with more than twelve is refused, with
 *           |  a sentence that says what to change. `changes` takes a
 *           |  run id or nothing. Both sit beside the one surface of
 *           |  an answer, their guides fit, their examples pass, and
 *           |  their text forms never carry the step wording.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { SURFACE_KINDS } from '../src/surface';
import {
  AVAILABLE_SURFACE_KINDS,
  estimateTokens,
  SURFACE_CATALOG,
  SURFACE_GUIDE_MAX_TOKENS,
  surfaceGuide,
  surfaceIndex,
  surfaceToolDescription,
} from '../src/surface-catalog';
import { checkSurface, type SurfaceCheck } from '../src/surface-check';
import { ChangesSpec, normaliseChanges } from '../src/surface-kinds/changes';
import { normalisePlan, PlanSpecAny, planSummary } from '../src/surface-kinds/plan';
import { surfaceLine, surfaceText } from '../src/surface-text';

const plan = (spec: Record<string, unknown>, ctx = {}) => checkSurface({ kind: 'plan', spec }, ctx);
const changes = (spec: Record<string, unknown> = {}, ctx = {}) =>
  checkSurface({ kind: 'changes', spec }, ctx);
const codes = (c: SurfaceCheck) => (c.ok ? [] : c.problems.map((p) => p.code));
const said = (c: SurfaceCheck) => (c.ok ? '' : c.problems.map((p) => p.message).join('\n'));
const stored = (c: SurfaceCheck) => {
  if (!c.ok) throw new Error(said(c));
  return c.call.spec as Record<string, any>;
};
const read = (
  f: (s: Record<string, unknown>, n: string[]) => Record<string, unknown>,
  spec: Record<string, unknown>,
) => {
  const notes: string[] = [];
  return { spec: f(structuredClone(spec), notes), notes };
};

const step = (title: string, extra: object = {}) => ({ title, ...extra });
const PLAN = {
  goal: 'Move the date helpers into one module',
  steps: [step('Find every use'), step('Move them'), step('Update the imports'), step('Run the tests')],
};

/** Every key name in a zod schema, walking objects, arrays and optionals. */
function keysOf(schema: z.ZodType, out = new Set<string>()): Set<string> {
  const def = (schema as unknown as { _zod: { def: Record<string, unknown> } })._zod.def;
  if (def.type === 'object')
    for (const [k, v] of Object.entries(def.shape as Record<string, z.ZodType>)) {
      out.add(k);
      keysOf(v, out);
    }
  else if (def.type === 'array') keysOf(def.element as z.ZodType, out);
  else if (def.type === 'optional') keysOf(def.innerType as z.ZodType, out);
  return out;
}

describe('the catalogue holds both kinds', () => {
  it('names plan and changes, draws them, and gives each use line its compact shape', () => {
    expect(SURFACE_KINDS).toContain('plan');
    expect(SURFACE_KINDS).toContain('changes');
    expect(AVAILABLE_SURFACE_KINDS).toContain('plan');
    expect(AVAILABLE_SURFACE_KINDS).toContain('changes');
    // The model needs no guide read to write either: the shape, and the progress call, are in the line.
    expect(SURFACE_CATALOG.plan.use).toMatch(/^plan \{goal, steps \[\{title, note\?\}\]\}: /);
    expect(SURFACE_CATALOG.plan.use).toContain('plan {step, status doing|done|skipped|failed, note?}');
    expect(SURFACE_CATALOG.changes.use).toMatch(/^changes \{run\?\}: /);
    expect(surfaceIndex()).toContain('plan {goal');
    expect(surfaceIndex()).toContain('changes {run?}');
  });

  it('keeps each guide with its example under 350 tokens, and names every field of its schema', () => {
    for (const [k, schema] of [
      ['plan', PlanSpecAny],
      ['changes', ChangesSpec],
    ] as const) {
      const g = surfaceGuide(k);
      expect(estimateTokens(g), `${k} is ${estimateTokens(g)} tokens`).toBeLessThanOrEqual(
        SURFACE_GUIDE_MAX_TOKENS,
      );
      for (const key of keysOf(schema))
        expect(SURFACE_CATALOG[k].guide, `${k} guide names "${key}"`).toContain(key);
    }
  });

  it('keeps the tool description to the same budget as the catalogue test, with every kind', () => {
    expect(estimateTokens(surfaceToolDescription())).toBeLessThanOrEqual(940); // measured 745 after the merge of DI3b, DI3e and DI3f; see surface.test.ts for the later lines
  });

  it('has an example for each that passes the checker', () => {
    for (const k of ['plan', 'changes'] as const) {
      const r = checkSurface(SURFACE_CATALOG[k].example);
      expect(r.ok, `${k}: ${said(r)}`).toBe(true);
    }
  });

  it('says in each guide when the kind is the wrong answer', () => {
    expect(surfaceGuide('plan')).toMatch(/short job needs no plan/);
    expect(surfaceGuide('plan')).toMatch(/Refused: no steps, more than 12./);
    expect(surfaceGuide('changes')).toMatch(/Refused: when the run changed no file \(say so in words\)/);
  });
});

describe('plan: the steps, written once', () => {
  it('numbers the steps s1, s2 ... when none have an id and keeps the ones given', () => {
    expect(stored(plan(PLAN)).steps.map((s: any) => s.id)).toEqual(['s1', 's2', 's3', 's4']);
    const own = plan({ goal: 'g', steps: [step('a', { id: 's2' }), step('b'), step('c', { id: 'last' })] });
    // A given id is never used twice: the step with none takes the next free number.
    expect(stored(own).steps.map((s: any) => s.id)).toEqual(['s2', 's3', 'last']);
  });

  it('draws a plan of one step, and two steps with the same words: those are ordinary', () => {
    expect(plan({ goal: 'Rename a file', steps: [step('Rename it')] }).ok).toBe(true);
    expect(plan({ goal: 'g', steps: [step('Run the tests'), step('Run the tests')] }).ok).toBe(true);
  });

  it('refuses no steps and more than twelve, each with the sentence that says what to change', () => {
    expect(said(plan({ goal: 'g', steps: [] }))).toBe(
      'A plan needs at least one step. Add the steps the work really has, or write it in words.',
    );
    const many = Array.from({ length: 13 }, (_, i) => step(`Step number ${i}`));
    expect(codes(plan({ goal: 'g', steps: many }))).toContain('too_many_parts');
    expect(said(plan({ goal: 'g', steps: many }))).toMatch(
      /Group the small steps into one, then send the plan again/,
    );
    expect(codes(plan({ goal: 'g', steps: [step('a', { id: 'x' }), step('b', { id: 'x' })] }))).toContain(
      'duplicate_id',
    );
  });

  it('allows ordinary wording: a 70-character title and a 200-character line', () => {
    const title = 'Rewrite every caller of the old date helper so that it uses the new one';
    expect(title.length).toBeLessThanOrEqual(72);
    expect(plan({ goal: 'g', steps: [step(title, { note: 'x'.repeat(200) })] }).ok).toBe(true);
  });
});

describe('plan: read in the words models already use', () => {
  it('reads tasks as strings, a title for the goal, and Markdown habit as plain words', () => {
    const r = plan({
      title: '**Refactor** the `date` helpers',
      tasks: [
        'Find every use of `formatDate`',
        '**Move** them into dates.ts',
        '[Update](https://x.test) the imports',
      ],
    });
    const s = stored(r);
    expect(s.goal).toBe('Refactor the date helpers');
    expect(s.steps.map((x: any) => x.title)).toEqual([
      'Find every use of formatDate',
      'Move them into dates.ts',
      'Update the imports',
    ]);
    expect(s.steps.map((x: any) => x.id)).toEqual(['s1', 's2', 's3']);
  });

  it('reads the todo shape of an agent harness: content, status, activeForm', () => {
    const r = plan({
      todos: [
        { content: 'Find every use', status: 'pending', activeForm: 'Finding every use' },
        { content: 'Move them', status: 'in_progress', activeForm: 'Moving them' },
        { content: 'Update the imports', status: 'pending', priority: 'high' },
      ],
    });
    const s = stored(r);
    expect(s.goal).toBe('Plan');
    expect(s.steps.map((x: any) => x.title)).toEqual(['Find every use', 'Move them', 'Update the imports']);
    expect(Object.keys(s.steps[0])).not.toContain('status');
  });

  it('reads a plan given as the array itself, names for steps, and a description as the line under a title', () => {
    const s = stored(
      plan({ name: 'Ship it', plan: [{ name: 'Build', description: 'with pnpm' }, { step: 'Deploy' }] }),
    );
    expect(s.goal).toBe('Ship it');
    expect(s.steps).toEqual([
      { id: 's1', title: 'Build', note: 'with pnpm' },
      { id: 's2', title: 'Deploy' },
    ]);
  });

  it('keeps the words of a long title: cut at a word, the rest kept as its line', () => {
    const long =
      'Rewrite every caller of the old date helper so that it uses the new one and add a test for each of them';
    const s = stored(plan({ goal: 'g', steps: [step(long), step('Run the tests')] }));
    expect(s.steps[0].title.length).toBeLessThanOrEqual(72);
    expect(s.steps[0].title.endsWith('…')).toBe(true);
    expect(s.steps[0].note).toBe(long);
  });

  it('says what it read differently, for the tool to tell the model', () => {
    const { notes } = read(normalisePlan, { title: 'g', tasks: ['a', 'b'], owner: 'me' });
    expect(notes).toEqual(
      expect.arrayContaining(['tasks read as steps', 'title read as goal', 'left out owner']),
    );
  });

  it('still refuses what is unsafe or empty after reading: nothing is widened', () => {
    expect(codes(plan({ goal: 'g', tasks: [] }))).toContain('shape');
    expect(codes(plan({ goal: 'g', tasks: Array.from({ length: 14 }, (_, i) => `Do ${i}`) }))).toContain(
      'too_many_parts',
    );
    // Direction-override characters are dropped, not drawn.
    expect(stored(plan({ goal: 'g‮evil', tasks: ['a\u0007b', 'c'] })).goal).toBe('gevil');
  });
});

describe('plan: one step moving', () => {
  it('takes a step and a status, and the surface id or nothing', () => {
    expect(plan({ step: 's2', status: 'doing' }).ok).toBe(true);
    expect(
      plan({ step: 's2', status: 'failed', note: 'The tests broke', of: 'sf_0123456789abcdef' }).ok,
    ).toBe(true);
  });

  it('reads the words a model uses for a status and for a step', () => {
    expect(stored(plan({ step: 's2', status: 'in_progress' })).status).toBe('doing');
    expect(stored(plan({ step: 's2', status: 'Completed' })).status).toBe('done');
    expect(stored(plan({ step: 2, state: 'complete' }))).toMatchObject({ step: 's2', status: 'done' });
    expect(stored(plan({ step: 'Step 3', status: 'started' }))).toMatchObject({
      step: 's3',
      status: 'doing',
    });
    expect(stored(plan({ id: 's1', done: true }))).toMatchObject({ step: 's1', status: 'done' });
    expect(
      stored(plan({ step_id: 's1', status: 'error', message: '**Two** imports `failed`' })),
    ).toMatchObject({
      step: 's1',
      status: 'failed',
      note: 'Two imports failed',
    });
  });

  it('leaves out a plan id that is not one (it is this run’s own plan) and says so', () => {
    const r = read(normalisePlan, { step: 's1', status: 'done', plan: 'the date plan' });
    expect(r.spec.of).toBeUndefined();
    expect(r.notes.join(' ')).toMatch(/not a plan id/);
  });

  it('refuses a status it cannot read, with the words it takes, and the plan sent with a move', () => {
    expect(said(plan({ step: 's2', status: 'soonish' }))).toMatch(/status: .*doing|done|skipped|failed/);
    expect(said(plan({ step: 's2' }))).toMatch(/status: say doing, done, skipped, failed/);
    // A move that carries the plan again is read as the move: the plan is never re-sent.
    expect(stored(plan({ step: 's2', status: 'done', goal: 'g', steps: [step('a')] }))).toEqual({
      step: 's2',
      status: 'done',
    });
    // A step may be named by its words: Core finds it in the plan, and says which steps there are when it cannot.
    expect(plan({ step: 'two words here and more', status: 'done' }).ok).toBe(true);
    expect(said(plan({ step: '   ', status: 'done' }))).toMatch(/name the step by its id/);
  });
});

describe('both kinds sit beside the one surface of an answer', () => {
  const choices = {
    ask: 'Which one?',
    options: [
      { id: 'a', label: 'First' },
      { id: 'b', label: 'Second' },
    ],
  };
  it('a plan and the changes are allowed after a question, and a question after them', () => {
    expect(plan(PLAN, { earlier: [{ kind: 'choices' }] }).ok).toBe(true);
    expect(changes({}, { earlier: [{ kind: 'choices' }, { kind: 'plan' }] }).ok).toBe(true);
    expect(
      checkSurface({ kind: 'choices', spec: choices }, { earlier: [{ kind: 'plan' }, { kind: 'changes' }] })
        .ok,
    ).toBe(true);
  });

  it('a fourth ordinary card is still refused, and a plan does not count in the three', () => {
    const three = [{ kind: 'choices' }, { kind: 'form' }, { kind: 'compose' }];
    const r = checkSurface({ kind: 'choices', spec: choices }, { earlier: three });
    expect(said(r)).toBe('3 cards an answer at most. Keep the ones that matter and say the rest in words.');
    const withPlan = checkSurface(
      { kind: 'choices', spec: choices },
      { earlier: [{ kind: 'plan' }, ...three] },
    );
    expect(codes(withPlan)).toContain('too_many_cards');
    const planAndTwo = checkSurface(
      { kind: 'choices', spec: choices },
      { earlier: [{ kind: 'plan' }, { kind: 'choices' }, { kind: 'form' }] },
    );
    expect(planAndTwo.ok).toBe(true);
  });
});

describe('changes: the run, never a diff', () => {
  it('takes nothing (this run) or a run id', () => {
    expect(changes({}).ok).toBe(true);
    expect(changes({ run: 'run_01HZX3' }).ok).toBe(true);
  });

  it('reads a model’s first try: run_id, "current", a file list and a diff are read or left out', () => {
    expect(stored(changes({ run_id: 'run_01HZX3' }))).toEqual({ run: 'run_01HZX3' });
    expect(stored(changes({ run: 'current' }))).toEqual({});
    expect(stored(changes({ run: null as never }))).toEqual({});
    expect(stored(changes({ run: 'a diff --git a/x' }))).toEqual({});
    const r = read(normaliseChanges, { files: ['a.txt'], diff: '--- a', summary: 'did things' });
    expect(r.spec).toEqual({});
    expect(r.notes.join(' ')).toMatch(
      /left out files, diff, summary: NVX Ancile reads the files from the run itself/,
    );
  });
});

describe('the text forms', () => {
  const ok = (r: SurfaceCheck) => {
    if (!r.ok) throw new Error(said(r));
    return r.call;
  };
  it('puts a plan in history as one line that never carries the step wording', () => {
    const line = surfaceLine(ok(plan(PLAN)), '24 Nov');
    expect(line).toBe('Plan: Move the date helpers into one module (4 steps, as shown on 24 Nov)');
    expect(line).not.toMatch(/imports|Find every use/);
    expect(line.split('\n')).toHaveLength(1);
  });

  it('writes the plan as numbered text with the ids, and changes as one sentence', () => {
    expect(surfaceText(ok(plan(PLAN)))).toBe(
      'Plan: Move the date helpers into one module\n1. Find every use [s1]\n2. Move them [s2]\n3. Update the imports [s3]\n4. Run the tests [s4]',
    );
    expect(surfaceText(ok(changes({})))).toMatch(/changes this run made/);
    expect(surfaceLine(ok(changes({ run: 'run_9' })), '')).toBe('Changes: run run_9');
  });

  it('folds a finished plan to one line', () => {
    const steps = ['done', 'done', 'skipped', 'failed'].map((state, i) => ({
      id: `s${i}`,
      state: state as 'done',
      note: null,
      by: 'model' as const,
      files: [],
      files_more: 0,
    }));
    expect(planSummary({ state: 'finished', steps })).toBe('2 of 4 steps done, 1 skipped, 1 failed');
    expect(planSummary({ state: 'stopped', steps })).toMatch(/stopped by you$/);
  });
});
