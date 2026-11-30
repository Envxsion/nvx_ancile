/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: routing uses the free catalogue
 *  Ref      |  FR1b
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Join the free catalogue (FR1) to the places that choose
 *           |  and run a model, so main.ts holds one destructured name
 *           |  and three short lines.
 *  How      |  freeRouting() builds the reader (a snapshot of the
 *           |  offers), the fabric's free source (the gate on every
 *           |  chain), and, for a turn that runs, the observer that
 *           |  notes an offer gone or out of quota mid-turn and the
 *           |  record of which free offer answered (for Why).
 *  Note     |  Built inside wiring/fr1.ts beside the catalogue; main.ts
 *           |  passes `free` to the fabric and `observer` to the
 *           |  gateway.
 * ------------------------------------------------------------------
 */

import type { ModelConfig } from '@nvx/contracts';
import { FreeSource } from '../fabric/free-source';
import { FreeAnswers } from '../free/answers';
import type { FreeCatalogue } from '../free/catalogue';
import { FreeMover } from '../free/moving-on';
import { FreeReader } from '../free/reader';
import type { GatewayObserver } from '../gateway/gateway';
import type { SettingsStore } from '../settings';

export interface FreeRoutingDeps {
  catalogue: FreeCatalogue;
  settings: SettingsStore;
  /** The one rule for "runs on this computer or my network" (engines/local.ts). */
  isLocal: (m: ModelConfig) => boolean;
  now?: () => number;
}

export function freeRouting(d: FreeRoutingDeps) {
  const reader = new FreeReader(d.catalogue, d.now);
  const source = new FreeSource(reader, d.isLocal);
  const mover = new FreeMover(reader, d.isLocal, d.now);
  const answers = new FreeAnswers(d.settings, reader, d.isLocal);
  // What the gateway tells us as it walks a chain (`gateway.observe(observer)` in main.ts).
  const observer: GatewayObserver = { failed: mover.failed, finished: answers.finished };
  // A first read, so a chain asked before the fabric's first rebuild is already judged.
  void reader.refresh();
  return {
    reader,
    source,
    observer,
    answers: { of: (m: Parameters<FreeAnswers['of']>[0]) => answers.of(m) },
  };
}
