/**
 * ------------------------------------------------------------------
 *  Title    |  Saver: fold noisy tool output
 *  Ref      |  TX1 (spec TX1a) · TS3 · RL6
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Cut what a tool result costs the model without touching
 *           |  what it needs: the failing tests, the first error, a
 *           |  log's distinct lines, a table's shape. Done by fixed
 *           |  parsers, never a model.
 *  How      |  foldOutput() runs the noise strip, then the first
 *           |  parser that recognises the text, then the stack
 *           |  collapse. Balanced folds only text over 4 KB; Max folds
 *           |  anything long enough to save something. A fold that
 *           |  saves too little is dropped and the text is sent as it
 *           |  was. The full text is kept by the caller (RL6's store)
 *           |  and named by a handle line.
 *  Note     |  Pure: the same text gives the same bytes, so the cached
 *           |  start of a request holds across turns. Never applied
 *           |  to source tools, evidence, the fetch tool or Claude
 *           |  Code's own requests (policy in saver/index.ts).
 * ------------------------------------------------------------------
 */

import { approxTokens } from '../memory/inject';
import { foldBuild } from './build';
import { foldJson, foldLog, foldTable } from './data';
import { foldTrace, stripNoise } from './noise';
import { foldTests } from './tests';

export type SaverMode = 'off' | 'balanced' | 'max';
export const SAVER_MODES: readonly SaverMode[] = ['off', 'balanced', 'max'];
export const isSaverMode = (v: unknown): v is SaverMode => v === 'off' || v === 'balanced' || v === 'max';

/** Balanced folds only output over this many characters (4 KB). */
export const BALANCED_MIN_CHARS = 4_096;
/** Max folds anything long enough that a fold can pay for its handle line. */
export const MAX_MIN_CHARS = 500;
/** A fold is kept only if it takes out at least this share of the text. */
const MIN_SAVING = 0.15;

export type FoldKind = 'tests' | 'build' | 'json' | 'table' | 'log' | 'trace' | 'noise';

export interface Folded {
  text: string;
  kind: FoldKind;
}

const PARSERS: readonly [FoldKind, (t: string) => string | null][] = [
  ['tests', foldTests],
  ['build', foldBuild],
  ['json', foldJson],
  ['table', foldTable],
  ['log', foldLog],
];

/**
 * Fold one output. Null: nothing here is worth folding, send it as it was. Text no parser recognises is
 * returned unchanged (null) unless it carries noise (colour codes, progress bars, redraws, blobs).
 */
export function foldOutput(text: string, mode: SaverMode): Folded | null {
  if (mode === 'off') return null;
  const min = mode === 'max' ? MAX_MIN_CHARS : BALANCED_MIN_CHARS;
  if (text.length < min) return null;
  const clean = stripNoise(text);
  let body = clean;
  let kind: FoldKind = 'noise';
  for (const [k, parse] of PARSERS) {
    const r = parse(clean);
    if (r !== null) {
      body = r;
      kind = k;
      break;
    }
  }
  const traced = foldTrace(body);
  if (traced !== null) {
    body = traced;
    if (kind === 'noise') kind = 'trace';
  }
  if (body === text) return null;
  if (body.length > text.length * (1 - MIN_SAVING)) return null;
  return { text: body, kind };
}

/** Tokens as the saver counts them: the same estimate everywhere, so before and after are comparable. */
export const tokensOf = (text: string): number => approxTokens(text);
