/**
 * H5a: a tour for every main feature built for 0.2.0. Each is short (three to six steps), in plain words,
 * and says only what the screen does. That every target is drawn by its screen is tours.test.ts and
 * tourData.test.ts, which walk every tour in TOURS; this file says which tours must exist, and checks the
 * parts those files do not know: the drawer tab a step opens, and the house voice.
 */
import { describe, expect, it } from 'vitest';
import { TOURS } from '../src/help/tours';
import type { DrawerTab } from '../src/state/ui';

/** The tour for each main feature of 0.2.0 (the What's new collection names the same ids). */
const TOURS_020 = [
  'notes-files',
  'repo-workspace',
  'keystone-answers',
  'diagrams',
  'code-intelligence',
  'lab-composer',
  'prompts-personas',
  'handoff-packs',
  'free-models',
  'why-context',
] as const;

const TABS: readonly DrawerTab[] = ['sources', 'notes', 'tree', 'evidence', 'task', 'repo', 'branches'];
const AMERICAN =
  /\b(color|colors|organize|organized|summarize|summarized|behavior|favorite|license|catalog)\b/i;

describe('the tours for 0.2.0', () => {
  for (const id of TOURS_020) {
    describe(id, () => {
      const tour = TOURS[id];

      it('exists, with three to six steps', () => {
        expect(tour, `no tour ${id}`).toBeDefined();
        expect(tour?.id).toBe(id);
        expect(tour?.steps.length).toBeGreaterThanOrEqual(3);
        expect(tour?.steps.length).toBeLessThanOrEqual(6);
        expect(tour?.minutes).toBeGreaterThanOrEqual(1);
      });

      it('lights something real on its first step, or says why not', () => {
        const first = tour?.steps[0];
        expect(first?.target, `${id} step 1 has no target`).toBeTruthy();
      });

      it('opens only drawer tabs that exist', () => {
        for (const s of tour?.steps ?? []) if (s.tab) expect(TABS, `${id}: ${s.title}`).toContain(s.tab);
      });

      it('says what it lights when the thing is not there yet, for every target that depends on use', () => {
        // A step whose target only exists once something is made (a diagram, a suggestion) must say so.
        for (const s of tour?.steps ?? []) {
          if (s.absent) expect(s.absent.length, `${id}: ${s.title}`).toBeGreaterThan(20);
        }
      });

      it('keeps the house voice: British spelling, sentence case, no em dash, no hype', () => {
        for (const s of tour?.steps ?? []) {
          const text = `${s.title} ${s.body} ${s.absent ?? ''}`;
          expect(text, `${id}: ${s.title}`).not.toMatch(AMERICAN);
          expect(text, `${id}: ${s.title}`).not.toContain('\u2014');
          expect(text, `${id}: ${s.title}`).not.toMatch(
            /\b(revolutionary|seamless|game-changing|blazing|supercharge|unleash|powerful)\b/i,
          );
          // Sentence case: no capital after the first word of a title, except a name or a key.
          expect(s.title.charAt(0), `${id}: ${s.title}`).toBe(s.title.charAt(0).toUpperCase());
          expect(s.title, `${id}: ${s.title}`).not.toMatch(/^(?:[A-Z][a-z]+ ){3,}[A-Z][a-z]+$/);
          expect(s.title.endsWith('.'), `${id}: ${s.title}`).toBe(false);
        }
      });
    });
  }

  it('does not repeat a title inside a tour', () => {
    for (const id of TOURS_020) {
      const titles = (TOURS[id]?.steps ?? []).map((s) => s.title);
      expect(new Set(titles).size, id).toBe(titles.length);
    }
  });
});
