/**
 * ------------------------------------------------------------------
 *  Title    |  The desktop launcher's secret, over a pipe
 *  Ref      |  docs/desktop.md · docs/permissions.md (Owner actions)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The desktop app pairs its own window without a click,
 *           |  and must do it without the install key (a file any
 *           |  program of yours can read). It proves itself with a
 *           |  secret that only it and Core hold.
 *  How      |  The launcher (apps/desktop, Rust) makes a random secret
 *           |  in memory each time it runs and writes it as one line to
 *           |  Core's standard input when it starts Core, with
 *           |  ANCILE_HOST_PIPE=1 to say so. Core reads that one line,
 *           |  keeps its hash, and takes it from `POST
 *           |  /session/host-pair-codes` as the proof. It is in no file,
 *           |  no environment variable and no argument list.
 *  Note     |  Core started any other way (pnpm start, a script) has
 *           |  no pipe and does not read standard input.
 * ------------------------------------------------------------------
 */

import type { Readable } from 'node:stream';

const SHAPE = /^[A-Za-z0-9_-]{32,128}$/;

/** The first line of `input`, if it is a secret of the right shape; null on anything else, or after `timeoutMs`. */
export function readHostSecret(input: Readable, timeoutMs = 5_000): Promise<string | null> {
  return new Promise((resolve) => {
    let buf = '';
    const finish = (value: string | null) => {
      clearTimeout(timer);
      input.off('data', onData);
      input.off('end', onEnd);
      input.off('error', onEnd);
      input.pause();
      resolve(value !== null && SHAPE.test(value) ? value : null);
    };
    const onData = (chunk: Buffer | string) => {
      buf += chunk.toString();
      const i = buf.indexOf('\n');
      if (i >= 0) finish(buf.slice(0, i).trim());
      else if (buf.length > 512) finish(null);
    };
    const onEnd = () => finish(buf.trim());
    const timer = setTimeout(() => finish(null), timeoutMs);
    timer.unref?.();
    input.on('data', onData);
    input.once('end', onEnd);
    input.once('error', onEnd);
  });
}
