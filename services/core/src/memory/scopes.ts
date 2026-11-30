/**
 * ------------------------------------------------------------------
 *  Title    |  Memory scopes: thread and task, and the scope sanity check
 *  Ref      |  DESIGN.md §6 (memory) · plan row M5
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Two narrow scopes beside user and notebook: what holds for
 *           |  this thread only, and for this task only. A check on the
 *           |  learner's own scope choice: a "you" rule that names
 *           |  notebook things, or the reverse, is less sure of itself.
 *  How      |  Pure. Paths are THREADS/<id>.md and TASKS/<id>.md, so they
 *           |  are ordinary memory files (git, Undo, the index). The check
 *           |  returns a factor for the candidate's confidence; it never
 *           |  raises it and never blocks: a lower score only means the
 *           |  usual threshold proposes the entry instead of saving it.
 *  Note     |  Narrowing later is the existing moveEntry. A finished task
 *           |  retires its file; a merged thread folds its file into the
 *           |  target's; a branch shares its thread's file.
 * ------------------------------------------------------------------
 */

import type { CaptureCandidate } from './capture';
import { words } from './index';

export type NarrowScope = 'thread' | 'task';

const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;

/** THREADS/<id>.md or TASKS/<id>.md; null for an id that is not a plain id (no path tricks). */
export function scopePath(scope: NarrowScope, id: string): string | null {
  if (!SAFE_ID.test(id)) return null;
  return scope === 'thread' ? `THREADS/${id}.md` : `TASKS/${id}.md`;
}

/** The scope and id a path stands for, or null when it is neither. */
export function parseScopePath(path: string): { scope: NarrowScope; id: string } | null {
  const m = /^(THREADS|TASKS)\/([A-Za-z0-9_-]{1,80})\.md$/.exec(path);
  return m ? { scope: m[1] === 'THREADS' ? 'thread' : 'task', id: m[2] as string } : null;
}

/** Things that only make sense inside one project: files, paths, "this repo", code words. */
const PROJECT_THINGS =
  /(?:\b(?:this|the|our|my)\s+(?:repo|repository|project|notebook|codebase|code\s?base|app|service|module|package|branch|pipeline|schema|database|table)\b|\b(?:src|app|apps|services|packages|lib|docs|test|tests)\/[\w./-]+|\b[\w-]+\.(?:ts|tsx|js|py|rs|go|md|json|ya?ml|sql|css)\b|`[^`]+`)/i;

/** Things that are about the person, not a project. */
const PERSON_THINGS =
  /\b(?:i\s+(?:always|never|prefer|like|want|use|am|work|live)|my\s+(?:name|timezone|time zone|style|preference|language)|call\s+me|address\s+me|(?:australian|british|american)\s+english|spell(?:ing)?)\b/i;

/**
 * Wording that says a note applies to this thread only: "for this thread only", "just here", "for this chat",
 * "in this conversation only". A thread-scope rule written this way belongs in THREADS/<id>.md.
 * TODO(phase-3): proposals kept on a branch with a dry-run merge preview (an idea from omnigraph), decided where the
 * scope is chosen (memory_propose in flows/tools.ts, and capture in service.ts).
 */
const THREAD_ONLY = new RegExp(
  [
    String.raw`(?:only|just)\s+(?:for|in|within)\s+(?:this|the)\s+(?:thread|chat|conversation)`,
    String.raw`(?:for|in)\s+(?:this|the)\s+(?:thread|chat|conversation)\s+(?:only|alone)`,
    String.raw`(?:for|in)\s+this\s+(?:thread|chat|conversation)`,
    String.raw`this\s+(?:thread|chat|conversation)\s+only`,
    String.raw`just\s+here`,
    String.raw`only\s+here`,
  ]
    .map((p) => String.raw`\b(?:${p})\b`)
    .join('|'),
  'i',
);

export const wantsThreadOnly = (text: string): boolean => THREAD_ONLY.test(text);

export interface ScopeCheck {
  /** Multiply the confidence by this: 1 = nothing wrong, lower = less sure the scope is right. */
  factor: number;
  /** A few words for the rationale; empty when nothing was off. */
  note: string;
}

/**
 * The learner chose a scope. Does the statement fit it?
 * - A "you" rule (user scope) that names notebook things is probably about one project.
 * - A notebook rule that reads as a personal preference is probably about you everywhere.
 * Statements too short to judge (under three words) are left alone.
 */
export function checkScope(statement: string, scope: 'user' | 'notebook' | NarrowScope): ScopeCheck {
  if (words(statement).size < 3) return { factor: 1, note: '' };
  if ((scope === 'user' || scope === 'notebook') && wantsThreadOnly(statement))
    return {
      factor: 0.5,
      note: `Saved for ${scope === 'user' ? 'you everywhere' : 'this notebook'}, but it says it is for one thread only.`,
    };
  const project = PROJECT_THINGS.test(statement);
  const person = PERSON_THINGS.test(statement);
  if (scope === 'user' && project && !person)
    return { factor: 0.7, note: 'Saved for you everywhere, but it names things from one notebook.' };
  if (scope === 'user' && project && person)
    return { factor: 0.85, note: 'Saved for you everywhere, but it also names things from one notebook.' };
  if (scope === 'notebook' && person && !project)
    return { factor: 0.75, note: 'Saved for this notebook, but it reads as a rule about you.' };
  if ((scope === 'thread' || scope === 'task') && person && !project)
    return { factor: 0.85, note: `Saved for this ${scope} only, but it reads as a rule about you.` };
  return { factor: 1, note: '' };
}

/** Apply the check to a confidence, rounded so the value stays tidy. Never raises it. */
export function adjustConfidence(confidence: number, check: ScopeCheck): number {
  return Math.round(Math.min(confidence, confidence * check.factor) * 100) / 100;
}

/** The scope a memory path stands for, among the four a learner chooses between; null for any other file. */
function scopeOfPath(path: string): 'user' | 'notebook' | NarrowScope | null {
  if (path === 'USER.md') return 'user';
  return path.startsWith('PROJECTS/') ? 'notebook' : (parseScopePath(path)?.scope ?? null);
}

/** A candidate whose scope does not fit its words gets a lower confidence and a note saying why. */
export function withScopeCheck(c: CaptureCandidate): CaptureCandidate {
  const at = scopeOfPath(c.targetPath);
  const check = at ? checkScope(c.text, at) : null;
  if (!check || check.factor >= 1) return c;
  return {
    ...c,
    confidence: adjustConfidence(c.confidence, check),
    note: [c.note, check.note].filter(Boolean).join(' '),
  };
}
