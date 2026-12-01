/**
 * ------------------------------------------------------------------
 *  Title    |  Who may spend with the lab's key
 *  Ref      |  vendor/opencode/PATCHES.md (still open: the gateway
 *           |  token) · DESIGN.md §1.4
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The agent engine holds one key to Core's model gateway,
 *           |  and a model call costs money. A call that carries it
 *           |  but belongs to no lab run Core is following was not
 *           |  made by the engine's own work, so it is refused (app.ts),
 *           |  written down and told to the person.
 *  How      |  The engine names the lab session in every model call
 *           |  (x-opencode-session-id, and for a subagent the parent
 *           |  in x-opencode-parent-session-id). The mirror knows which
 *           |  sessions it follows, so a call is accepted only when it
 *           |  names one. A refusal writes a ledger line (never the
 *           |  session's name: a guess or a stolen id is not content to
 *           |  keep) and shows one notice; a caller that keeps trying
 *           |  is counted, and told again a minute later.
 *  Note     |  A session id is not a secret from anything running as
 *           |  the person (the engine's own database holds them), so
 *           |  this narrows the key and raises an alarm; it does not
 *           |  make a stolen key safe. A sandbox for lab commands does
 *           |  that. TODO(phase-5): the sandbox.
 * ------------------------------------------------------------------
 */

import type { LabCallers } from '../app';
import type { EventBus } from '../events/bus';
import type { GuardLedger } from '../guard/ledger';
import { logFor } from '../obs/logger';

const log = logFor('lab');

/** One ledger line and one notice per this long, however many calls are refused. */
const ALERT_EVERY_MS = 60_000;

export interface LabCallersDeps {
  /** Does the lab mirror follow this session (or the parent)? Null: no lab is running, so no call is accepted. */
  follows: ((sessionId: string | undefined, parentId: string | undefined) => boolean) | null;
  ledger: Pick<GuardLedger, 'add'>;
  bus?: EventBus;
  now?: () => number;
}

export function labCallers(deps: LabCallersDeps): LabCallers {
  const now = deps.now ?? Date.now;
  let lastAlert = Number.NEGATIVE_INFINITY;
  let held = 0;
  return {
    accepts: (sessionId, parentId) => deps.follows?.(sessionId, parentId) ?? false,
    refused: () => {
      try {
        const at = now();
        if (at - lastAlert < ALERT_EVERY_MS) {
          held++;
          return;
        }
        const count = 1 + held;
        lastAlert = at;
        held = 0;
        log.warn({ count, code: 'lab.unmatched_call' }, 'a model call used the lab’s key without a lab run');
        deps.ledger.add({ resource: 'lab', kind: 'unmatched_call', level: null, label: null, count });
        void deps.bus
          ?.publish({
            type: 'notification',
            id: `ntf_lab_unmatched_${at}`,
            level: 'error',
            title: 'A model call used the lab’s key without a lab run',
            body: 'The call was refused, so nothing was spent. Something on this computer has the key the lab uses to ask for a model. Check what ran.',
          })
          .catch(() => undefined);
      } catch (err) {
        log.debug({ err }, 'could not record a refused lab call');
      }
    },
  };
}
