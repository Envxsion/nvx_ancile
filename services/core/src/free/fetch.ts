/**
 * ------------------------------------------------------------------
 *  Title    |  Free catalogue: the one network call
 *  Ref      |  FR1 · packages/resilience · models/watch/listers.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Fetch OpenRouter's public list and models.dev's api.json
 *           |  as JSON, bounded, so a service that sends far too much
 *           |  cannot fill memory.
 *  How      |  The same shape as the watch's liveJson (tracedFetch
 *           |  inside the shared retry helper, a time limit, the
 *           |  status in the error and never the body), plus a size
 *           |  cap that stops reading at 16 MB. Tests replace this
 *           |  getter; nothing in a test reaches the network.
 *  Note     |  No key is ever sent: both lists are public.
 * ------------------------------------------------------------------
 */

import { AncileError } from '@nvx/contracts';
import { ClassifiedError, retry } from '@nvx/resilience';
import { tracedFetch } from '../context';
import type { JsonGetter } from '../models/watch/listers';

export const FETCH_TIMEOUT_MS = 30_000;
export const MAX_BODY_BYTES = 16 * 1024 * 1024;

export const sourceTooBig = (host: string) =>
  new AncileError({
    code: 'free.source_too_big',
    title: `${host} sent more than NVX Ancile will read`,
    hint: 'The free models list was left as it was. NVX Ancile asks again later; if this keeps happening, the service may have changed or been tampered with.',
    status: 502,
    errorClass: 'permanent',
  });

/** Read a response body as text, refusing past the cap without holding more than the cap. */
async function boundedText(res: Response, host: string): Promise<string> {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) throw sourceTooBig(host);
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw sourceTooBig(host);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export const boundedJson: JsonGetter = (url, headers, signal) =>
  retry(
    async () => {
      const host = new URL(url).host;
      const res = await tracedFetch(url, {
        headers: { accept: 'application/json', ...headers },
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)])
          : AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new ClassifiedError(
          res.status >= 500 || res.status === 429 ? 'transient' : 'permanent',
          `${host} answered ${res.status}`,
          { status: res.status },
        );
      }
      return JSON.parse(await boundedText(res, host)) as unknown;
    },
    { maxAttempts: 2, capMs: 1_500, ...(signal && { signal }) },
  );
