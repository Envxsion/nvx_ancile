/**
 * H4 contract test: tours are data, and everything a tour names resolves against the registries. Every
 * anchor is a setting row or a drawn `data-tour`; every condition is one the engine can answer; every
 * "Do it for me" action is in the CX1 registry, is only read or write, and has a doer; every tour it carries
 * on in exists; every event it waits for is sent from somewhere. And the first run teaches three things.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { actionById } from '@nvx/contracts';
import { entryById } from '@nvx/contracts/settings-registry';
import { describe, expect, it } from 'vitest';
import { OFFERS } from '../src/help/offers';
import { DOERS } from '../src/help/tourDoers';
import { holds, NO_FACTS, passOver, type TourFacts } from '../src/help/tourFacts';
import { TOURS } from '../src/help/tours';
import { CONDITIONS, type TourStep } from '../src/help/tourTypes';
import { UI_LEAVES } from '../src/settings/uiLeaves';

const SRC = resolve(__dirname, '../src');
const files: string[] = [];
(function walk(dir: string) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.tsx?$/.test(f) && !/\.(stories|test)\./.test(f) && !p.includes(`${join('help', 'tours')}`))
      files.push(p);
  }
})(SRC);
const source = files.map((f) => readFileSync(f, 'utf8')).join('\n');

const steps: { tour: string; i: number; s: TourStep }[] = Object.values(TOURS).flatMap((t) =>
  t.steps.map((s, i) => ({ tour: t.id, i, s })),
);
const label = (x: { tour: string; i: number }) => `${x.tour} step ${x.i + 1}`;

describe('tour data', () => {
  it('has one file per tour, and each file holds the tour it is named for', () => {
    const names = readdirSync(join(SRC, 'help', 'tours'))
      .filter((f) => f.endsWith('.ts'))
      .map((f) => f.replace(/\.ts$/, ''))
      .sort();
    expect(names).toEqual(Object.keys(TOURS).sort());
    for (const [id, t] of Object.entries(TOURS)) expect(t.id).toBe(id);
  });

  it('resolves every anchor: a setting row, or a data-tour that a component draws', () => {
    for (const x of steps) {
      for (const a of [x.s.target, ...(x.s.also ?? [])]) {
        if (!a) continue;
        if (a.startsWith('setting:')) expect(entryById(a.slice(8)), `${label(x)}: ${a}`).toBeDefined();
        else
          expect(
            source.includes(`data-tour="${a}"`) || source.includes(`'${a}'`) || source.includes(`"${a}"`),
            `${label(x)}: nothing draws data-tour "${a}"`,
          ).toBe(true);
      }
    }
  });

  it('names only conditions the engine can answer, and every one is reachable', () => {
    const named = new Set<string>();
    for (const x of steps) {
      for (const c of [...(x.s.when ?? []), x.s.until, x.s.done]) {
        if (!c) continue;
        named.add(c);
        expect(CONDITIONS as readonly string[], `${label(x)}: ${c}`).toContain(c);
      }
    }
    // Reachable: each condition is true for some person and some state, and false for another.
    const people: TourFacts[] = [
      NO_FACTS,
      { ...NO_FACTS, ready: true, models: 1, notebooks: 2, threads: 1 },
      {
        ...NO_FACTS,
        ready: true,
        experience: 'experienced',
        pro: true,
        desktop: true,
        privateOpen: true,
        paletteOpen: true,
        paletteScope: 'models',
      },
    ];
    for (const c of named) {
      const answers = new Set(people.map((p) => holds(c as (typeof CONDITIONS)[number], p)));
      expect(answers.size, `condition ${c} can never change`).toBe(2);
    }
  });

  it('does not wait on a condition that is true before the step can show with nothing to wait for', () => {
    // A step that waits for a state (`until`) and is passed over by its own `done` would never be seen.
    for (const x of steps) if (x.s.until && x.s.done) expect(x.s.until, label(x)).not.toBe(x.s.done);
  });

  it('only runs registry actions for the person, only read or write, each with a doer', () => {
    for (const x of steps) {
      const d = x.s.doIt;
      if (!d) continue;
      const a = actionById(d.action);
      expect(a, `${label(x)}: ${d.action} is not in the action registry`).toBeDefined();
      expect(['read', 'write'], `${label(x)}: ${d.action} is ${a?.risk}`).toContain(a?.risk);
      expect(a?.safety, `${label(x)}: a tour never answers a safety action`).toBeFalsy();
      expect(DOERS[d.action], `${label(x)}: no doer for ${d.action}`).toBeDefined();
    }
    // And the doers table holds nothing the registry does not know.
    for (const id of Object.keys(DOERS)) expect(actionById(id), id).toBeDefined();
  });

  it('carries on only in tours that exist', () => {
    for (const x of steps) {
      const g = x.s.gone;
      if (g && typeof g === 'object') expect(TOURS[g.tour], `${label(x)}: ${g.tour}`).toBeDefined();
    }
  });

  it('waits only for events the app sends', () => {
    for (const x of steps)
      if (x.s.waitFor)
        expect(source, `${label(x)}: nothing sends ${x.s.waitFor}`).toContain(`tourEvent('${x.s.waitFor}')`);
  });

  it('gives every clip a caption, so it is never the only way to learn the step', () => {
    for (const x of steps) if (x.s.clip) expect(x.s.clip.caption.length, label(x)).toBeGreaterThan(5);
  });

  it('has a Hints and tips switch for every kind of offer, and every offer names a tour or article that exists', () => {
    for (const o of Object.values(OFFERS)) {
      const row = entryById(`notifications.offer.${o.kind}`);
      expect(row?.section, o.kind).toBe('Hints and tips');
      expect(row?.local && UI_LEAVES[row.local], `${o.kind} has no leaf`).toBeDefined();
      if (o.tour) expect(TOURS[o.tour], o.kind).toBeDefined();
      expect(o.tour || o.article, o.kind).toBeTruthy();
      expect(`${o.title}${o.body}${o.action}`, o.kind).not.toMatch(/\u2014/);
    }
  });

  it('has no em dash in what it says', () => {
    for (const x of steps) {
      expect(`${x.s.title}${x.s.body}${x.s.clip?.caption ?? ''}`, label(x)).not.toMatch(/\u2014/);
    }
  });
});

describe('the first run', () => {
  const shown = (f: Partial<TourFacts>) =>
    (TOURS['first-run']?.steps ?? []).filter((s) => !passOver(s, { ...NO_FACTS, ready: true, ...f }));

  it('teaches three things only: asking, choosing a model, and that nothing leaves without a yes', () => {
    for (const experience of ['beginner', 'experienced'] as const) {
      const s = shown({ experience, models: 1 });
      expect(s.map((x) => x.title)).toEqual([
        'Ask anything',
        'Choose who answers',
        'Nothing leaves without your yes',
      ]);
    }
  });

  it('starts with adding a model when there is none, and then teaches the same three', () => {
    const s = shown({ models: 0 });
    expect(s[0]?.title).toBe('Add a model first');
    expect(s).toHaveLength(4);
  });
});
