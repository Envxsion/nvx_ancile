/**
 * ------------------------------------------------------------------
 *  Title    |  An engine answer's premium requests and decisions
 *  Ref      |  docs/engines.md (Engines, part 4) · EH1d · WY1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Say on the receipt what a plan engine's answer cost in
 *           |  its maker's own unit (Copilot's premium requests, from
 *           |  each call's multiplier) and how NVX Ancile decided what
 *           |  the engine asked to do (by rule, by a model, by you).
 *  How      |  Pure: reads provenance.engine as Core wrote it
 *           |  (premium_requests, multiplier, decisions) and returns
 *           |  plain lines; none when the answer has none.
 *  Note     |  Never money: a plan's request is not a price.
 * ------------------------------------------------------------------
 */

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

const fmt = (n: number) =>
  Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');

/** The receipt's lines for an engine answer's own figures; empty when there are none. */
export function engineAskLines(provenance: unknown): string[] {
  const e = isObj(provenance) && isObj(provenance.engine) ? provenance.engine : null;
  if (!e) return [];
  const out: string[] = [];
  const premium = num(e.premium_requests);
  if (premium !== null) {
    const mult = num(e.multiplier);
    out.push(
      `${fmt(premium)} premium request${premium === 1 ? '' : 's'} of the plan${mult !== null ? ` (×${fmt(mult)} a call)` : ''}`,
    );
  }
  const d = isObj(e.decisions) ? e.decisions : null;
  const asks = d ? num(d.asks) : null;
  if (d && asks) {
    const model = num(d.model) ?? 0;
    const person = num(d.person) ?? 0;
    const byRule = Math.max(0, asks - model - person);
    out.push(
      `NVX Ancile decided ${asks} of its asks: ${byRule} by rule, ${model} by a model, ${person} by you`,
    );
  }
  return out;
}
