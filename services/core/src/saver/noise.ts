/**
 * ------------------------------------------------------------------
 *  Title    |  Saver: noise and stack frames
 *  Ref      |  TX1 (spec TX1a) · DESIGN.md §1.3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The two folds every other parser leans on: take out what
 *           |  no reader needs (colour codes, progress bars, redraws,
 *           |  base64 blobs) and collapse library stack frames to a
 *           |  count.
 *  How      |  Pure functions of their input: the same text gives the
 *           |  same bytes, so a folded result never disturbs the cached
 *           |  start of a request. Text with nothing to take out is
 *           |  returned as the same string.
 *  Note     |  Clean room: written from the public formats of the
 *           |  tools, not from any other saver's code.
 * ------------------------------------------------------------------
 */

// biome-ignore lint/suspicious/noControlCharactersInRegex: matching terminal escape codes is the point
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;
/** [=====>   ], 45%|████ |, a bar of block characters with a percentage, or a spinner frame. */
const PROGRESS =
  /^\s*(?:\[[=#>\-.\s]{10,}\].*|.*\d{1,3}%\s*[|[][█▓▒░#=\-.\s>]{5,}[|\]].*|[█▓▒░#=]{8,}.*\d{1,3}%.*|[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏].*)$/;
const BLOB = /(?:data:[\w/+.-]+;base64,)?[A-Za-z0-9+/]{240,}={0,2}/g;

/** Colour codes, redraws, progress bars and base64 blobs taken out; unchanged text comes back as it was. */
export function stripNoise(text: string): string {
  let t = text;
  if (t.includes('\u001b')) t = t.replace(ANSI, '');
  if (t.includes('\r')) {
    t = t
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((line) => {
        if (!line.includes('\r')) return line;
        const parts = line.split('\r').filter((p) => p.trim() !== '');
        return parts.at(-1) ?? '';
      })
      .join('\n');
  }
  if (t.includes('%') || /[█▓▒░⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]|\[[=#>]/.test(t)) {
    const out: string[] = [];
    let run = 0;
    const flush = () => {
      if (run > 0) out.push(`[${run} progress ${run === 1 ? 'line' : 'lines'} removed]`);
      run = 0;
    };
    for (const line of t.split('\n')) {
      if (PROGRESS.test(line)) run++;
      else {
        flush();
        out.push(line);
      }
    }
    flush();
    t = out.join('\n');
  }
  if (t.length > 240)
    t = t.replace(BLOB, (m) => `[base64 blob, ${m.length.toLocaleString('en-GB')} characters]`);
  return t === text ? text : t;
}

/** Frames from code the person did not write. */
export const LIBRARY_FRAME =
  /node_modules|node:internal|\(node:|site-packages|[\\/]lib[\\/]python|<frozen |[\\/]rustc[\\/]|java\.base[\\/]|jdk\.internal|[\\/]usr[\\/]lib[\\/]|[\\/]go[\\/]src[\\/]/;
/** A stack frame line, in the styles of Node, Python, Java, Rust and the test runners' own marker. */
export const FRAME = /^\s+(?:at\s+\S|File ".*", line \d+|❯\s+\S|\d+:\s+\S.*)/;

const libLine = (n: number) => `    … ${n} library ${n === 1 ? 'frame' : 'frames'} left out`;

/**
 * Collapse the frames of a stack: library frames to one line with a count, and keep at most `keep`
 * frames of the person's own code before the rest are counted.
 */
export function collapseFrames(lines: readonly string[], keep = 6): string[] {
  const out: string[] = [];
  let lib = 0;
  let own = 0;
  let dropped = 0;
  const flush = () => {
    if (lib) out.push(libLine(lib));
    if (dropped) out.push(`    … ${dropped} more ${dropped === 1 ? 'frame' : 'frames'} left out`);
    lib = 0;
    dropped = 0;
  };
  for (const line of lines) {
    if (!FRAME.test(line)) {
      flush();
      own = 0;
      out.push(line);
    } else if (LIBRARY_FRAME.test(line)) lib++;
    else if (own < keep) {
      if (lib) {
        out.push(libLine(lib));
        lib = 0;
      }
      own++;
      out.push(line);
    } else dropped++;
  }
  flush();
  return out;
}

/**
 * A text with a long stack trace in it: its library frames collapsed. A Python frame is two lines, the
 * File line and the code under it; the code goes with its frame.
 */
export function foldTrace(text: string): string | null {
  const lines = text.split('\n');
  const merged: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    const next = lines[i + 1] ?? '';
    if (/^\s+File ".*", line \d+/.test(line) && /^\s{4,}\S/.test(next) && !/^\s+File /.test(next)) {
      merged.push(`${line}\n${next}`);
      i++;
    } else merged.push(line);
  }
  let libs = 0;
  for (const l of merged) if (FRAME.test(l) && LIBRARY_FRAME.test(l)) libs++;
  if (libs < 6) return null;
  const out = collapseFrames(merged, 8).join('\n');
  return out.length < text.length ? out : null;
}
