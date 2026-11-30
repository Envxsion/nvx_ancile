/**
 * ------------------------------------------------------------------
 *  Title    |  Strings and numbers for stories
 *  Ref      |  LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit (dev server and gallery build only, never shipped)
 * ------------------------------------------------------------------
 *  Purpose  |  Two sets of words for every story. NORMAL reads like
 *           |  real content. HARD is what breaks layouts: long titles,
 *           |  words with nowhere to break, German-style compounds,
 *           |  long URLs and paths, long numbers, the widest and the
 *           |  narrowest glyphs, stacked combining marks.
 *  How      |  A story reads ctx.str and ctx.num and never types its
 *           |  own strings for anything that can grow. No right-to-
 *           |  left text: the Cockpit is not set up for it yet.
 * ------------------------------------------------------------------
 */

import type { DataSet } from './dims';
import type { Numbers, Strings } from './types';

export const NORMAL_STRINGS: Strings = {
  title: 'Kingsford buffer: board summary',
  person: 'Priya Raman',
  model: 'Claude Sonnet',
  slug: 'kingsford-buffer',
  sentence: 'The peak is at 06:00, about 1.4 MW, which the buffer covers.',
  paragraph:
    'Two quotes for a 2 MWh buffer, compared on capacity at low temperature, container count and separation distance. The cheaper quote needs a larger fire separation, which the site plan does not allow.',
  unbroken: 'src_01J9ZK3Q',
  german: 'Haftpflichtversicherung',
  url: 'https://example.org/reports/2026/q4',
  path: 'C:\\Users\\priya\\Documents\\reports\\q4.xlsx',
  command: 'git status --short',
  wide: 'WWWW',
  narrow: 'iiii',
  marks: 'Zoë',
  label: 'Start node',
};

export const HARD_STRINGS: Strings = {
  title:
    'Quartalsbericht der Donaudampfschifffahrtsgesellschaft zur Haftpflichtversicherungsprämienberechnung für das gesamte Geschäftsjahr zweitausendsechsundzwanzig',
  person: 'Maximiliane Theresia von und zu Hohenzollern-Sigmaringen-Wolfegg',
  model: 'Kraftfahrzeughaftpflichtversicherungsprämienberechnungsstelle',
  slug: 'anthropic-claude-sonnet-5-5-extended-thinking-preview-2026-10-22-eu-west',
  sentence:
    'Die Rindfleischetikettierungsüberwachungsaufgabenübertragungsgesetz-Novelle betrifft 1,234,567,890.12 Datensätze aus 98,765 Quellen und wurde am 22.10.2026 um 14:07:33 Uhr rückwirkend angewendet.',
  paragraph: `${'Die Arbeiterunfallversicherungsgesellschaft prüft jede Kraftfahrzeughaftpflichtversicherung einzeln, bevor die Prämie festgesetzt wird. '.repeat(6)}Ende.`,
  unbroken: 'a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7r8s9t0u1v2w3x4y5z6a1b2c3d4e5f6g7h8',
  german: 'Rindfleischetikettierungsüberwachungsaufgabenübertragungsgesetz',
  url: 'https://example.org/Berichte/2026/Quartal-4/Donaudampfschifffahrtsgesellschaft/Haftpflichtversicherung?filter=alle&sortierung=datum&seite=12&ansicht=ausfuehrlich#abschnitt-7',
  path: 'C:\\Users\\Mitarbeiterin\\Documents\\Geschäftsberichte\\Zweitausendsechsundzwanzig\\Quartal4\\Haftpflichtversicherungsprämienberechnung-Endfassung.xlsx',
  command:
    'git log --since="2026-01-01" --author="Maximiliane" --pretty=format:"%h %ad %s" --date=short --stat -- apps/cockpit/src/thread/Composer.tsx apps/cockpit/src/styles/composer.css',
  wide: 'WWWWWWWWWWWWWWWWWWWWWWWWWWWWWW',
  narrow: 'iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii',
  marks: 'Ṣ̶ȩ̷r̸v̷ǐ̴c̷e̸ é̷̸ñ̴ṳ̶',
  label: 'Zeitraumübergreifende Auswertung starten',
};

export const NORMAL_NUMBERS: Numbers = {
  count: 3,
  big: '1,204',
  money: '$0.42',
  percent: '62%',
  ms: 1840,
  bytes: 48_213,
};

export const HARD_NUMBERS: Numbers = {
  count: 99_999,
  big: '1,234,567,890.12',
  money: '€ 98,765.4321',
  percent: '100.000%',
  ms: 86_399_999,
  bytes: 9_876_543_210,
};

export const stringsFor = (d: DataSet): Strings => (d === 'hard' ? HARD_STRINGS : NORMAL_STRINGS);
export const numbersFor = (d: DataSet): Numbers => (d === 'hard' ? HARD_NUMBERS : NORMAL_NUMBERS);
