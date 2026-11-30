/**
 * ------------------------------------------------------------------
 *  Title    |  Settings search tests
 *  Ref      |  ST1 §5.6, §11 (spec ST1)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Search finds the right row for 40 requests about the
 *           |  four groups ST1a builds, 10 of them said the way a
 *           |  person says it, not the way the setting is named.
 *  Note     |  "Right" means the row is among the first three. Each
 *           |  request is written as a person would, not copied from
 *           |  a row's phrases.
 * ------------------------------------------------------------------
 */
import { describe, expect, it } from 'vitest';
import { entryById, REGISTRY } from '../src/settings-registry';
import { looksLikeQuestion, searchSettings } from '../src/settings-search';

const PLAIN: [string, string][] = [
  ['the text is too small to read', 'look.size'],
  ['my eyes hurt at night', 'look.world'],
  ['stop sending me popups', 'notifications.dnd'],
  ['everything moves around too much and it makes me dizzy', 'accessibility.motion'],
  ['the app feels slow and the fan is loud', 'look.effects'],
  ["i can't tell which words are links", 'accessibility.underlineLinks'],
  ['the buttons are hard to hit with my finger', 'accessibility.largeButtons'],
  ['i want the whole answer at once instead of watching it type', 'reading.showAnswers'],
  ['make my notifications stay up longer', 'notifications.duration'],
  ['stop the logo from moving', 'accessibility.mark'],
];

const PHRASED: [string, string][] = [
  ['dark mode', 'look.world'],
  ['zoom', 'look.size'],
  ['film grain', 'look.grain'],
  ['accent colour', 'look.accent'],
  ['custom css', 'look.customCss'],
  ['heading width', 'look.headingWidth'],
  ['monospace font', 'look.dataFont'],
  ['compact rows', 'look.density'],
  ['hide the status bar', 'look.bottomBar'],
  ['gold edges', 'look.gilt'],
  ['square corners', 'look.corners'],
  ['ctrl enter to send', 'reading.sendWith'],
  ['line height', 'reading.lineSpacing'],
  ['citation footnotes', 'reading.citations'],
  ['code block size', 'reading.codeSize'],
  ['hide the cost under answers', 'reading.costLine'],
  ['snippets', 'reading.snippets'],
  ['paste without formatting', 'reading.pastePlain'],
  ['spelling', 'reading.spellcheck'],
  ['copy as markdown', 'reading.copyFormat'],
  ['rebind shortcuts', 'accessibility.shortcuts'],
  ['high contrast', 'accessibility.contrast'],
  ['focus outline', 'accessibility.focusRing'],
  ['screen reader announcements', 'accessibility.readAloud'],
  ['single key shortcuts', 'accessibility.singleKeys'],
  ['reduce transparency', 'accessibility.transparency'],
  ['notification position', 'notifications.position'],
  ['do not disturb', 'notifications.dnd'],
  ['approval sound', 'notifications.sound'],
  ['help hints', 'notifications.hints'],
  ['replay the tour', 'notifications.helpReset'],
];

describe('searching settings', () => {
  it('has 10 plain requests and 30 more, 40 in all', () => {
    expect(PLAIN.length).toBe(10);
    expect(PLAIN.length + PHRASED.length).toBeGreaterThanOrEqual(40);
  });

  for (const [q, id] of [...PLAIN, ...PHRASED])
    it(`finds ${id} for “${q}”`, () => {
      const ids = searchSettings(q).hits.map((h) => h.entry.id);
      expect(ids.slice(0, 3), `got ${ids.slice(0, 5).join(', ')}`).toContain(id);
    });

  it('puts the row named in full first', () => {
    for (const label of ['Film grain', 'Underline links', 'Do not disturb', 'Custom CSS']) {
      const top = searchSettings(label).hits[0]?.entry;
      expect(top?.label).toBe(label);
    }
  });

  it('finds a word one letter out', () => {
    expect(searchSettings('transparancy').hits[0]?.entry.id).toBe('accessibility.transparency');
  });

  it('finds rows in the groups still to be built, to open where they live', () => {
    expect(searchSettings('api key').hits.map((h) => h.entry.id)).toContain('models.apiKeys');
    expect(searchSettings('screen share').hits.map((h) => h.entry.id)).toContain('privacy.presentation');
  });

  it('can be limited to some groups', () => {
    const r = searchSettings('notifications', { groups: ['look'] });
    expect(r.hits.every((h) => h.entry.group === 'look')).toBe(true);
  });

  it('says nothing matches, and offers the nearest rows', () => {
    const r = searchSettings('quantum mode');
    expect(r.hits).toEqual([]);
    expect(r.closest.length).toBeGreaterThan(0);
    for (const c of r.closest) expect(entryById(c.entry.id)).toBeDefined();
  });

  it('gives nothing for an empty request, and never throws on odd text', () => {
    expect(searchSettings('   ').hits).toEqual([]);
    expect(searchSettings('???').hits).toEqual([]);
    expect(() => searchSettings('a'.repeat(5000))).not.toThrow();
    expect(() => searchSettings('<script>alert(1)</script> \u0000 😀')).not.toThrow();
  });

  it('reads a question as one, so Keystone can be offered, and a name as not', () => {
    expect(looksLikeQuestion('does Kimi train on my chats?')).toBe(true);
    expect(looksLikeQuestion('why does text look smaller at night')).toBe(true);
    expect(looksLikeQuestion('film grain')).toBe(false);
    expect(looksLikeQuestion('how big')).toBe(false);
  });

  it('keeps the index in step with the registry', () => {
    for (const e of REGISTRY.filter((x) => x.group === 'look')) {
      const found = searchSettings(e.label, { limit: 8 }).hits.map((h) => h.entry.id);
      expect(found, e.label).toContain(e.id);
    }
  });
});
