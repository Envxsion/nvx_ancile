/**
 * ------------------------------------------------------------------
 *  Title    |  A terminal's scrollback ring
 *  Ref      |  docs/terminal.md · spec WS2 (decided 7)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Keep what a terminal printed, in memory, so a reload of
 *           |  the Cockpit reattaches to it and a dropped stream
 *           |  resumes from a sequence number.
 *  How      |  Chunks of bytes, each with the seq it arrived under. The
 *           |  oldest chunks go first once the ring holds more than
 *           |  `maxLines` lines (counted by line feeds) or `maxBytes`.
 *           |  The newest chunk always stays, however long its lines.
 *  Note     |  Output can hold secrets. This ring is the only place it
 *           |  lives: no file, no log, no model, no memory, no telemetry.
 * ------------------------------------------------------------------
 */

interface Chunk {
  seq: number;
  bytes: Buffer;
  lines: number;
}

function countLines(b: Buffer): number {
  let n = 0;
  for (let i = b.indexOf(10); i !== -1; i = b.indexOf(10, i + 1)) n++;
  return n;
}

export class ScrollbackRing {
  private chunks: Chunk[] = [];
  private lines = 0;
  private bytes = 0;
  /** The highest seq that has been dropped (0 when nothing has). */
  private evicted = 0;

  constructor(
    private readonly maxLines: number,
    private readonly maxBytes: number,
  ) {}

  append(seq: number, bytes: Buffer): void {
    const lines = countLines(bytes);
    this.chunks.push({ seq, bytes, lines });
    this.lines += lines;
    this.bytes += bytes.length;
    while (this.chunks.length > 1 && (this.lines > this.maxLines || this.bytes > this.maxBytes)) {
      const old = this.chunks.shift();
      if (!old) break;
      this.lines -= old.lines;
      this.bytes -= old.bytes.length;
      this.evicted = old.seq;
    }
  }

  /** Chunks that arrived after `after`, oldest first. `lost` is true when some of them were dropped. */
  since(after: number): { chunks: { seq: number; bytes: Buffer }[]; lost: boolean } {
    const lost = this.evicted > after;
    return { chunks: this.chunks.filter((c) => c.seq > after), lost };
  }

  get lineCount(): number {
    return this.lines;
  }

  get byteCount(): number {
    return this.bytes;
  }

  get chunkCount(): number {
    return this.chunks.length;
  }

  clear(): void {
    this.chunks = [];
    this.lines = 0;
    this.bytes = 0;
  }
}
