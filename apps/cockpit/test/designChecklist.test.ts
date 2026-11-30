/**
 * ------------------------------------------------------------------
 *  Title    |  The component checklist
 *  Ref      |  DX5 · packages/contracts/src/design-contract.ts · docs/testing.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A contract that declares a component also declares
 *           |  what makes it finished: each core state (rest, hover,
 *           |  press, focus, disabled, loading, error, empty) declared
 *           |  or exempted with a reason, both worlds, two widths,
 *           |  three text sizes, and every state its story draws. The
 *           |  gallery runs the same check (contracts.spec.ts); this
 *           |  runs it with no browser, and shows it can fail.
 * ------------------------------------------------------------------
 */

import { checklistGaps, stateIdOfKey } from '@nvx/contracts/design-contract';
import { describe, expect, it } from 'vitest';
import { CONTRACTS } from '../src/contracts';
import { defineContract } from '../src/contracts/define';
import { plantedContract } from '../src/contracts/planted';
import { drawnKeys } from '../testbed/gallery/contracts';
import type { Story } from '../testbed/gallery/types';

const modules = import.meta.glob<Story>('../src/**/*.stories.tsx', { eager: true, import: 'default' });
const stories = new Map(Object.values(modules).map((s) => [s.id, s]));

describe('every contract keeps the checklist', () => {
  for (const c of CONTRACTS)
    it(`${c.id}`, () => {
      const story = stories.get(c.gallery.story);
      expect(story, `${c.gallery.story} has no story`).toBeTruthy();
      const gaps = checklistGaps(c, story ? drawnKeys(story) : []);
      expect(gaps.map((g) => `${g.item}: ${g.why}`)).toEqual([]);
    });

  it('every exemption is for something the contract really lacks', () => {
    for (const c of CONTRACTS) {
      const declared = new Set([...c.states.shared, ...(c.states.own === 'None' ? [] : c.states.own)]);
      for (const e of c.checklist?.exempt ?? [])
        expect(
          declared.has(e.item as never),
          `${c.id} exempts "${e.item}" and declares it too: take one away`,
        ).toBe(false);
    }
  });
});

describe('the checklist can fail', () => {
  it('a contract that declares one state, one world and one width is missing most of it', () => {
    const items = checklistGaps(plantedContract, ['rest', 'hover']).map((g) => g.item);
    expect(items).toEqual(
      expect.arrayContaining([
        'hover',
        'press',
        'focus',
        'disabled',
        'loading',
        'error',
        'empty',
        'themes',
        'widths',
      ]),
    );
    expect(items).not.toContain('rest');
  });

  it('a state the story draws and the contract does not declare is found', () => {
    const gaps = checklistGaps(plantedContract, ['rest', 'ansiArt', 'noKey']);
    expect(gaps.map((g) => g.item)).toEqual(expect.arrayContaining(['drawn:noKey']));
    expect(gaps.map((g) => g.item)).not.toContain('drawn:ansiArt');
  });

  it('an exemption with a reason clears its item, and a bare one is refused at the door', () => {
    const base = {
      ...plantedContract,
      gallery: { ...plantedContract.gallery, worlds: ['day', 'night'] as ('day' | 'night')[] },
    };
    const exempted = defineContract({
      ...base,
      checklist: {
        exempt: [{ item: 'hover', reason: 'It is read-only text; nothing in it reacts to the pointer.' }],
      },
    });
    expect(checklistGaps(exempted, ['rest']).map((g) => g.item)).not.toContain('hover');
    expect(() =>
      defineContract({ ...base, checklist: { exempt: [{ item: 'hover', reason: 'n/a' }] } }),
    ).toThrow(/12 characters/);
  });

  it('a story key maps to the contract state it stands for', () => {
    expect(stateIdOfKey('offline')).toBe('core-away');
    expect(stateIdOfKey('private')).toBe('private-notebook');
    expect(stateIdOfKey('noKey')).toBe('no-key');
    expect(stateIdOfKey('loading')).toBe('loading');
  });
});
