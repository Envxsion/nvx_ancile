/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: one settings model (SK1)
 *  Ref      |  SK1 · ST1 §3
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Every knob in exactly one place, no near-empty
 *           |  sections, old section names still found, and a model
 *           |  choice for each background job that reads and writes
 *           |  back unchanged.
 *  How      |  Reads the registry as the Settings screen does.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { formatJobChoice, JOBS, jobAccepts, jobById, jobOfTaskClass, parseJobChoice } from '../src/jobs';
import { entryById, REGISTRY, resolveAddress } from '../src/settings-registry';
import { searchSettings } from '../src/settings-search';

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, '')
    .trim();

describe('one home for every value', () => {
  it('gives no two rows the same preference or the same device value', () => {
    for (const key of ['pref', 'local'] as const) {
      const seen = new Map<string, string>();
      for (const e of REGISTRY) {
        const v = e[key];
        if (!v) continue;
        expect(seen.get(v), `${e.id} and ${seen.get(v)} both control ${v}`).toBeUndefined();
        seen.set(v, e.id);
      }
    }
  });

  it('keeps a row held in Core or on a panel out of Preferences, and every panel in one row', () => {
    for (const e of REGISTRY.filter((x) => x.held || x.control.kind === 'panel')) {
      expect(e.pref, `${e.id} is in Core or a panel and also a preference`).toBeNull();
      expect(e.local, `${e.id} is in Core or a panel and also a device value`).toBeNull();
    }
    const panels = REGISTRY.flatMap((e) => (e.control.kind === 'panel' ? [e.control.id] : []));
    expect(new Set(panels).size).toBe(panels.length);
  });

  it('gives no two rows the same name, except where one is a lamp and one a notification', () => {
    // Same words, two different things: a lamp on the bottom bar, and whether that kind may interrupt you.
    const allowed = new Set(['approvals waiting', 'health']);
    const seen = new Map<string, string>();
    for (const e of REGISTRY) {
      const k = norm(e.label);
      if (seen.has(k) && allowed.has(k)) {
        expect([seen.get(k), e.id].sort().join(' ')).toMatch(/look\.lamp\.\w+ notifications\.kind\.\w+/);
        continue;
      }
      expect(seen.get(k), `${e.id} and ${seen.get(k)} are both called "${e.label}"`).toBeUndefined();
      seen.set(k, e.id);
    }
  });

  it('leaves no plain row alone in a section it is not essential in', () => {
    const rows = REGISTRY.filter((e) => !e.host);
    const bySection = new Map<string, typeof rows>();
    for (const e of rows) {
      const k = `${e.group}/${e.section}`;
      bySection.set(k, [...(bySection.get(k) ?? []), e]);
    }
    for (const [k, list] of bySection) {
      if (list.length !== 1) continue;
      const only = list[0];
      if (!only) continue;
      // A whole screen, a place on a notebook or thread, an essential, or a control the Cockpit draws is a
      // section worth having alone. A plain switch or choice is not: it belongs with its neighbours.
      const plain = ['toggle', 'choice', 'range'].includes(only.control.kind);
      expect(plain && only.level !== 'essential', `${k} holds only ${only.id}`).toBe(false);
    }
  });
});

describe('sections that were folded', () => {
  const folded = REGISTRY.filter((e) => e.was);

  it('folds six sections and keeps each old name for search and addresses', () => {
    expect(folded.map((e) => e.was).sort()).toEqual(
      ['Coding lab', 'Context packs', 'Copying', 'On screen', 'Sound', 'Speech'].sort(),
    );
  });

  it('answers the old section address with the section the row is in now', () => {
    for (const e of folded) {
      const old = (e.was as string).toLowerCase().replace(/[^a-z0-9]+/g, '-');
      const at = resolveAddress(e.group, old);
      // A section name that is also a row's own address lands on that row; any other lands on the section.
      expect(at?.section ?? at?.entry?.section, `${e.group}#${old}`).toBe(e.section);
    }
  });

  it('finds the row by the old section name', () => {
    for (const e of folded) {
      const { hits, closest } = searchSettings(e.was as string, { limit: 12 });
      expect(
        [...hits, ...closest].some((h) => h.entry.id === e.id),
        `"${e.was}" finds ${e.id}`,
      ).toBe(true);
    }
  });

  it('keeps the guide article each row had', () => {
    for (const e of folded) expect(e.guide, e.id).toMatch(/^[a-z-]+#[a-z0-9-]+$/);
  });
});

describe('a model for every background job', () => {
  it('has one held row for each job, defaulting to Automatic', () => {
    const rows = REGISTRY.filter((e) => e.id.startsWith('models.job.'));
    expect(rows.map((e) => e.id.slice('models.job.'.length)).sort()).toEqual(JOBS.map((j) => j.id).sort());
    for (const e of rows) {
      expect(e.held, e.id).toBe(true);
      expect(e.default, e.id).toBe('auto');
      expect(e.section, e.id).toBe('Background jobs');
      expect(e.level, e.id).not.toBe('essential');
    }
  });

  it('names the switch of a job that has one, and the row points at it', () => {
    for (const j of JOBS.filter((x) => x.automation)) {
      const e = entryById(`models.job.${j.id}`);
      expect(e?.related.length, j.id).toBeGreaterThan(0);
    }
  });

  it('reads back exactly what it wrote', () => {
    for (const v of [
      'auto',
      'tier:tiny',
      'tier:fast',
      'tier:balanced',
      'tier:best',
      'model:anthropic/haiku',
      'route:cf_clef_flash',
    ]) {
      expect(formatJobChoice(parseJobChoice(v)), v).toBe(v);
    }
  });

  it('reads anything damaged as Automatic, so a job never stops for a bad value', () => {
    for (const v of [undefined, null, 4, '', 'tier:huge', 'tier:', 'model:', 'what', 'route:']) {
      expect(parseJobChoice(v), String(v)).toEqual({ kind: 'auto' });
    }
  });

  it('accepts a tier or a model for the model jobs and a route for the others', () => {
    expect(jobAccepts(jobById('factcheck') as never, { kind: 'tier', tier: 'fast' })).toBe(true);
    expect(jobAccepts(jobById('factcheck') as never, { kind: 'route', id: 'google' })).toBe(false);
    expect(jobAccepts(jobById('triage') as never, { kind: 'route', id: 'local_jev' })).toBe(true);
    expect(jobAccepts(jobById('triage') as never, { kind: 'tier', tier: 'fast' })).toBe(false);
    expect(jobAccepts(jobById('web') as never, { kind: 'model', id: 'x' })).toBe(false);
  });

  it('finds the job a task class belongs to', () => {
    expect(jobOfTaskClass('factcheck.verify')).toBe('factcheck');
    expect(jobOfTaskClass('utility.title')).toBe('titles');
    expect(jobOfTaskClass('utility.memory')).toBe('memory');
    expect(jobOfTaskClass('memory.detector')).toBe('memory');
    expect(jobOfTaskClass('utility')).toBeNull();
    expect(jobOfTaskClass('chat.default')).toBeNull();
  });
});
