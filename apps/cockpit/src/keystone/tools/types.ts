/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone tools: the shared shapes
 *  Ref      |  K2a · K2a §3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What a tool is given and what it answers with.
 *  How      |  A tool reads the whole query and answers, or says
 *           |  nothing (null) so the next one may try. Every tool works
 *           |  offline: nothing here asks Core or the web.
 * ------------------------------------------------------------------
 */

import type { LocalHardware } from '@nvx/contracts';

export type ToolId =
  | 'calc'
  | 'units'
  | 'time'
  | 'cost'
  | 'fit'
  | 'colour'
  | 'regex'
  | 'json'
  | 'base64'
  | 'hash'
  | 'timer';

export interface ToolModel {
  id: string;
  name: string;
  /** Dollars per million tokens; absent or 0 for a plan or a local model. */
  price?: { in: number; out: number } | undefined;
}

export interface ToolCtx {
  now: Date;
  /** The person's own time zone (IANA). */
  zone: string;
  models: readonly ToolModel[];
  /** This computer's memory, as Compute reports it; null when not known. */
  hardware: LocalHardware | null;
}

export interface ToolAnswer {
  tool: ToolId;
  /** The answer, said plainly: "= 1,024", "$0.60 as input". */
  title: string;
  /** How it was worked out, or what to know. */
  detail?: string;
  /** What Enter copies. */
  copy?: string;
  /** What Enter does instead of copying (start a timer). */
  action?: { label: string; run: () => void };
  /** Colours to draw as swatches (user input, shown as content). */
  swatches?: { fg?: string; bg: string }[];
  /** A problem with the input, said as one. */
  problem?: boolean;
}

export type Tool = (query: string, ctx: ToolCtx) => ToolAnswer | null | Promise<ToolAnswer | null>;

/** "1,234.5" in the person's grouping, at most `digits` significant digits. */
export function formatNumber(n: number, digits = 10): string {
  if (!Number.isFinite(n)) return n > 0 ? 'infinity' : n < 0 ? 'minus infinity' : 'not a number';
  const abs = Math.abs(n);
  if (abs !== 0 && (abs >= 1e15 || abs < 1e-6))
    return n.toExponential(Math.min(digits, 8) - 1).replace('e+', 'e');
  const rounded = Number(n.toPrecision(digits));
  return rounded.toLocaleString('en-GB', { maximumFractionDigits: 10 });
}
