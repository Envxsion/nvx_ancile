/**
 * ------------------------------------------------------------------
 *  Title    |  DI3f: the spec a model writes first, for schedule and memory
 *  Ref      |  roadmap DI1, GU1 · packages/contracts/src/surface-kinds
 *  ID       |  contracts/test
 * ------------------------------------------------------------------
 *  Purpose  |  A model that has not read the guide writes its own
 *           |  names (task, schedule, text, fact, a global scope). They
 *           |  are read as ours before the checker runs, so the first
 *           |  try is drawn; every real safety line stays (a secret, a
 *           |  time the parser cannot read, a run too often, a request
 *           |  that is only a time), and the longer wording people really
 *           |  write passes.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { checkSurface } from '../src/surface-check';
import { normaliseMemory } from '../src/surface-kinds/memory';
import { normaliseSchedule, readWhen } from '../src/surface-kinds/schedule';

const normalised = (kind: 'schedule' | 'memory', spec: Record<string, unknown>) => {
  const notes: string[] = [];
  const fixed = (kind === 'schedule' ? normaliseSchedule : normaliseMemory)(structuredClone(spec), notes);
  return { r: checkSurface({ kind, spec: fixed }), notes, fixed };
};

const REQUEST = 'Summarise what changed in my repos last week';

describe('schedule', () => {
  it.each([
    ['task and schedule', { task: REQUEST, schedule: 'every Monday at 9 am' }],
    [
      'prompt, name and a notebook flag',
      { prompt: REQUEST, when: 'every Monday at 9 am', name: 'Weekly summary', notebook: true },
    ],
    ['what, a day and a clock time', { what: REQUEST, when: 'every Monday', at: '9am' }],
    [
      'description and an object for the time',
      { description: REQUEST, when: { day: 'Monday', time: '09:00' } },
    ],
    [
      'fields NVX Ancile sets itself',
      {
        request: REQUEST,
        when: 'every Monday at 9 am',
        enabled: true,
        timezone: 'Australia/Melbourne',
        output: 'thread',
      },
    ],
  ])('%s is drawn, not refused', (_, spec) => {
    const { r, fixed } = normalised('schedule', spec);
    expect(r.ok, JSON.stringify(r.ok ? '' : r.problems)).toBe(true);
    expect(readWhen((fixed as { when: string }).when)).toMatchObject({ ok: true, cron: '0 9 * * 1' });
  });

  it('puts a cron string into words only when the parser reads the words back as the same schedule', () => {
    const { r, notes, fixed } = normalised('schedule', { prompt: 'Summarise the week', cron: '0 9 * * 1' });
    expect(r.ok).toBe(true);
    expect((fixed as { when: string }).when).toMatch(/Monday/);
    expect(notes.join(' ')).toContain('write the time in words next time');
    // The checker itself still refuses a raw cron string: the person only ever sees words and the next three runs.
    expect(checkSurface({ kind: 'schedule', spec: { request: REQUEST, when: '0 9 * * 1' } }).ok).toBe(false);
    // One it cannot say in words is not guessed at.
    expect(normalised('schedule', { request: 'Do the thing at the time', when: '7,23 4 3 * 1' }).r.ok).toBe(
      false,
    );
  });

  it('still refuses a time the parser cannot read, and a run more often than every five minutes', () => {
    expect(normalised('schedule', { task: 'Summarise the week', schedule: 'when I feel like it' }).r.ok).toBe(
      false,
    );
    expect(normalised('schedule', { task: 'Summarise the week', schedule: '*/2 * * * *' }).r.ok).toBe(false);
  });

  it('says what it read differently, and a request that is only a time is still refused', () => {
    const { notes } = normalised('schedule', {
      task: 'Summarise the week',
      schedule: 'every Monday at 9 am',
      enabled: true,
    });
    expect(notes.join(' ')).toContain('task read as request');
    expect(notes.join(' ')).toContain('schedule read as when');
    expect(normalised('schedule', { request: 'Mondays at 9', when: 'every Monday at 9 am' }).r.ok).toBe(
      false,
    );
  });

  it('passes the longer wording a person really writes, and a one-word request', () => {
    const request = `Look through everything that changed in my repositories last week and write a summary for each one: ${'what changed and why, '.repeat(8)}`;
    expect(
      checkSurface({ kind: 'schedule', spec: { request, when: 'daily at 8 am', title: 'x'.repeat(75) } }).ok,
    ).toBe(true);
    expect(checkSurface({ kind: 'schedule', spec: { request: 'Backup', when: 'daily at 2 am' } }).ok).toBe(
      true,
    );
  });

  it('does not take a notebook word as a place: it only decides where the run is grounded', () => {
    expect(
      (
        normalised('schedule', { task: REQUEST, when: 'daily at 8 am', notebook: false }).fixed as {
          where: string;
        }
      ).where,
    ).toBe('anywhere');
    expect(
      (
        normalised('schedule', { task: REQUEST, when: 'daily at 8 am', notebook: 'nb_123' }).fixed as {
          where: string;
        }
      ).where,
    ).toBe('notebook');
  });
});

describe('memory', () => {
  it.each([
    ['text and a user scope', { text: 'User prefers pnpm over npm', scope: 'user' }, 'everywhere'],
    [
      'memory with a Remember that',
      { memory: 'Remember that I use pnpm, not npm', category: 'preference', reason: 'You said so' },
      'notebook',
    ],
    [
      'fact and a project scope',
      { fact: 'The staging cluster is used for tests', scope: 'project' },
      'notebook',
    ],
    ['a private scope', { line: 'Uses pnpm, not npm', scope: 'private' }, 'notebook'],
    ['a global scope', { note: 'Answers in British English', scope: 'global' }, 'everywhere'],
  ])('%s is drawn, not refused', (_, spec, scope) => {
    const { r, fixed } = normalised('memory', spec);
    expect(r.ok, JSON.stringify(r.ok ? '' : r.problems)).toBe(true);
    expect((fixed as { scope: string }).scope).toBe(scope);
    expect((fixed as { line: string }).line).not.toMatch(/^remember/i);
  });

  it('without a scope is this notebook, the narrower one, and a secret is still refused', () => {
    expect((normalised('memory', { line: 'Uses pnpm, not npm' }).fixed as { scope: string }).scope).toBe(
      'notebook',
    );
    expect(checkSurface({ kind: 'memory', spec: { line: 'Uses pnpm, not npm' } }).ok).toBe(true);
    expect(normalised('memory', { text: 'The password for staging is hunter2', scope: 'global' }).r.ok).toBe(
      false,
    );
  });

  it('passes a longer line and why that a person really writes', () => {
    const line =
      'Prefers pnpm to npm and yarn in every repository, including the monorepo and the small tools, because the lock file is shared';
    const why = 'You said so while setting up the repository and again when the install failed. '.repeat(3);
    expect(checkSurface({ kind: 'memory', spec: { line, scope: 'everywhere', why } }).ok).toBe(true);
  });
});
