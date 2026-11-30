/**
 * ------------------------------------------------------------------
 *  Title    |  Saver: which value applies, and where it comes from
 *  Ref      |  TX1 (spec TX1b) · ST1 §5.9
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The Saver can differ per thread and per notebook. This
 *           |  says which value a thread gets and which level it came
 *           |  from, so the quick settings row can show it as the
 *           |  Settings page does ("from this notebook").
 *  How      |  Pure. The thread's own value wins, then its notebook's,
 *           |  then the workspace's: the same order Core uses
 *           |  (main.ts saverMode). A value that is not one of the
 *           |  three is ignored, as Core ignores it.
 *  Note     |  Core is the authority; this only explains.
 * ------------------------------------------------------------------
 */

export type SaverMode = 'off' | 'balanced' | 'max';
export type SaverLevel = 'thread' | 'notebook' | 'everywhere';

export const SAVER_MODES: readonly { value: SaverMode; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'max', label: 'Max' },
];

export const isSaverMode = (v: unknown): v is SaverMode => v === 'off' || v === 'balanced' || v === 'max';

export interface SaverDocs {
  /** The values stored for this thread, notebook and the workspace (undefined while they load). */
  thread?: Record<string, unknown> | null | undefined;
  notebook?: Record<string, unknown> | null | undefined;
  everywhere?: unknown;
}

export const SAVER_PATH = 'advanced.saver';

/** The mode that applies and the level it comes from. */
export function resolveSaver(d: SaverDocs): { mode: SaverMode; level: SaverLevel } {
  const t = d.thread?.[SAVER_PATH];
  if (isSaverMode(t)) return { mode: t, level: 'thread' };
  const n = d.notebook?.[SAVER_PATH];
  if (isSaverMode(n)) return { mode: n, level: 'notebook' };
  return { mode: isSaverMode(d.everywhere) ? d.everywhere : 'off', level: 'everywhere' };
}

/** Where the value comes from, in a short line. */
export function sourceWords(level: SaverLevel, o: { inThread: boolean; hasNotebook: boolean }): string {
  if (!o.inThread) return 'Default for every thread.';
  switch (level) {
    case 'thread':
      return 'Set for this thread.';
    case 'notebook':
      return 'From this notebook.';
    default:
      return o.hasNotebook ? 'From your default. This notebook has none.' : 'From your default.';
  }
}
