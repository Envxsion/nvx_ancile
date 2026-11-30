/**
 * ------------------------------------------------------------------
 *  Title    |  Surface kinds: what the host hands each one
 *  Ref      |  roadmap DI1, GU1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One props shape for every kind, so the host draws them
 *           |  the same way and a new kind is one file.
 *  How      |  `p` is the processor that holds the surface's
 *           |  components and data; `interactive` is true only while a
 *           |  question waits and nothing is ahead of it at the gate;
 *           |  onAnswer and onDismiss send the person's reply (ids and
 *           |  values), onAct runs an action card's registry action.
 *           |  `view` (DI3b) is the state of a data kind's data: still
 *           |  loading, failed (with a way to try again) or ready, and
 *           |  when it is as of. A data kind reads the data itself from
 *           |  the processor at `/data`.
 * ------------------------------------------------------------------
 */

import type { SurfaceAnswer } from '@nvx/contracts';
import type { SurfaceProcessor } from '../processor';

/** The state of the data a bound surface draws. */
export interface ViewState {
  status: 'loading' | 'error' | 'ready';
  /** Fetching again (after an event, or Try again) while the last answer is still drawn. */
  fetching: boolean;
  /** What went wrong, in the server's own words, when `status` is `error`. */
  error?: string;
  refresh(): void;
}

export interface KindProps {
  p: SurfaceProcessor;
  interactive: boolean;
  /** The run waits on this answer; false for a question the model only showed (its answer is the next message). */
  waiting?: boolean;
  sending: boolean;
  onAnswer(a: SurfaceAnswer): void;
  onDismiss(): void;
  onAct(actionId: string, registryId: string): void;
  view?: ViewState;
}
