/**
 * ------------------------------------------------------------------
 *  Title    |  An answer to a shown question, for the model
 *  Ref      |  DESIGN.md §13.24
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A form or choices the model only showed (no wait) is
 *           |  answered after its run has ended. The answer goes to the
 *           |  model as the next message, but the person does not see
 *           |  it as a message: the card above shows what was sent
 *           |  (it is not sent as another message visually).
 *  How      |  The text starts with a fixed mark naming the surface,
 *           |  so the thread can leave it out; then the answers in
 *           |  labels (never ids), the optional fields left empty, and
 *           |  one line on what to do next, so the model carries on
 *           |  instead of asking again.
 * ------------------------------------------------------------------
 */

import type { Surface, SurfaceAnswer } from '@nvx/contracts';

interface Opt {
  id: string;
  label: string;
}
interface Field {
  id: string;
  label: string;
  type: string;
  options?: Opt[];
  checks?: { required?: boolean };
}

/** The start of every answer sent this way; the thread hides a message that starts with it. */
export const SURFACE_ANSWER_MARK = '[Answered surface ';
const MARK = /^\[Answered surface (sf_[A-Za-z0-9_-]+)\]/;

/** The surface a message answers, when it is an answer sent from a card; null for anything the person typed. */
export const surfaceAnswered = (text: string): string | null => MARK.exec(text)?.[1] ?? null;

const labelOf = (opts: Opt[] | undefined, id: string): string => opts?.find((o) => o.id === id)?.label ?? id;
const empty = (v: unknown) =>
  v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

/** The answer to `s` as the model's next message, or null when there is nothing to say (an empty form). */
export function answerAsMessage(s: Pick<Surface, 'id' | 'kind' | 'spec'>, a: SurfaceAnswer): string | null {
  const spec = s.spec as { ask?: string; options?: Opt[]; fields?: Field[] };
  const head = `${SURFACE_ANSWER_MARK}${s.id}]`;
  const asked = spec.ask ? ` "${spec.ask}"` : '';
  const next =
    'Carry on from here: do what you said you would with this answer, and do not ask these questions again.';
  if (s.kind === 'choices') {
    const ids = Array.isArray(a.picked) ? a.picked : a.picked ? [a.picked] : [];
    const words = ids.map((id) => labelOf(spec.options, id));
    if (a.other) words.push(String(a.other));
    if (!words.length) return null;
    return `${head} The person picked from your choices${asked}: ${words.join(', ')}.\n${next}`;
  }
  if (s.kind === 'form') {
    const values = (a.values ?? {}) as Record<string, unknown>;
    const lines: string[] = [];
    const skipped: string[] = [];
    for (const f of spec.fields ?? []) {
      const v = values[f.id];
      if (empty(v)) {
        skipped.push(f.label);
        continue;
      }
      let words: string;
      if (Array.isArray(v)) words = v.map((x) => labelOf(f.options, String(x))).join(', ');
      else if (typeof v === 'boolean') words = v ? 'Yes' : 'No';
      else if (f.options) words = labelOf(f.options, String(v));
      else words = String(v);
      lines.push(`- ${f.label}: ${words}`);
    }
    if (!lines.length) return null;
    return [
      `${head} The person filled in your form${asked}:`,
      ...lines,
      ...(skipped.length
        ? [`Left empty (optional): ${skipped.join(', ')}. Say what you assume for these.`]
        : []),
      next,
    ].join('\n');
  }
  return null;
}
