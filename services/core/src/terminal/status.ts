/**
 * ------------------------------------------------------------------
 *  Title    |  What a program says about itself (OSC 7501)
 *  Ref      |  docs/terminal.md (Agents in your terminal) · EH1b
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  An agent you run yourself in a terminal tab (Claude Code,
 *           |  Codex, anything that speaks the open Program Status
 *           |  Protocol) can say it is working, done, blocked on you or
 *           |  in error. Read that from the stream, keep it off the
 *           |  screen, and turn it into the tab's state.
 *  How      |  StatusScanner reads bytes as they come, finds
 *           |  `ESC ] 7501 ; key=value:key=value… (BEL | ESC \)`,
 *           |  removes each whole sequence from what the screen gets,
 *           |  and keeps only the unfinished start of one between
 *           |  chunks (at most AGENT_REPORT_MAX_BYTES). Fields, as
 *           |  herdr-core's own encoder writes them: state (idle,
 *           |  working, done, blocked, error, clear), id (empty for
 *           |  the program itself; a child record otherwise), kind
 *           |  (permission, question, auth), progress (0 to 100), app,
 *           |  and title and msg in base64. A sequence it cannot read
 *           |  is malformed: counted, and passed to the screen as it
 *           |  came (a terminal draws nothing for an OSC).
 *           |  ReportLimiter lets a tab change its state a few times a
 *           |  second after a short burst; a report over the limit is
 *           |  held as the newest and applied when there is room, so
 *           |  a flood never hides the last word and never floods
 *           |  the window.
 *  Note     |  Protocol: herdr-core (github.com/herdrdev/herdr-core,
 *           |  Apache-2.0), README "Status comes from the program",
 *           |  schema/README.md "Status", crates/herdr-core/src/
 *           |  status.rs (`Status::encode`), read 7 Nov 2026 at
 *           |  9ce385d9. No code was copied; this reader is our own.
 *           |  A report is untrusted. It changes what a tab shows and
 *           |  one attention claim. It never reaches the permission
 *           |  gate, an approval, a grant or an ask, and nothing here
 *           |  can reach them: this file holds no handle on any.
 * ------------------------------------------------------------------
 */

import {
  AGENT_REPORT_MAX_BYTES,
  AGENT_REPORTS_BURST,
  AGENT_REPORTS_PER_SECOND,
  AGENT_STATES,
  type TerminalAgent,
  type TerminalAgentState,
} from '@nvx/contracts';

/** One report, read and cleaned. */
export interface AgentReport {
  state: TerminalAgentState | 'clear';
  /** Empty: the program itself. Anything else is a child record, which a tab does not show. */
  id: string;
  kind: TerminalAgent['kind'];
  progress: number | null;
  app: string | null;
  message: string | null;
}

const ESC = '\u001b';
const OPEN = `${ESC}]7501;`;
const KINDS = new Set(['permission', 'question', 'auth']);
const STATES = new Set<string>([...AGENT_STATES, 'clear']);

/** Control characters and the bidi and invisible marks a program could use to dress up its words. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this removes
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

function clean(text: string, max: number): string | null {
  const t = text.replace(UNSAFE, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function fromBase64(v: string): string {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(v)) return '';
  try {
    return Buffer.from(v, 'base64').toString('utf8');
  } catch {
    return '';
  }
}

/** Read one sequence's body. Null when it is not a report this reader understands. */
export function parseReport(body: string): AgentReport | null {
  const fields = new Map<string, string>();
  for (const part of body.split(':')) {
    const eq = part.indexOf('=');
    if (eq <= 0) {
      if (part.trim()) return null;
      continue;
    }
    const key = part.slice(0, eq);
    if (!fields.has(key)) fields.set(key, part.slice(eq + 1));
  }
  const state = fields.get('state');
  if (!state || !STATES.has(state)) return null;
  const kind = fields.get('kind');
  const progress = fields.get('progress');
  const p = progress && /^\d{1,3}$/.test(progress) ? Number(progress) : null;
  const msg = fields.get('msg') ?? '';
  const title = fields.get('title') ?? '';
  const app = fields.get('app') ?? '';
  return {
    state: state as AgentReport['state'],
    id: (fields.get('id') ?? '').slice(0, 120),
    kind: kind && KINDS.has(kind) && state === 'blocked' ? (kind as AgentReport['kind']) : null,
    progress: p !== null && p <= 100 && (state === 'working' || state === 'blocked') ? p : null,
    app: clean(app.replace(/[^A-Za-z0-9 ._-]/g, ''), 40),
    message: clean(fromBase64(msg), 120) ?? clean(fromBase64(title), 120),
  };
}

export interface ScanResult {
  /** The bytes for the screen and the ring: everything but the whole reports. */
  out: Buffer;
  reports: AgentReport[];
  /** Sequences that started like a report and could not be read. */
  malformed: number;
}

/** One per tab. Feed it the stream in order; it keeps the start of an unfinished report between chunks. */
export class StatusScanner {
  private pending = '';

  feed(bytes: Buffer): ScanResult {
    const text = this.pending + bytes.toString('latin1');
    this.pending = '';
    const reports: AgentReport[] = [];
    let malformed = 0;
    // Fast path: nothing that could be the start of a report.
    if (!text.includes(ESC)) return { out: Buffer.from(text, 'latin1'), reports, malformed };
    const out: string[] = [];
    let from = 0;
    let i = 0;
    for (;;) {
      const at = text.indexOf(ESC, i);
      if (at === -1) break;
      const rest = text.length - at;
      // The chunk ends inside what could still become a report: hold it for the next chunk.
      if (rest < OPEN.length) {
        if (OPEN.startsWith(text.slice(at))) {
          out.push(text.slice(from, at));
          this.pending = text.slice(at);
          return { out: Buffer.from(out.join(''), 'latin1'), reports, malformed };
        }
        i = at + 1;
        continue;
      }
      if (!text.startsWith(OPEN, at)) {
        i = at + 1;
        continue;
      }
      // A report: find its end (BEL, or ST which is ESC \). Any other ESC ends it unread.
      const bodyAt = at + OPEN.length;
      let end = -1;
      let after = -1;
      let aborted = false;
      for (let j = bodyAt; j < text.length && j - at <= AGENT_REPORT_MAX_BYTES; j++) {
        const ch = text.charCodeAt(j);
        if (ch === 0x07) {
          end = j;
          after = j + 1;
          break;
        }
        if (ch === 0x1b) {
          if (j + 1 >= text.length) break; // ESC at the very end: wait for what follows
          if (text[j + 1] === '\\') {
            end = j;
            after = j + 2;
          } else aborted = true;
          break;
        }
      }
      if (end === -1 && !aborted) {
        if (text.length - at <= AGENT_REPORT_MAX_BYTES) {
          // Unfinished, and still short enough to be a report: hold it.
          out.push(text.slice(from, at));
          this.pending = text.slice(at);
          return { out: Buffer.from(out.join(''), 'latin1'), reports, malformed };
        }
        // Too long to be a report: the screen gets it as it came.
        malformed++;
        i = at + 1;
        continue;
      }
      if (aborted) {
        malformed++;
        i = at + 1;
        continue;
      }
      const report = parseReport(text.slice(bodyAt, end));
      if (!report) {
        malformed++;
        i = after;
        continue;
      }
      out.push(text.slice(from, at));
      reports.push(report);
      from = after;
      i = after;
    }
    out.push(text.slice(from));
    return { out: Buffer.from(out.join(''), 'latin1'), reports, malformed };
  }

  /** The program ended: whatever was held goes to the screen as it was. */
  flush(): Buffer {
    const p = this.pending;
    this.pending = '';
    return Buffer.from(p, 'latin1');
  }
}

/**
 * A tab's reports, limited: a burst, then AGENT_REPORTS_PER_SECOND on average. One over the limit is kept as the
 * newest and applied as soon as there is room, so the last word always lands and a flood costs a timer, no more.
 */
export class ReportLimiter {
  private tokens: number;
  private last: number;
  private held: AgentReport | null = null;
  private timer: NodeJS.Timeout | null = null;
  /** Reports that were replaced by a newer one while over the limit. */
  dropped = 0;

  constructor(
    private readonly apply: (r: AgentReport) => void,
    private readonly now: () => number = Date.now,
    private readonly perSecond = AGENT_REPORTS_PER_SECOND,
    private readonly burst = AGENT_REPORTS_BURST,
  ) {
    this.tokens = burst;
    this.last = now();
  }

  private refill(): void {
    const t = this.now();
    this.tokens = Math.min(this.burst, this.tokens + ((t - this.last) / 1000) * this.perSecond);
    this.last = t;
  }

  offer(r: AgentReport): void {
    this.refill();
    if (this.held === null && this.tokens >= 1) {
      this.tokens -= 1;
      this.apply(r);
      return;
    }
    if (this.held) this.dropped++;
    this.held = r;
    this.schedule();
  }

  private schedule(): void {
    if (this.timer) return;
    const wait = Math.max(10, Math.ceil(((1 - this.tokens) / this.perSecond) * 1000));
    this.timer = setTimeout(() => {
      this.timer = null;
      this.refill();
      const r = this.held;
      if (!r) return;
      if (this.tokens < 1) return this.schedule();
      this.tokens -= 1;
      this.held = null;
      this.apply(r);
    }, wait);
    this.timer.unref?.();
  }

  /** The tab closed or the program ended: nothing more is applied. */
  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.held = null;
  }
}
