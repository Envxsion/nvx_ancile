/**
 * ------------------------------------------------------------------
 *  Title    |  Command blocks
 *  Ref      |  docs/terminal.md (Shell integration)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Turn the shell's own marks (OSC 133) into the gutter's
 *           |  pendants: one per command, hollow while it runs, a tick
 *           |  when it exited 0, cracked when it did not, with "Exit 1,
 *           |  0.8 s" on hover.
 *  How      |  Pure. `readMark` parses the payload xterm hands to the
 *           |  OSC 133 handler; `applyMark` folds a mark into the list
 *           |  of blocks; `describeBlock` is the hover line.
 *  Note     |  The marks carry the exit code and the duration from the
 *           |  shell itself, so a reload (the stream is replayed) draws
 *           |  the same pendants. Nothing here reads output text.
 * ------------------------------------------------------------------
 */

export type Mark =
  | { kind: 'prompt' }
  | { kind: 'input' }
  | { kind: 'start'; command: string | null }
  | { kind: 'end'; code: number | null; ms: number | null };

export type BlockState = 'run' | 'ok' | 'fail';

export interface Block {
  id: number;
  /** The command as typed, when the shell said (never output). */
  command: string | null;
  state: BlockState;
  code: number | null;
  ms: number | null;
}

const decode = (b64: string): string | null => {
  try {
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes).slice(0, 500) || null;
  } catch {
    return null;
  }
};

/** The payload after `133;`: `A`, `B`, `C;<base64>` or `D;<code>;<ms>`. */
export function readMark(payload: string): Mark | null {
  const [kind, a, b] = payload.split(';');
  switch (kind) {
    case 'A':
      return { kind: 'prompt' };
    case 'B':
      return { kind: 'input' };
    case 'C':
      return { kind: 'start', command: a ? decode(a) : null };
    case 'D':
      return {
        kind: 'end',
        code: a !== undefined && /^-?\d+$/.test(a) ? Number(a) : null,
        ms: b !== undefined && /^\d+(\.\d+)?$/.test(b) ? Math.round(Number(b)) : null,
      };
    default:
      return null;
  }
}

/** Blocks kept: the oldest go first (the gutter only draws what the screen holds anyway). */
export const MAX_BLOCKS = 2000;

/** A new list with the mark folded in. A start opens a block; an end closes the one that is running. */
export function applyMark(blocks: readonly Block[], mark: Mark, nextId: number): Block[] {
  if (mark.kind === 'start') {
    const next = [
      ...blocks,
      { id: nextId, command: mark.command, state: 'run' as const, code: null, ms: null },
    ];
    return next.length > MAX_BLOCKS ? next.slice(next.length - MAX_BLOCKS) : next;
  }
  if (mark.kind === 'end') {
    const at = blocks.map((b) => b.state).lastIndexOf('run');
    if (at === -1) return [...blocks];
    return blocks.map((b, i) =>
      i === at
        ? { ...b, state: mark.code === 0 || mark.code === null ? 'ok' : 'fail', code: mark.code, ms: mark.ms }
        : b,
    );
  }
  return [...blocks];
}

/** "3.2 s", "0.8 s", "45 s", "1 min 4 s", "1 h 2 min". */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${(Math.max(0, ms) / 1000).toFixed(1)} s`;
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)} s`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${s % 60} s`;
  return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
}

/** The hover line: "Exit 0, 3.2 s". A running command says so. */
export function describeBlock(b: Pick<Block, 'state' | 'code' | 'ms'>): string {
  if (b.state === 'run') return 'Running';
  const code = b.code === null ? 'Done' : `Exit ${b.code}`;
  return b.ms === null ? code : `${code}, ${formatDuration(b.ms)}`;
}
