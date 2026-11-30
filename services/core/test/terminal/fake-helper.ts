/**
 * A fake ancile-pty for the terminal manager's tests: it records what Core sent and lets a test
 * play back what a shell would print.
 */

import type { HelperEvent, HelperStatus, OpenRequest, PtyHelper } from '../../src/terminal/helper';

export class FakeHelper implements PtyHelper {
  opened: OpenRequest[] = [];
  typed: { id: string; text: string }[] = [];
  resized: { id: string; cols: number; rows: number }[] = [];
  closed: string[] = [];
  stopped = false;
  state: HelperStatus = { state: 'ok' };
  startError: Error | null = null;
  private fn: ((e: HelperEvent) => void) | null = null;

  status(): HelperStatus {
    return this.state;
  }
  async start(): Promise<void> {
    if (this.startError) throw this.startError;
  }
  open(r: OpenRequest): void {
    this.opened.push(r);
  }
  input(id: string, data: Buffer): void {
    this.typed.push({ id, text: data.toString('utf8') });
  }
  resize(id: string, cols: number, rows: number): void {
    this.resized.push({ id, cols, rows });
  }
  close(id: string): void {
    this.closed.push(id);
  }
  onEvent(fn: (e: HelperEvent) => void): void {
    this.fn = fn;
  }
  stop(): void {
    this.stopped = true;
  }

  /** What the shell prints. */
  print(id: string, text: string | Buffer): void {
    const b = typeof text === 'string' ? Buffer.from(text, 'utf8') : text;
    this.fn?.({ type: 'output', id, data: b.toString('base64') });
  }
  exit(id: string, code: number): void {
    this.fn?.({ type: 'exit', id, code });
  }
  fail(id: string | null, code: string): void {
    this.fn?.({ type: 'error', id, code, message: 'x' });
  }
}
