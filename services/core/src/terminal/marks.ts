/**
 * ------------------------------------------------------------------
 *  Title    |  Shell integration marks (OSC 133)
 *  Ref      |  docs/terminal.md (Shell integration)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Find where a command starts and ends in a terminal's
 *           |  output, so Core knows a command is running (for "Stop
 *           |  ‹command›?") without reading what it printed.
 *  How      |  A scanner kept per terminal. It reads the stream as
 *           |  bytes, finds OSC 133 marks (A prompt, B input, C command
 *           |  start with the command in base64, D end with the exit
 *           |  code and the duration in milliseconds), and keeps only a
 *           |  short tail of an unfinished mark between chunks.
 *  Note     |  The command text is used for one question to the person
 *           |  and is never logged. Everything else in the output is
 *           |  ignored here.
 * ------------------------------------------------------------------
 */

export type Mark =
  | { kind: 'prompt' }
  | { kind: 'input' }
  | { kind: 'start'; command: string | null }
  | { kind: 'end'; code: number | null; ms: number | null };

const MAX_TAIL = 2048;
const OPEN = '\u001b]133;';

export class MarkScanner {
  private tail = '';

  /** Feed the next bytes; get the marks that finished in them. */
  feed(bytes: Buffer): Mark[] {
    const text = this.tail + bytes.toString('latin1');
    const out: Mark[] = [];
    let i = 0;
    for (;;) {
      const at = text.indexOf(OPEN, i);
      if (at === -1) {
        this.tail = '';
        return out;
      }
      const bel = text.indexOf('\u0007', at);
      const st = text.indexOf('\u001b\\', at);
      const end = bel === -1 ? st : st === -1 ? bel : Math.min(bel, st);
      if (end === -1) {
        const rest = text.slice(at);
        this.tail = rest.length <= MAX_TAIL ? rest : '';
        return out;
      }
      const m = parse(text.slice(at + OPEN.length, end));
      if (m) out.push(m);
      i = end + 1;
    }
  }
}

function parse(body: string): Mark | null {
  const [kind, a, b] = body.split(';');
  switch (kind) {
    case 'A':
      return { kind: 'prompt' };
    case 'B':
      return { kind: 'input' };
    case 'C': {
      let command: string | null = null;
      if (a) {
        try {
          command = Buffer.from(a, 'base64').toString('utf8').slice(0, 500) || null;
        } catch {
          command = null;
        }
      }
      return { kind: 'start', command };
    }
    case 'D': {
      const code = a !== undefined && /^-?\d+$/.test(a) ? Number(a) : null;
      const ms = b !== undefined && /^\d+(\.\d+)?$/.test(b) ? Math.round(Number(b)) : null;
      return { kind: 'end', code, ms };
    }
    default:
      return null;
  }
}
