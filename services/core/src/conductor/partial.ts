/**
 * ------------------------------------------------------------------
 *  Title    |  A streaming answer, saved as it arrives
 *  Ref      |  0.2.0 row DR1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A crash, a blue screen or a power cut must not lose the
 *           |  words that had already arrived. Until now the message
 *           |  row got its text only when the turn ended.
 *  How      |  touch() is called as each piece of text arrives. At
 *           |  most one write is made per interval (2.5 s), never per
 *           |  token, and never while another is still in flight.
 *           |  boundary() writes at once (a tool step began or ended).
 *           |  One write is one row update: the parts so far and the
 *           |  time (provenance.partial_at), and only while the
 *           |  message is still streaming, so a late write can never
 *           |  replace a finished answer.
 *  Note     |  A failed write is reported once through onError and
 *           |  tried again at the next beat; it never reaches the
 *           |  turn. A full disk is told apart (isDiskFull) so the
 *           |  Cockpit can say so; nothing half-written is kept: the
 *           |  row update is one statement.
 * ------------------------------------------------------------------
 */

import type { Part } from '@nvx/contracts';

export const PARTIAL_EVERY_MS = 2500;

/** Postgres says the disk is full with 53100 (disk_full), or the OS with ENOSPC. */
export function isDiskFull(err: unknown): boolean {
  const e = err as { code?: string; message?: string } | null;
  return e?.code === '53100' || e?.code === 'ENOSPC' || /no space left|disk full/i.test(e?.message ?? '');
}

export interface PartialDeps {
  /** The answer so far, read when a write is made (never a copy taken earlier). */
  parts: () => Part[];
  /** One row update. Rejects when the write failed. */
  write: (parts: Part[], at: string) => Promise<unknown>;
  every?: number;
  now?: () => number;
  /** Called once per run of failures, then again after a success has made it quiet. */
  onError?: (err: unknown) => void;
  onRecovered?: () => void;
}

export class PartialSaver {
  private last: number;
  private inFlight: Promise<void> | null = null;
  private dirty = false;
  private failing = false;
  private stopped = false;
  private readonly every: number;
  private readonly now: () => number;

  constructor(private readonly deps: PartialDeps) {
    this.every = deps.every ?? PARTIAL_EVERY_MS;
    this.now = deps.now ?? Date.now;
    this.last = this.now();
  }

  /** New text has arrived. Writes if the interval has passed and nothing is in flight. */
  touch(): void {
    if (this.stopped) return;
    this.dirty = true;
    if (this.inFlight || this.now() - this.last < this.every) return;
    this.inFlight = this.run();
  }

  /** A tool step began or ended: save what there is, now. Resolves when it is written (or has failed). */
  async boundary(): Promise<void> {
    if (this.stopped) return;
    this.dirty = true;
    if (this.inFlight) await this.inFlight;
    if (!this.dirty) return;
    this.inFlight = this.run();
    await this.inFlight;
  }

  /** The turn is ending: wait for a write in flight and make no more. */
  async stop(): Promise<void> {
    this.stopped = true;
    await this.inFlight;
  }

  private async run(): Promise<void> {
    this.dirty = false;
    this.last = this.now();
    try {
      await this.deps.write(this.deps.parts(), new Date(this.last).toISOString());
      if (this.failing) {
        this.failing = false;
        this.deps.onRecovered?.();
      }
    } catch (err) {
      // The text is still in memory and in the checkpoint: try again at the next beat.
      this.dirty = true;
      if (!this.failing) {
        this.failing = true;
        this.deps.onError?.(err);
      }
    } finally {
      this.inFlight = null;
    }
  }
}
