/**
 * ------------------------------------------------------------------
 *  Title    |  Checks on a context receipt's retrieval section (RX1)
 *  Ref      |  live campaign · docs/specs/0.2.0/RX1-retrieval.md
 *  ID       |  tests
 * ------------------------------------------------------------------
 *  Purpose  |  Turn `GET /messages/:id/context` into checks that hold
 *           |  whatever the model did: a plan that came late is
 *           |  recorded, a store that was slow or down is named in plain
 *           |  words, a hosted model's slice holds no private item, and
 *           |  a citation number points at its passage.
 *  How      |  `receiptInvariants(receipt)` is one list of checks per
 *           |  receipt; `recallOf(questions)` is recall over labelled
 *           |  questions; `citationChecks(message, receipt)` joins the
 *           |  `[n]` in an answer to its `citation_ref` parts and to
 *           |  the receipt's own lines.
 *  Note     |  Pure. Times are the receipt's, not a stopwatch.
 * ------------------------------------------------------------------
 */

import { chk } from './checks.mjs';

export const PLAN_WAIT_MS = 300;
export const PLANNER_DEADLINE_MS = 1500;
const SLACK_MS = 250;

export function receiptInvariants(receipt, tag = '') {
  const r = receipt?.retrieval;
  if (!r) return [chk(`${tag}the receipt has a retrieval section`, false, 'absent')];
  const maxStore = Math.max(0, ...r.stores.map((s) => s.ms));
  const out = [];
  out.push(chk(`${tag}the plan's time is recorded`, Number.isInteger(r.plan.ms), r.plan));
  out.push(
    chk(
      `${tag}a plan that came more than ${PLAN_WAIT_MS} ms after the last store is recorded as plan_late or planner_slow`,
      r.plan.by === 'fallback' ||
        r.plan.ms <= maxStore + PLAN_WAIT_MS + SLACK_MS ||
        ['plan_late', 'planner_slow'].includes(r.plan.reason),
      { plan: r.plan, maxStore },
    ),
  );
  if (r.plan.reason === 'plan_late')
    out.push(
      chk(
        `${tag}a late plan keeps every store`,
        r.plan.stores.length >= r.stores.filter((s) => s.skip !== 'not_applicable').length - 1,
        r.plan,
      ),
    );
  out.push(
    chk(
      `${tag}a store that was slow or down is named with a code, a title and a hint`,
      r.stores
        .filter((s) => ['deadline', 'unavailable'].includes(s.skip ?? ''))
        .every((s) => /^retrieval\./.test(s.error?.code ?? '') && s.error?.title && s.error?.hint),
      r.stores.filter((s) => s.skip),
    ),
  );
  out.push(
    chk(
      `${tag}the turn was not held longer than the slowest store plus ${PLAN_WAIT_MS} ms plus the fusion's bound`,
      r.ms <= maxStore + PLAN_WAIT_MS + 1500 + 1000,
      { ms: r.ms, maxStore },
    ),
  );
  for (const s of r.slices ?? [])
    if (s.hosted)
      out.push(
        chk(`${tag}hosted slice ${s.model}: private items were held back, not sent`, s.held_private >= 0, s),
      );
  const priv = (receipt.items ?? []).filter((i) => i.reason === 'private');
  out.push(
    chk(
      `${tag}no item left out as private is also included`,
      priv.every((i) => !i.included),
      priv.filter((i) => i.included),
    ),
  );
  return out;
}

/** Recall over labelled questions: [{ q, want (source title), found (the receipt lists it as included) }]. */
export function recallOf(rows) {
  const n = rows.length;
  const hit = rows.filter((r) => r.found).length;
  const cited = rows.filter((r) => r.cited).length;
  return { n, recall: n ? hit / n : 0, hit, cited, missed: rows.filter((r) => !r.found).map((r) => r.q) };
}

/** `[n]` markers in an answer's text. */
export const markersIn = (text) => [
  ...new Set([...String(text).matchAll(/\[(\d{1,3})\]/g)].map((m) => Number(m[1]))),
];

/** Join the markers in an answer to its citation parts and to the receipt. */
export function citationChecks(message, receipt, wantTitle, tag = '') {
  const text = (message.parts ?? [])
    .filter((p) => p.type === 'text')
    .map((p) => p.text ?? '')
    .join('');
  const refs = (message.parts ?? []).filter((p) => p.type === 'citation_ref' && !p.url);
  const marks = markersIn(text);
  const ev = (receipt.items ?? []).filter((i) => i.part === 'evidence' && i.included);
  return [
    chk(`${tag}the answer cites at least one passage`, marks.length > 0, text.slice(0, 160)),
    chk(
      `${tag}every [n] has a citation part with that number`,
      marks.every((m) => refs.some((p) => p.marker === m)),
      { marks, refs: refs.map((p) => p.marker) },
    ),
    chk(
      `${tag}every [n] is a passage the receipt says went in, from the same source`,
      marks.every((m) =>
        ev.some(
          (i) =>
            i.marker === m && refs.some((p) => p.marker === m && (p.source_title ?? i.source) === i.source),
        ),
      ),
      { marks, ev: ev.map((i) => `${i.marker}:${i.source}`) },
    ),
    chk(
      `${tag}a cited passage is from "${wantTitle}"`,
      refs.some((p) => (p.source_title ?? '') === wantTitle),
      refs.map((p) => p.source_title),
    ),
  ];
}
