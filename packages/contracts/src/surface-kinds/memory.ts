/**
 * ------------------------------------------------------------------
 *  Title    |  Surface kind: memory ("remember this?")
 *  Ref      |  roadmap DI1, GU1, M2 · spec DI3 §4, §8 · DI3f
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Let a model offer one short line for memory, and leave
 *           |  the keeping to the person: memory is written only
 *           |  through the memory module, and what a model or a tool
 *           |  says can only be proposed there.
 *  How      |  The spec is the line (plain words), where it applies
 *           |  (this notebook, or every notebook) and why. The card
 *           |  makes the line editable before Keep. Keep asks the
 *           |  memory module, which commits it with Undo; a line that
 *           |  disagrees with one already kept comes back beside it
 *           |  and asks which stays (decided in Core, not here). A
 *           |  private notebook's memory stays in that notebook, whatever
 *           |  scope the spec names (Core decides that too).
 *  Note     |  Pure. The checker refuses what memory should never hold
 *           |  (a secret), what is not one statement (a question, a
 *           |  paragraph) and the usual unsafe text.
 *           |  TODO(phase-6): lowering to A2UI's basic catalogue (XP7).
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import type { SurfaceKindInfo } from '../surface-catalog';
import type { SurfaceProblem } from '../surface-check';
import type { KindRules } from './rules';

/** Limits that stop a runaway, not ordinary wording: a refusal always names the field and what to change. */
export const MEMORY_LIMITS = { line: 400, why: 300, words: 60, wordsMin: 2 } as const;

const text = (max: number) => z.string().max(max * 8);

/** Where a kept line applies. "everywhere" is the person's own file, read in every notebook. */
export const MEMORY_SCOPES = ['notebook', 'everywhere'] as const;
export type MemoryScope = (typeof MEMORY_SCOPES)[number];

export const MemorySpec = z
  .object({
    /** One short statement, in plain words. */
    line: text(MEMORY_LIMITS.line),
    /** Absent: this notebook, the narrower one. */
    scope: z.enum(MEMORY_SCOPES).optional(),
    /** What was said or done that suggests it. Shown under the line. */
    why: text(MEMORY_LIMITS.why).optional(),
  })
  .strict();
export type MemorySpec = z.infer<typeof MemorySpec>;

export type MemoryProblemCode = 'memory_secret' | 'memory_question' | 'memory_long' | 'memory_short';

const wordsOf = (s: string) => s.trim().split(/\s+/).filter(Boolean);

/** The rules of a memory proposal. Returns how many parts it holds (always 1). */
export function checkMemory(spec: MemorySpec, rules: KindRules, out: SurfaceProblem[]): number {
  rules.text(out, spec.line, 'line', MEMORY_LIMITS.line);
  rules.text(out, spec.why, 'why', MEMORY_LIMITS.why);
  const line = spec.line.trim();
  const n = wordsOf(line).length;
  if (rules.secret.test(line) || rules.secret.test(spec.why ?? ''))
    out.push({
      code: 'memory_secret',
      where: 'line',
      message:
        'line: memory is never a place for a password, key or token. Leave it out; the person can add one to Settings, API keys.',
    });
  if (/\?\s*$/.test(line))
    out.push({
      code: 'memory_question',
      where: 'line',
      message: 'line: memory holds a statement, not a question. Say what is true, or ask in words.',
    });
  if (n < MEMORY_LIMITS.wordsMin)
    out.push({
      code: 'memory_short',
      where: 'line',
      message: 'line: say it as a short sentence, such as "Uses pnpm, not npm".',
    });
  if (n > MEMORY_LIMITS.words)
    out.push({
      code: 'memory_long',
      where: 'line',
      message: `line: memory holds one short line (up to ${MEMORY_LIMITS.words} words). Shorten it to the one thing to remember.`,
    });
  return 1;
}

/* ---- The names models already use ---------------------------------------------------- */

type Obj = Record<string, unknown>;

function rename(o: Obj, to: string, from: readonly string[], notes: string[]): void {
  const have = from.find((f) => o[f] !== undefined);
  if (o[to] === undefined && have !== undefined) {
    o[to] = o[have];
    notes.push(`${have} read as ${to}`);
  }
  for (const f of from) delete o[f];
}

/** Words that mean "every notebook", and words that mean "this notebook". */
const EVERYWHERE =
  /^(?:everywhere|global|globally|user|personal|all|any|always|every notebook|all notebooks|me|you|general)$/i;
const THIS_NOTEBOOK =
  /^(?:notebook|this notebook|project|this project|workspace|local|here|thread|this thread|private|repo|repository|this repo)$/i;

/**
 * A memory call with the names models already use read as ours: text, fact, note, memory or statement for `line`; reason
 * or because for `why`; scope words (global, user, project, private) for `scope`. A leading "Remember that" is dropped
 * from the line. Only renames, tidies and drops keys that only describe. The scope defaults to this notebook, the
 * narrower one, and nothing is kept until the person presses Keep.
 */
export function normaliseMemory(s: Obj, notes: string[]): Obj {
  rename(
    s,
    'line',
    [
      'text',
      'fact',
      'note',
      'memory',
      'statement',
      'content',
      'remember',
      'entry',
      'preference',
      'value',
      'item',
    ],
    notes,
  );
  rename(s, 'why', ['reason', 'because', 'rationale', 'context', 'source', 'evidence', 'explanation'], notes);
  rename(s, 'scope', ['applies_to', 'appliesTo', 'level', 'where', 'target'], notes);
  if (typeof s.line === 'string') {
    const tidy = s.line
      .replace(/\s+/g, ' ')
      .replace(/^[-*•]\s+/, '')
      .replace(/^(?:please\s+)?remember(?:\s+that|\s+to|:)?\s+/i, '')
      .replace(/^["“'‘](.*)["”'’]$/, '$1')
      .trim();
    if (tidy !== s.line) notes.push('line tidied (a leading "Remember that" and quotes are left out)');
    s.line = tidy;
  }
  if (typeof s.why === 'string') s.why = s.why.replace(/\s+/g, ' ').trim();
  if (typeof s.scope === 'string') {
    const sc = s.scope.trim();
    if (EVERYWHERE.test(sc)) s.scope = 'everywhere';
    else if (THIS_NOTEBOOK.test(sc)) s.scope = 'notebook';
    // Anything else is left for the checker, which names the two scopes it takes.
  } else if (s.scope === undefined) {
    s.scope = 'notebook';
    notes.push('scope was missing: this notebook');
  }
  for (const k of [
    'category',
    'type',
    'tags',
    'importance',
    'confidence',
    'priority',
    'title',
    'kind',
    'expires',
    'id',
  ])
    delete s[k];
  return s;
}

export const memoryLine = (s: MemorySpec): string =>
  `Memory to keep: ${s.line.replace(/\s+/g, ' ').trim().slice(0, 140)}`;

export const memoryText = (s: MemorySpec): string =>
  [
    `Remember this? ${s.line.replace(/\s+/g, ' ').trim()}`,
    `Applies to: ${s.scope === 'everywhere' ? 'every notebook' : 'this notebook'}`,
    s.why ? `Why: ${s.why.replace(/\s+/g, ' ').trim()}` : '',
    'Nothing is kept until the person presses Keep.',
  ]
    .filter(Boolean)
    .join('\n');

/** The root component and data model of a memory proposal on the inside wire. */
export function memoryWire(s: MemorySpec): {
  root: { component: string; [prop: string]: unknown };
  data: Record<string, unknown>;
} {
  return {
    root: {
      component: 'Memory',
      line: { '@path': '/line' },
      scope: s.scope ?? 'notebook',
      ...(s.why && { why: s.why }),
      action: { event: { name: 'keep', context: { line: { '@path': '/line' } } } },
    },
    data: { line: s.line },
  };
}

export const MEMORY_INFO: SurfaceKindInfo = {
  available: true,
  use: 'memory {line, scope? notebook|everywhere, why?}: whenever they ask you to remember, save or keep something (use this, not memory_propose), or you learn a lasting preference; only their press keeps it',
  after:
    'This is an offer: nothing is kept until the person presses Keep. Say in one sentence that it waits for their press.',
  guide: [
    'memory: offer one thing to remember. Nothing is kept until the person presses Keep.',
    `Fields: line (one short statement in plain words, up to ${MEMORY_LIMITS.words} words; no Markdown), scope ("notebook" for this notebook, "everywhere" for every notebook), why (up to ${MEMORY_LIMITS.why}: what they said or did that suggests it).`,
    'They can edit the line first. Keep goes through NVX Ancile memory, which commits it and can undo it. A line that disagrees with one already kept is shown beside it.',
    `Refused: a password, key or token, a question, a line over ${MEMORY_LIMITS.words} words.`,
  ].join('\n'),
  example: {
    kind: 'memory',
    spec: {
      line: 'Uses pnpm, not npm',
      scope: 'everywhere',
      why: 'You said so while setting up the repo.',
    },
  },
};
