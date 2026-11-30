/**
 * ------------------------------------------------------------------
 *  Title    |  Artifact windows: pop out to a browser window
 *  Ref      |  docs/artifacts.md (Windows)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Hand an artifact from the window it is in to a browser
 *           |  window of its own (a second monitor, a presentation),
 *           |  and read it there.
 *  How      |  The page opens at `/artifact/popout?h=<nonce>`. The
 *           |  artifact is left under a one-off key in localStorage,
 *           |  which both windows share, because a new window starts
 *           |  with none of this window's memory. The new window reads
 *           |  it by the nonce and keeps showing it when reloaded.
 *           |  Handoffs older than a day are swept whenever one is
 *           |  written; the entry is never sent anywhere.
 *  Note     |  A nonce that is not there (cleared, or from another
 *           |  profile) is answered with "open it again from the
 *           |  thread", never with a blank page. The artifact still
 *           |  runs in the same sandboxed frame; nothing about its
 *           |  isolation changes here.
 * ------------------------------------------------------------------
 */

import type { OpenArtifact } from './store';
import { KINDS } from './winPlacement';

const PREFIX = 'nvx.ancile.artifact-popout.';
const KEEP_MS = 24 * 60 * 60 * 1000;

interface Handoff {
  at: number;
  open: OpenArtifact;
}

const nonce = (): string => {
  const b = new Uint8Array(9);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(36).padStart(2, '0'))
    .join('')
    .slice(0, 14);
};

/** The handoffs old enough to go. */
export function sweepHandoffs(now = Date.now()): void {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (!k?.startsWith(PREFIX)) continue;
      const at = (JSON.parse(localStorage.getItem(k) ?? 'null') as Handoff | null)?.at;
      if (typeof at !== 'number' || now - at > KEEP_MS) localStorage.removeItem(k);
    }
  } catch {
    /* storage blocked: nothing to sweep */
  }
}

/** Leave an artifact for a new window. Returns the nonce to put in its address, or null when it cannot be kept. */
export function writeHandoff(open: OpenArtifact): string | null {
  sweepHandoffs();
  const id = nonce();
  try {
    localStorage.setItem(PREFIX + id, JSON.stringify({ at: Date.now(), open } satisfies Handoff));
    return id;
  } catch {
    return null;
  }
}

const NONCE = /^[a-z0-9]{6,32}$/;

/** What a nonce stands for, or null when there is nothing (or nothing well formed) behind it. */
export function readHandoff(id: string | undefined): OpenArtifact | null {
  if (!id || !NONCE.test(id)) return null;
  try {
    const raw = localStorage.getItem(PREFIX + id);
    if (!raw) return null;
    const h = JSON.parse(raw) as Partial<Handoff>;
    const o = h.open;
    if (!o || typeof o !== 'object' || !o.artifact || typeof o.artifact.key !== 'string') return null;
    if (typeof o.artifact.content !== 'string' || !KINDS.includes(o.artifact.type)) return null;
    return {
      threadId: typeof o.threadId === 'string' ? o.threadId : null,
      messageId: typeof o.messageId === 'string' ? o.messageId : null,
      artifact: o.artifact,
      version: typeof o.version === 'number' ? o.version : null,
    };
  } catch {
    return null;
  }
}
