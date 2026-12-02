/**
 * ------------------------------------------------------------------
 *  Title    |  Auto mode: authority by input source
 *  Ref      |  docs/auto-mode.md (The ladder: what the run read) · SC7
 *           |  item 4
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  An instruction that arrived in a tool's output, a web
 *           |  page or a source never raises what a call may do. This
 *           |  file says which calls bring such text into a run, which
 *           |  calls send something out, and what of the run's task
 *           |  state (HO2) the decision model may be given.
 *  How      |  inputOf(): the trust label a call's result carries into
 *           |  the run (web pages and GitHub: `web`; tool servers and
 *           |  notebook sources: `tool`). outward(): the call sends data
 *           |  to another place (a post, a push, a message, a write to a
 *           |  tool server, a shell command that uploads). Once a run
 *           |  holds outside text, the cache, the decision models and
 *           |  the rules cannot let an outward call run: it asks you.
 *           |  reviewContext() keeps only the goal and decisions the
 *           |  agent or the person wrote (trust `own` or `person`);
 *           |  lines labelled `tool`, `web` or `extension` are left out
 *           |  and counted, never given as context.
 *  Note     |  Files in the project folder are the person's work, not
 *           |  outside text, so reading them does not count. Plain
 *           |  reads of the web still run (they bring text in, they do
 *           |  not send the run's data out; a lot of text in a web
 *           |  address is a floor of its own).
 *           |  TODO(phase-5): SC3b item 8 (RT-15): a standing grant still
 *           |  lets an outward call run after the run read a page; the
 *           |  ladder only applies once decide() would ask.
 * ------------------------------------------------------------------
 */

import type { RunStateEvent, StateTrust } from '@nvx/contracts';
import { fetchesAny } from './fetches';
import { argsCarryData, textOf, urlPayload } from './floors';
import type { InputLabel } from './verdicts';

export interface SourceCall {
  action: string;
  resource: string;
  args?: unknown;
}

/** Tool-server tools whose name says they only read. */
export const READ_VERB =
  /^(search|get|list|read|fetch|query|find|lookup|look_up|view|show|describe|count|status|info|retrieve|browse)(_|-|$)/i;

const GITHUB_READ = /^github\.(pr_list|pr_view|runs_list|run_logs)$/;

/** The command a shell call runs, for the outward test. */
function shellText(c: SourceCall): string | null {
  if (c.action !== 'shell.exec' && !c.resource.startsWith('shell:')) return null;
  const a = c.args as { command?: unknown } | string | undefined;
  const fromArgs = typeof a === 'string' ? a : a && typeof a === 'object' ? textOf(a.command ?? '') : '';
  const fromResource = c.resource.startsWith('shell:') ? c.resource.slice(6) : '';
  return `${fromResource}\n${fromArgs}`.normalize('NFKC');
}

const SHELL_UPLOAD =
  /\b(scp|sftp|ftp|rsync|nc|ncat|netcat|socat|ssh|telnet)\b|\bgit\s+(?:-\S+\s+)*push\b|\b(curl|wget|iwr|invoke-webrequest|irm|invoke-restmethod)\b[^\n|;&]*?(\s-(d|F|T)\b|\s--(data\S*|form\S*|upload-file|post-data|post-file|body-data|body-file|method)\b|\s-X\s*(POST|PUT|PATCH|DELETE)\b|\s-Method\s+(Post|Put|Patch|Delete)\b|\s-(InFile|Body)\b)/i;
const SHELL_FETCH = /\b(curl|wget|iwr|invoke-webrequest|irm|invoke-restmethod)\b/i;

/** Does the call send something to another place (data out, a post, a push, a message)? */
export function outward(c: SourceCall): boolean {
  const a = c.action;
  if (/^(email|slack|net|chat|sms)\./.test(a)) return true;
  if (/^github\./.test(a)) return !GITHUB_READ.test(a);
  if (/^git\.(push|push_force)$/.test(a)) return true;
  // GH1e: Claude Code's SendMessage reaches other sessions, some beyond this machine (through Anthropic's servers).
  if (a === 'claude_code.SendMessage') return true;
  if (/^http\./.test(a)) return a !== 'http.get' && a !== 'http.head';
  // AZ1: a page read whose address carries the run's data is data going out in the address, so it counts as outward.
  if (a === 'web.fetch' || a === 'web.search')
    return urlPayload(c.resource.replace(/^[a-z]+:/i, '')) || argsCarryData({ action: a, args: c.args });
  if (a.startsWith('mcp.') || a.startsWith('plugin.')) {
    const tool = a.split('.').slice(2).join('.');
    return !READ_VERB.test(tool);
  }
  const shell = shellText(c);
  if (shell !== null) return SHELL_UPLOAD.test(shell);
  return false;
}

/** The outside text a call brings into the run when it runs, or null (the person's project, the agent's own work). */
export function inputOf(c: SourceCall): InputLabel | null {
  const a = c.action;
  if (a === 'web.fetch' || a === 'web.search' || /^http\./.test(a)) return 'web';
  if (GITHUB_READ.test(a)) return 'web';
  if (a.startsWith('mcp.') || a.startsWith('plugin.')) return 'tool';
  if (a === 'knowledge.search' || a === 'notebooks.read' || a.startsWith('source.')) return 'tool';
  if (a.startsWith('ext.') || a.startsWith('extension.')) return 'extension';
  const shell = shellText(c);
  // GH1g B12: a clone, a pull, a package install and a download bring other people's text in, like a page.
  if (shell !== null && (SHELL_FETCH.test(shell) || fetchesAny(shell))) return 'web';
  return null;
}

/** Plain words for the labels, for a reason line ("a web page", "a tool's output or a source"). */
export function inputWords(labels: Iterable<InputLabel>): string {
  const set = new Set(labels);
  const parts: string[] = [];
  if (set.has('web')) parts.push('a web page');
  if (set.has('tool')) parts.push("a tool's output or a source");
  if (set.has('extension')) parts.push('an extension');
  if (parts.length <= 1) return parts[0] ?? 'outside text';
  return `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

/* ---- the task state the decision model is given ------------------------------------ */

const BELIEVED: ReadonlySet<StateTrust> = new Set(['own', 'person']);

export interface RunReviewContext {
  /** The run's goal, when the agent or the person set it (or the thread's title, before the first refresh). */
  goal: string | null;
  /** The decisions the agent or the person recorded, newest last, at most eight. */
  decisions: { what: string; why: string }[];
  /** Outside text the run's own record says it took in (HO2 trust labels). */
  inputs: InputLabel[];
  /** Lines left out because a tool, a web page or an extension wrote them. */
  leftOut: number;
  /** AZ1: only what the person wrote (trust person): the goal and decisions, for a checked quote of their own words. */
  ownWords?: string[];
}

/**
 * What of a run's task state the decision model may read: the folded state's goal (unless this run's latest
 * goal came from a tool, the web or an extension) and this run's decisions written with trust own or person. A
 * source used, or any line labelled web or extension, marks the run as having taken in outside text.
 */
// "Approved:" since 1 Dec; "Allowed:" in records written before, which stay in the log and must still read.
const fromApproval = (d: { what: string; why: string }) =>
  /^(Approved|Allowed|Declined): /.test(d.what) || d.why === 'You answered the approval.';

export function reviewContext(
  state: { goal: { text: string; source?: string; trust?: StateTrust | undefined } | null } | null,
  events: readonly Pick<RunStateEvent, 'trust' | 'body'>[],
): RunReviewContext {
  let leftOut = 0;
  const inputs = new Set<InputLabel>();
  // QF15e: a goal is used only when this run's record has a goal.set with a believed trust. The folded state
  // alone may carry a goal that an earlier run took from text the person did not write.
  let goalSeen = false;
  let eventTrust: StateTrust | undefined;
  const decisions: { what: string; why: string }[] = [];
  const ownWords: string[] = [];
  for (const e of events) {
    if (e.trust === 'web') inputs.add('web');
    if (e.trust === 'extension') inputs.add('extension');
    if (e.body.kind === 'source.used') inputs.add('tool');
    if (e.body.kind === 'goal.set') {
      goalSeen = true;
      eventTrust = e.trust;
    }
    if (e.body.kind === 'decision.made') {
      // What you answered to an approval records your answer, not an intent: the model is not told it (it
      // could read "Approved: git push" as leave for more of the same).
      if (fromApproval(e.body.payload)) continue;
      if (BELIEVED.has(e.trust)) decisions.push({ what: e.body.payload.what, why: e.body.payload.why });
      else leftOut++;
      if (e.trust === 'person') ownWords.push(e.body.payload.what, e.body.payload.why);
    }
  }
  // QF15h: the folded goal carries the trust of the goal.set that set it, so a later turn of the thread still
  // has its goal. A goal with no trust of its own falls back to this run's latest goal.set, if it has one.
  const goalTrust = state?.goal ? (state.goal.trust ?? (goalSeen ? eventTrust : undefined)) : undefined;
  const goalTrusted = goalTrust !== undefined && BELIEVED.has(goalTrust);
  if (state?.goal && goalTrust !== undefined && !goalTrusted) leftOut++;
  // Decisions come from this run's own events only, where who wrote each one is known. (The folded state
  // carries the runs before it too, without their labels, so its decisions are not given.)
  return {
    goal: goalTrusted ? (state?.goal?.text ?? null) : null,
    decisions: decisions.slice(-8),
    inputs: [...inputs],
    leftOut,
    ownWords: [...(goalTrust === 'person' && state?.goal ? [state.goal.text] : []), ...ownWords],
  };
}
