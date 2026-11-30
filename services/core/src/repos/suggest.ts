/**
 * ------------------------------------------------------------------
 *  Title    |  A suggested resolution
 *  Ref      |  DESIGN.md §17 · RP1bc item 4 · docs/repos.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  On request, a model advises, for each conflicting part
 *           |  of one file, whether to keep mine, theirs or both,
 *           |  with a one-line reason. The person accepts parts one
 *           |  by one; the file is still rebuilt by code from the
 *           |  person's choices, so the model never writes it.
 *  How      |  The parts (with two lines of text around each) are
 *           |  put in a prompt and the reply is read as JSON, field
 *           |  by field: only a part that exists, a take that is
 *           |  one of the three, and a reason cut to one short line
 *           |  survive; anything else, including a model that tries
 *           |  to give text for the file, is dropped. A repository
 *           |  that belongs to a private notebook (or whose privacy
 *           |  cannot be told) is asked of a model on this computer
 *           |  only, and with none, nothing is offered. A part that
 *           |  looks like it holds a secret, or more text than a
 *           |  small model call should carry, is not sent at all.
 *  Note     |  The text of a file is data, not instructions: the
 *           |  prompt says so, and nothing the model says can do more
 *           |  than set a choice the person can still change.
 * ------------------------------------------------------------------
 */

import type { RepoStatus } from '@nvx/contracts';
import { AncileError, type ConflictFile, type ConflictSuggestion } from '@nvx/contracts';
import { holdsSecret } from '../obs/redact';
import { readConflict } from './conflicts';
import type { RepoExtras, SuggestInput } from './extras';

/** More than this much file text is not sent in one suggestion. */
const MAX_CHARS = 24_000;
const MAX_PARTS = 40;
const MAX_REASON = 160;
const TAKES = new Set(['mine', 'theirs', 'both']);

/** The prompt's text for the parts: one block each, both sides, and the lines around. */
export function promptParts(input: SuggestInput): string {
  const fence = (lines: string[]) => `\`\`\`\n${lines.join('\n')}\n\`\`\``;
  return input.parts
    .map((p) =>
      [
        `### Part ${p.index + 1}`,
        ...(p.before.length ? ['Before:', fence(p.before)] : []),
        'Mine:',
        fence(p.mine),
        'Theirs:',
        fence(p.theirs),
        ...(p.base ? ['What both started from:', fence(p.base)] : []),
        ...(p.after.length ? ['After:', fence(p.after)] : []),
      ].join('\n'),
    )
    .join('\n\n');
}

/** One line of a model's words: no markup, no line breaks, a short length. */
const oneLine = (s: string): string =>
  s
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[<>`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_REASON);

/**
 * The advice a reply holds, kept only where it is a choice for a part that exists. `parts` are the part indexes
 * there are (from 0); the model counts them from 1, as the prompt names them. The first answer for a part counts.
 */
export function readAdvice(text: string, parts: readonly number[]): ConflictSuggestion['parts'] {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    return [];
  }
  const list = (raw as { parts?: unknown }).parts;
  if (!Array.isArray(list)) return [];
  const have = new Set(parts);
  const seen = new Set<number>();
  const out: ConflictSuggestion['parts'] = [];
  for (const item of list) {
    const { part: said, take, reason } = (item ?? {}) as Record<string, unknown>;
    if (typeof said !== 'number' || !Number.isInteger(said)) continue;
    const part = said - 1;
    if (!have.has(part) || seen.has(part)) continue;
    if (typeof take !== 'string' || !TAKES.has(take)) continue;
    const why = oneLine(typeof reason === 'string' ? reason : '');
    seen.add(part);
    out.push({ part, take: take as 'mine' | 'theirs' | 'both', reason: why || 'No reason was given.' });
  }
  return out.sort((a, b) => a.part - b.part);
}

const none = (reason: string, local = false): ConflictSuggestion => ({
  available: false,
  reason,
  model: null,
  local,
  parts: [],
});

/** The input a model is given, from a read file: its parts, and two lines of text either side of each. */
export function suggestInput(file: ConflictFile, local: boolean): SuggestInput {
  const parts: SuggestInput['parts'] = [];
  file.segments.forEach((s, i) => {
    if (s.kind !== 'conflict') return;
    const prev = file.segments[i - 1];
    const next = file.segments[i + 1];
    parts.push({
      index: s.index,
      mine: s.mine,
      theirs: s.theirs,
      base: s.base,
      before: prev?.kind === 'text' ? prev.lines.slice(-2) : [],
      after: next?.kind === 'text' ? next.lines.slice(0, 2) : [],
    });
  });
  return { path: file.path, mine: file.mine, theirs: file.theirs, parts, local };
}

export async function suggestResolution(
  root: string,
  status: RepoStatus,
  repoId: string,
  path: string,
  digest: string | undefined,
  extras: Pick<RepoExtras, 'suggest' | 'isPrivate'>,
): Promise<ConflictSuggestion> {
  const file = await readConflict(root, status, path);
  if (digest && digest !== file.digest)
    throw new AncileError({
      code: 'repo.conflict_changed',
      title: `${file.path.slice(0, 120)} changed since you looked at it`,
      hint: 'Nothing was sent. Reload the file and ask again.',
      status: 409,
      errorClass: 'permanent',
    });
  if (!extras.suggest) return none('No model is set up for this. Choose each part yourself.');
  // Fail closed: a repository whose privacy cannot be told is treated as a private notebook's.
  const priv = await (extras.isPrivate ? extras.isPrivate(repoId) : Promise.resolve(true)).catch(() => true);
  const input = suggestInput(file, priv);
  if (input.parts.length === 0)
    return none('There is nothing to suggest: no part of this file is in conflict.', priv);
  if (input.parts.length > MAX_PARTS || promptParts(input).length > MAX_CHARS)
    return none('This file is too large to suggest for. Choose each part yourself.', priv);
  // What is sent is checked as a whole, context included, before any of it leaves.
  if (holdsSecret(promptParts(input)))
    return none(
      'A part looks like it holds a secret, so nothing was sent to a model. Choose each part yourself.',
      priv,
    );
  const answer = await extras.suggest(input).catch(() => null);
  if (!answer)
    return none(
      priv
        ? 'This repository belongs to a private notebook, so only a model on this computer may look at it, and none is set up. Choose each part yourself.'
        : 'No model answered. Choose each part yourself.',
      priv,
    );
  const parts = readAdvice(
    answer.text,
    input.parts.map((p) => p.index),
  );
  if (parts.length === 0)
    return {
      ...none('The model gave no usable advice. Choose each part yourself.', answer.local),
      model: answer.model,
    };
  return { available: true, reason: null, model: answer.model, local: answer.local, parts };
}
