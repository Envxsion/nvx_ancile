/**
 * ------------------------------------------------------------------
 *  Title    |  A fixed Keystone corpus and the keys typed into it
 *  Ref      |  UI glitch pass (25 Nov) · keystone/match.ts, rank.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One deterministic set of about 3,900 results (commands,
 *           |  settings, threads, notebooks, models, guide articles,
 *           |  sources, notes) and a list of queries, so that the
 *           |  ranking can be pinned (keystoneRankPinned.test.ts) and
 *           |  the cost of a key can be measured
 *           |  (scripts/perf-keystone-typing.mjs) on the same input.
 *  How      |  Plain data from a seeded generator: the same corpus on
 *           |  every machine and every run. Nothing here reads the
 *           |  app, so adding a real setting never moves the pin.
 *  Note     |  Change a word list and the pinned ranking changes: that
 *           |  is a decision, made with PIN_WRITE=1 (see the test).
 * ------------------------------------------------------------------
 */

import type { KItem, Section } from '../../src/keystone/types';

/** The moment the corpus calls "now", so recency lifts are the same on every run. */
export const CORPUS_NOW = Date.parse('2026-11-25T02:00:00Z');

/** mulberry32: a small seeded generator. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const COMMANDS: [string, string?][] = [
  ['New thread'],
  ['New notebook', 'create project'],
  ['Switch model'],
  ['Your commands', 'own custom chain macro shortcut'],
  ['Ask several models at once', 'beam fan out fuse compare models'],
  ['Open settings'],
  ['Open the guide'],
  ['Switch theme'],
  ['Focus mode', 'zen distraction hide'],
  ['Show or hide the sidebar'],
  ['Show or hide the side panel'],
  ['Open the terminal'],
  ['New terminal tab'],
  ['Open Claude Code sessions'],
  ['Pin this thread'],
  ['Archive this thread'],
  ['Delete this thread'],
  ['Export this thread'],
  ['Rename this thread'],
  ['Move this thread to a notebook'],
  ['Go to the next thread'],
  ['Go to the previous thread'],
  ['Open usage and cost'],
  ['Open memory'],
  ['Open sources'],
  ['Open flows'],
  ['Open automations'],
  ['Open approvals'],
  ['Open activity'],
  ['Open runs'],
  ['Open recently deleted'],
  ['Compare two models'],
  ['Compare two threads'],
  ['Compare this answer with another model'],
  ['Branch from this message'],
  ['Merge a branch'],
  ['Start a fact check'],
  ['Add a source'],
  ['Add a note'],
  ['Show keyboard shortcuts'],
  ['Check for updates'],
  ['Sign out of Claude Code'],
  ['Copy the thread as markdown'],
  ['Copy the last answer'],
  ['Stop all runs'],
  ['Zoom in'],
  ['Zoom out'],
  ['Reset zoom'],
  ['Open the notification centre'],
  ['Open diagnostics'],
];

const SETTING_HEADS = [
  'Theme',
  'World',
  'Density',
  'Text size',
  'Reading width',
  'Font',
  'Zoom',
  'Motion',
  'Sound',
  'Notifications',
  'Keyboard shortcuts',
  'Tour',
  'Privacy',
  'Telemetry',
  'Storage',
  'Backups',
  'Models',
  'Default model',
  'Fallback chain',
  'Spend limit',
  'Plan limits',
  'Permissions',
  'Auto mode',
  'Memory',
  'Embeddings',
  'Sources',
  'Terminal',
  'Claude Code',
  'Engines',
  'Compute',
  'Nodes',
  'Updates',
  'Language',
  'Time zone',
];
const SETTING_TAILS = [
  '',
  ' on or off',
  ' for new threads',
  ' for this notebook',
  ' (advanced)',
  ' in the sidebar',
];

const NOTE_WORDS = [
  'notion',
  'obsidian',
  'roam',
  'logseq',
  'evernote',
  'markdown',
  'wiki',
  'vault',
  'graph',
  'backlinks',
  'plugins',
  'sync',
  'export',
  'import',
  'templates',
  'tags',
  'canvas',
  'database',
  'kanban',
  'calendar',
];
const TOPIC = [
  'compare',
  'review',
  'draft',
  'summary',
  'plan',
  'notes',
  'research',
  'budget',
  'roadmap',
  'migration',
  'incident',
  'postmortem',
  'interview',
  'proposal',
  'outline',
  'checklist',
  'benchmark',
  'design',
  'refactor',
  'backup',
  'invoice',
  'travel',
  'recipe',
  'workout',
  'meeting',
];
const SUBJECT = [
  'the importer',
  'Cockpit layout',
  'drift detection',
  'a long transcript',
  'the quarterly report',
  'pricing',
  'the onboarding flow',
  'Postgres indexes',
  'the keyboard map',
  'terminal colours',
  'local models',
  'Core and Knowledge',
  'the Controller',
  'text-to-speech',
  'a café in Zürich',
  'résumé tips',
  'naïve Bayes',
  'the 2026 tax return',
  'Kubernetes on a Raspberry Pi',
  'oauth refresh tokens',
];
const MODELS = [
  'Claude Opus',
  'Claude Sonnet',
  'Claude Haiku',
  'GPT-5',
  'GPT-5 mini',
  'Gemini Pro',
  'Gemini Flash',
  'Llama 4',
  'Mistral Large',
  'Qwen 3',
  'DeepSeek V4',
  'Grok',
  'Command R',
  'Phi 4',
  'Gemma 3',
];
const MODEL_TAILS = ['', ' 4.5', ' 5', ' 2.5', ' (free)', ' (local)', ' via OpenRouter', ' instruct'];
const GUIDE = [
  'Getting started',
  'Your first thread',
  'Notebooks and sources',
  'Search by meaning',
  'Spend less on decisions',
  'Private notebooks',
  'Models and keys',
  'Providers and paying',
  'Fact checking',
  'Approvals and permissions',
  'Auto mode',
  'The terminal',
  'Claude Code in NVX Ancile',
  'Branches and compare',
  'Memory and notes',
  'Flows: routing models as a graph',
  'Keyboard shortcuts',
  'Backups and export',
  'When something goes wrong',
  'What the receipt strip says',
];

const pick = <T>(rnd: () => number, list: readonly T[]): T => list[Math.floor(rnd() * list.length)] as T;

/** The corpus: the same ~3,900 results every time. */
export function corpus(): KItem[] {
  const rnd = seeded(20261125);
  const out: KItem[] = [];
  const add = (item: Omit<KItem, 'icon'> & { icon?: KItem['icon'] }) =>
    out.push({ icon: 'command', ...item } as KItem);

  for (const [i, [label, words]] of COMMANDS.entries())
    add({
      key: `command c${i}`,
      section: 'commands',
      title: label,
      ...(words ? { words } : {}),
      learn: `command:c${i}`,
      ...(i % 7 === 0 ? { binding: 'thread.new' } : {}),
    });

  for (const head of SETTING_HEADS)
    for (const [j, tail] of SETTING_TAILS.entries())
      add({
        key: `setting ${head}.${j}`,
        section: 'settings',
        title: `${head}${tail}`,
        words: `${head.toLowerCase()} setting`,
        icon: 'settings',
        learn: `setting:${head}.${j}`,
      });

  for (let i = 0; i < 2600; i++) {
    const nb = i % 11 === 0 ? `nb_${i % 5}` : null;
    const tags = i % 4 === 0 ? [pick(rnd, NOTE_WORDS)] : [];
    add({
      key: `thread t${i}`,
      section: 'threads',
      title: `${pick(rnd, TOPIC)} ${pick(rnd, NOTE_WORDS)} ${i % 3 === 0 ? 'vs' : 'for'} ${pick(rnd, SUBJECT)}`,
      words: `thread ${tags.map((t) => `#${t} ${t}`).join(' ')}`.trim(),
      icon: 'thread',
      notebookId: nb,
      at: new Date(CORPUS_NOW - Math.floor(rnd() * 90) * 86_400_000).toISOString(),
      learn: `thread:t${i}`,
    });
  }

  for (let i = 0; i < 40; i++)
    add({
      key: `notebook n${i}`,
      section: 'notebooks',
      title: `${pick(rnd, TOPIC)} ${pick(rnd, SUBJECT)}`,
      words: 'notebook',
      icon: 'notebook',
      learn: `notebook:n${i}`,
    });

  for (const [i, m] of MODELS.entries())
    for (const [j, tail] of MODEL_TAILS.entries())
      add({
        key: `model m${i}.${j}`,
        section: 'models',
        title: `${m}${tail}`,
        words: `model ${m.split(' ')[0]?.toLowerCase()}`,
        icon: 'model',
        learn: `model:m${i}.${j}`,
      });

  for (const [i, g] of GUIDE.entries())
    add({
      key: `help g${i}`,
      section: 'guide',
      title: g,
      words: `${g.toLowerCase()} guide help articles how to`,
      icon: 'book',
      snippet: `How ${g.toLowerCase()} works in NVX Ancile`,
    });

  const sections: Section[] = ['notes', 'sources', 'memory'];
  for (let i = 0; i < 900; i++) {
    const section = pick(rnd, sections);
    add({
      key: `${section} s${i}`,
      section,
      title: `${pick(rnd, NOTE_WORDS)} ${pick(rnd, TOPIC)} ${pick(rnd, NOTE_WORDS)} ${pick(rnd, SUBJECT)} ${i}`,
      words: `${section} ${pick(rnd, NOTE_WORDS)}`,
      icon: 'file',
      notebookId: i % 6 === 0 ? 'nb_1' : null,
      at: new Date(CORPUS_NOW - Math.floor(rnd() * 400) * 86_400_000).toISOString(),
    });
  }
  return out;
}

/** What a person types the whole bar's life: exact, start, initials, phrase, typos, nicknames, long and odd. */
export const QUERIES: readonly string[] = [
  'new thread',
  'new',
  'nt',
  'st',
  'soh',
  'sost',
  'settings',
  'setings',
  'setin',
  'termnal',
  'terminal',
  'cc',
  'claude code',
  'prefs',
  'dark mode',
  'convo',
  'nb',
  'notion',
  'obsidian',
  'notion vs obsidian',
  'obsidian vs notion',
  'compare',
  'compare notion',
  'compare notion vs obsidian',
  'compare notion vs obsdian',
  'compar notin vs obsidian',
  'the threads about drift',
  'drift',
  'importer',
  'impoter',
  'café',
  'cafe zurich',
  'resume',
  'naive bayes',
  'kubernetes raspberry',
  'k8s',
  'oauth refresh',
  '#notion',
  'tag notion',
  'spend limit',
  'spend',
  'plan limits',
  'models',
  'claude sonnet',
  'claude sonet',
  'gpt',
  'gpt 5',
  'open the guide',
  'help',
  'keyboard',
  'keybindings',
  'a',
  'e',
  'xt',
  'at',
  'zz',
  'qqqqqq',
  'the',
  'the of',
  '2026',
  'tax return 2026',
  'a very long query about the quarterly report and the onboarding flow and pricing for next year',
  'x'.repeat(40),
  '!!!',
  '  spaced   out  ',
];

/** Words that are also names on every object: they must be matched as words, never read as nicknames. */
export const OBJECT_WORDS: readonly string[] = [
  'constructor',
  'toString',
  'valueOf',
  'hasOwnProperty',
  '__proto__',
];

/** The keys of the sentence typed in the bug report: every prefix, one key at a time. */
export const TYPED = 'compare notion vs obsidian';
export const KEYS: readonly string[] = Array.from({ length: TYPED.length }, (_, i) => TYPED.slice(0, i + 1));
