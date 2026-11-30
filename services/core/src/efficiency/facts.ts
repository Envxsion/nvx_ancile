/**
 * ------------------------------------------------------------------
 *  Title    |  Project facts as lessons: the rules
 *  Ref      |  RF1b · memory/service.ts
 *           |  (consider) · efficiency/fact-ledger.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What threads keep finding out about a project (the
 *           |  command that runs its tests, a tool it needs) is worth
 *           |  remembering, but only once it has held up. This file
 *           |  decides when a fact is ready to be proposed as a
 *           |  memory lesson, when it stops being trusted, and when a
 *           |  lesson may reach a model.
 *  How      |  Each fact keeps, per thread that touched its subject,
 *           |  the latest verdict (it held, or it was contradicted)
 *           |  and the files that thread edited. Ready: three
 *           |  threads where it held (for a fact about code, three
 *           |  threads that edited different files, none shared), and
 *           |  the weighted score still standing: one contradiction
 *           |  outweighs five confirmations. A command fact retires
 *           |  after two contradictions in a row. A lesson reaches a
 *           |  model only while it held in at least 40% of at least 4
 *           |  threads that touched its subject. Each lesson carries
 *           |  a check Ancile can run (a description only: running it
 *           |  goes through permissions/decide like any tool call) and
 *           |  two cited threads.
 *  Note     |  Pure. Writing a lesson is the memory module's job.
 * ------------------------------------------------------------------
 */

import { FACT_RULES, type FactKind } from '@nvx/contracts';

export type FactRules = typeof FACT_RULES;

export interface Seen {
  verdict: 'held' | 'contradicted';
  /** Files the thread edited (paths only), for facts about code. */
  files: string[];
}

export interface FactCheck {
  kind: 'command' | 'none';
  /** The command to run again, exactly as it ran. */
  command?: string;
}

export interface FactDoc {
  key: string;
  kind: FactKind;
  /** What the fact is about: the command, the tool, the file. */
  subject: string;
  /** The lesson, as one plain sentence. */
  claim: string;
  check: FactCheck;
  threads: Record<string, Seen>;
  /** Confirmations and contradictions as events, for the weighted score. */
  confirms: number;
  contradictions: number;
  /** Contradictions in a row, reset by a confirmation. */
  streak: number;
  /** It came from a page, mail or a source: only ever proposed, in every tier. */
  outside: boolean;
  status: 'watching' | 'proposed' | 'retired';
  proposal_id: string | null;
}

export const MAX_THREADS = 24;

export interface Observation {
  thread: string;
  verdict: 'held' | 'contradicted';
  files?: string[];
  outside?: boolean;
}

export function newFact(f: Pick<FactDoc, 'key' | 'kind' | 'subject' | 'claim' | 'check'>): FactDoc {
  return {
    ...f,
    threads: {},
    confirms: 0,
    contradictions: 0,
    streak: 0,
    outside: false,
    status: 'watching',
    proposal_id: null,
  };
}

/** Fold one sighting into a fact. A retired fact stays retired. */
export function observe(doc: FactDoc, o: Observation, rules: FactRules = FACT_RULES): FactDoc {
  if (doc.status === 'retired') return doc;
  const d: FactDoc = { ...doc, threads: { ...doc.threads }, outside: doc.outside || !!o.outside };
  const known = d.threads[o.thread];
  if (!known && Object.keys(d.threads).length >= MAX_THREADS) return d;
  const files = [...new Set([...(known?.files ?? []), ...(o.files ?? [])])].slice(0, 32);
  d.threads[o.thread] = { verdict: o.verdict, files };
  if (o.verdict === 'held') {
    d.confirms++;
    d.streak = 0;
  } else {
    d.contradictions++;
    d.streak++;
    // A command fact that failed twice in a row is no longer true here.
    if (d.kind === 'command' && d.streak >= rules.retireAfter) d.status = 'retired';
  }
  return d;
}

/** Confirmations minus five for each contradiction: below the bar, the fact no longer stands. */
export const score = (d: FactDoc, rules: FactRules = FACT_RULES): number =>
  d.confirms - rules.contradictionWeight * d.contradictions;

const heldThreads = (d: FactDoc) => Object.entries(d.threads).filter(([, s]) => s.verdict === 'held');

/** Whether `n` of these threads edited files none of the others edited. */
export function differentFiles(threads: { files: string[] }[], n: number): boolean {
  const used = new Set<string>();
  let picked = 0;
  for (const t of [...threads].sort((a, b) => a.files.length - b.files.length)) {
    if (!t.files.length || t.files.some((f) => used.has(f))) continue;
    for (const f of t.files) used.add(f);
    if (++picked >= n) return true;
  }
  return false;
}

/** Ready to be proposed as a lesson: held in enough threads and still standing. */
export function ready(d: FactDoc, rules: FactRules = FACT_RULES): boolean {
  if (d.status !== 'watching') return false;
  const held = heldThreads(d);
  if (held.length < rules.confirmThreads) return false;
  if (score(d, rules) < rules.confirmThreads) return false;
  if (d.kind === 'code')
    return differentFiles(
      held.map(([, s]) => s),
      rules.confirmThreads,
    );
  return true;
}

/** The two threads a lesson cites. */
export const cited = (d: FactDoc): string[] =>
  heldThreads(d)
    .map(([t]) => t)
    .slice(0, 2);

/** The share of threads that touched the subject where the fact held. */
export function applies(d: FactDoc): { threads: number; held: number; share: number } {
  const all = Object.values(d.threads);
  const held = all.filter((s) => s.verdict === 'held').length;
  return { threads: all.length, held, share: all.length ? held / all.length : 0 };
}

/**
 * Whether a lesson may reach a model: it was proposed, still stands, and held in at least 40% of at least 4
 * threads that touched its subject.
 */
export function reachesModel(d: FactDoc, rules: FactRules = FACT_RULES): boolean {
  if (d.status !== 'proposed' || score(d, rules) < rules.confirmThreads) return false;
  const a = applies(d);
  return a.threads >= rules.applyThreads && a.share >= rules.applyShare;
}

/* ---- what a command fact may say ----------------------------------------------- */

const SECRETISH =
  /(key|token|secret|passw|bearer|authorization|cookie|credential)|:\/\/[^\s/]*@|\b[A-Za-z0-9_-]{32,}\b/i;
const COMMANDS =
  /^(pnpm|npm|npx|yarn|bun|uv|uvx|pytest|python|python3|cargo|make|go|node|tsc|vitest|ruff|docker|dotnet|gradle|mvn)\b/;

/** A command worth remembering: a known tool, short, and nothing that looks like a secret. Null when not. */
export function usableCommand(raw: string): string | null {
  const c = raw.replace(/\s+/g, ' ').trim();
  if (c.length < 3 || c.length > 120) return null;
  if (/[|;&><$`\n]/.test(c) || SECRETISH.test(c)) return null;
  return COMMANDS.test(c) ? c : null;
}

export const commandFactKey = (cmd: string) => `command:${cmd.toLowerCase()}`;

export function commandFact(cmd: string): FactDoc {
  const kindOfRun = /\b(test|vitest|pytest|jest)\b/.test(cmd)
    ? 'Tests run with'
    : /\b(build|tsc|compile)\b/.test(cmd)
      ? 'The project builds with'
      : /\b(lint|ruff|check|typecheck)\b/.test(cmd)
        ? 'Checks run with'
        : 'This project uses';
  return newFact({
    key: commandFactKey(cmd),
    kind: 'command',
    subject: cmd,
    claim: `${kindOfRun} \`${cmd}\`.`,
    check: { kind: 'command', command: cmd },
  });
}

/** A form of a lesson's text to compare entries by, ignoring dates, bullets and case. */
export const claimKey = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '');
