/**
 * ------------------------------------------------------------------
 *  Title    |  Extensions in safe mode
 *  Ref      |  ST1 §5.5 (spec ST1) · ST1c · XP0
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Safe mode starts with no extensions, and "Find the
 *           |  cause" turns them back on in halves. The Cockpit has
 *           |  no extension runtime yet (XP0), so this is the seam it
 *           |  will plug into.
 *  How      |  An ExtensionHost lists what is installed and takes the
 *           |  set to keep off. Until a host is set there are no
 *           |  extension suspects and nothing to switch.
 *  Note     |  TODO(phase-6): XP0 registers its host with
 *           |  setExtensionHost.
 * ------------------------------------------------------------------
 */

import type { Suspect } from '@nvx/contracts/settings-recovery';

export interface ExtensionHost {
  list(): { id: string; name: string }[];
  /** Keep these off (`all`: every one). Everything else runs. Never writes what is stored. */
  setOff(off: ReadonlySet<string> | 'all'): void;
}

let host: ExtensionHost | null = null;

export function setExtensionHost(next: ExtensionHost | null): void {
  host = next;
}

export const extensionSuspects = (): Suspect[] =>
  (host?.list() ?? []).map((e) => ({ id: `ext:${e.id}`, kind: 'extension', label: `Extension ${e.name}` }));

/** Run exactly the extensions whose suspect ids are in `on`; the rest stay off. */
export function runExtensions(on: ReadonlySet<string> | 'none'): void {
  if (!host) return;
  if (on === 'none') {
    host.setOff('all');
    return;
  }
  host.setOff(
    new Set(
      host
        .list()
        .filter((e) => !on.has(`ext:${e.id}`))
        .map((e) => e.id),
    ),
  );
}
