/**
 * ------------------------------------------------------------------
 *  Title    |  Which copy of a draft to keep
 *  Ref      |  0.2.0 row DR1 · DESIGN §9.4
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A draft lives on this device (saved as you type) and in
 *           |  Core (saved a little later). After a crash, or when it
 *           |  is edited in two windows, the two can differ. Nothing
 *           |  you wrote is ever dropped: the clear cases are decided
 *           |  here, the unclear one is put to you.
 *  How      |  decideDraft(local, server): the same text is kept; a
 *           |  copy that only adds to the other (it was typed after
 *           |  it) wins quietly; anything else is a conflict, and the
 *           |  composer asks. keepCopy() stores the copy that was not
 *           |  chosen, so even a wrong choice can be undone.
 *           |  Two windows: the newer write wins, and the other text
 *           |  is kept as a copy (the composer says so).
 *  Note     |  Local storage only; never read by anything that sends.
 *           |  Keys start with nvx.ancile.draft-copy: (not the draft
 *           |  prefix the sidebar counts drafts by).
 * ------------------------------------------------------------------
 */

export type DraftPick = 'local' | 'server' | 'ask';

/** Which draft to start with. `local` and `server` are the texts, either may be empty. */
export function decideDraft(local: string, server: string): DraftPick {
  if (!server || local === server) return 'local';
  if (!local) return 'server';
  // Typed after: the longer one holds everything the shorter one has.
  if (local.startsWith(server)) return 'local';
  if (server.startsWith(local)) return 'server';
  return 'ask';
}

const COPY = (key: string) => `nvx.ancile.draft-copy:${key}`;

/** Keep the text that was not chosen. */
export function keepCopy(key: string, text: string): void {
  if (!text.trim()) return;
  try {
    localStorage.setItem(COPY(key), text);
  } catch {
    /* storage full or blocked: the choice on screen is still reversible this visit */
  }
}

export function readCopy(key: string): string {
  try {
    return localStorage.getItem(COPY(key)) ?? '';
  } catch {
    return '';
  }
}

export function dropCopy(key: string): void {
  try {
    localStorage.removeItem(COPY(key));
  } catch {
    /* nothing to remove */
  }
}

/** Both copies, one after the other, for "Keep both". */
export const both = (mine: string, other: string): string => `${mine.trimEnd()}\n\n${other.trimStart()}`;
