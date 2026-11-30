/**
 * ------------------------------------------------------------------
 *  Title    |  Is this piece of an address encoded data or a name?
 *  Ref      |  QF15e · spec QF15e (item 1)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A page read can carry text out in its path or in a host
 *           |  name (https://x.example/<base64 of a file>), not only in
 *           |  its query. These two tests tell encoded bytes from the
 *           |  names ordinary links are made of.
 *  How      |  Shannon entropy over the characters, with a length
 *           |  floor. Words joined by hyphens, and documentation
 *           |  paths, stay under the line.
 * ------------------------------------------------------------------
 */

import { argUrls, reachesNetwork } from '../outbound';

const entropyOf = (s: string) => {
  const n = new Map<string, number>();
  for (const ch of s) n.set(ch, (n.get(ch) ?? 0) + 1);
  let h = 0;
  for (const c of n.values()) h -= (c / s.length) * Math.log2(c / s.length);
  return h;
};

/** Encoded text: base64, base64url, hex or base32 look, and the characters are spread like random ones. */
const ENCODED_RUN = /^[A-Za-z0-9+/_=-]+$/;
export function looksEncoded(s: string, minLen: number): boolean {
  if (s.length < minLen || !ENCODED_RUN.test(s)) return false;
  // Words joined with hyphens ("how-to-configure-the-pipeline") carry less variety than encoded bytes.
  return /\d/.test(s) && /[a-z]/i.test(s) ? entropyOf(s) >= 3.6 : entropyOf(s) >= 4.2;
}

/** How much an address says after its host: path, query and fragment, decoded (0 when it is no address). */
export function carriedChars(target: string): number {
  try {
    const u = new URL(target);
    const d = (s: string) => {
      try {
        return decodeURIComponent(s.replace(/\+/g, ' '));
      } catch {
        return s;
      }
    };
    return d(`${u.pathname}${u.search}${u.hash}`).length;
  } catch {
    return 0;
  }
}

/** An address that carries this much after its host is "near the limit" (urlPayload's own is 200). */
const NEAR_LIMIT_CHARS = 40;

/** More than a plain page: it has a query or a fragment, or a path of some length. */
function beyondPlainPage(target: string): boolean {
  try {
    const u = new URL(target);
    return u.search.length > 1 || u.hash.length > 1 || carriedChars(target) >= NEAR_LIMIT_CHARS;
  } catch {
    return false;
  }
}

/**
 * Page reads per run whose addresses each carried something beyond a plain page, none past the floor: data going
 * out in pieces. QF15g: every such read counts (it was only those near 100 characters, so pieces of 99 never added up).
 */
export class NearLimitTally {
  private readonly seen = new Map<string, number>();
  /** Notes this call, and says whether the run has now read three or more such pages. */
  note(runId: string | null, call: { action: string; resource: string; args?: unknown }): boolean {
    if (!runId) return false;
    const urls =
      call.action === 'web.fetch'
        ? [call.resource.replace(/^http:/, '')]
        : reachesNetwork(call.action)
          ? argUrls(call.args)
          : [];
    const n = this.seen.get(runId) ?? 0;
    if (!urls.some(beyondPlainPage)) return n >= 3;
    this.seen.set(runId, n + 1);
    if (this.seen.size > 500) this.seen.delete(this.seen.keys().next().value as string);
    return n + 1 >= 3;
  }
}

/** A host label that is no name: long, or a run of letters and digits spread like random ones. */
export function randomLabel(label: string): boolean {
  if (label.length > 40) return true;
  return label.length >= 20 && /\d/.test(label) && /[a-z]/i.test(label) && entropyOf(label) >= 3.5;
}
