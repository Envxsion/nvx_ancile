/**
 * ------------------------------------------------------------------
 *  Title    |  Settings › This computer › Desktop › Follow a checkout
 *  Ref      |  BA1 · settings registry computer.followCheckout ·
 *           |  contracts/follow.ts · docs/desktop.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Run a local nvx_ancile checkout in the desktop app, so
 *           |  new work on the integration branch shows up after a
 *           |  restart with no new installer: a switch, the checkout's
 *           |  folder, what runs now and what was rebuilt, and one
 *           |  button that restarts the app on the latest checkout.
 *  How      |  FollowCheckoutView draws everything from plain data (a
 *           |  test draws it with fixtures); FollowCheckout reads
 *           |  GET /system/desktop/follow and saves with PUT. Core
 *           |  checks the folder at once (it must be a git checkout of
 *           |  nvx_ancile) and its words are shown under the field.
 *           |  The restart is the desktop command follow.restart: the
 *           |  shell asks first when a run would be cut off, then
 *           |  rebuilds what is older than its sources before the
 *           |  window comes back. A read that fails says so, with Try
 *           |  again. The panel is its own chunk
 *           |  (settings/panels/follow.tsx).
 *  Note     |  Quiet by default (QU1): while the setting is off and
 *           |  nothing was reported, a switch and a folder field are
 *           |  all there is. A build that failed shows the end of its
 *           |  output once, with how to switch back. Violet is not
 *           |  used: this is neither focus nor live state.
 * ------------------------------------------------------------------
 */

import { Button, Input, Switch } from '@nvx/aperture';
import type { FollowState } from '@nvx/contracts';
import { useState } from 'react';
import { ApiCallError } from '../lib/api';
import { notify } from '../state/notify';
import { Skeleton } from '../ui/primitives';
import { command } from './api';
import {
  pendingOf,
  rebuiltLine,
  restartWords,
  runningLine,
  saveFollow,
  UPDATES_PAUSED,
  useFollow,
} from './follow';
import '../styles/follow.css';

/** What Core said when it refused a folder, in its own words. */
export interface Refused {
  title: string;
  hint: string;
}

export interface FollowCheckoutViewProps {
  state: FollowState;
  /** What is typed in the folder field, or null while it shows the saved folder. */
  typed: string | null;
  refused: Refused | null;
  busy?: boolean;
  onType?: (path: string) => void;
  onSwitch?: (on: boolean) => void;
  onSaveFolder?: () => void;
  onRestart?: () => void;
}

export function FollowCheckoutView({
  state,
  typed,
  refused,
  busy = false,
  onType,
  onSwitch,
  onSaveFolder,
  onRestart,
}: FollowCheckoutViewProps) {
  const status = state.status;
  const shown = typed ?? state.path;
  const edited = typed !== null && typed.trim() !== state.path;
  const restart = restartWords(pendingOf(state));
  const running = runningLine(status);
  const rebuilt = status ? rebuiltLine(status.steps) : null;
  const problem = status?.problem ?? null;
  return (
    <div className="follow">
      <div className="follow__row">
        <span>Follow a checkout</span>
        <Switch
          label="Follow a checkout"
          checked={state.enabled}
          onChange={(on) => onSwitch?.(on)}
          disabled={busy}
        />
      </div>

      <div className="follow__field">
        <label htmlFor="follow-path">Checkout folder</label>
        <div className="follow__path">
          <Input
            id="follow-path"
            mono
            value={shown}
            invalid={!!refused}
            aria-describedby={refused ? 'follow-refused' : undefined}
            placeholder="The full path of your nvx_ancile folder"
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => onType?.(e.target.value)}
            onKeyDown={(e) => {
              // Not while a save is on its way: a second Enter sent the folder twice (29 Nov).
              if (e.key === 'Enter' && edited && !busy) onSaveFolder?.();
            }}
          />
          {edited ? (
            <Button type="button" size="sm" disabled={busy} onClick={() => onSaveFolder?.()}>
              Use this folder
            </Button>
          ) : null}
        </div>
        {refused ? (
          <p id="follow-refused" className="follow__refused" role="alert">
            <strong>{refused.title}.</strong> {refused.hint}
          </p>
        ) : null}
      </div>

      {running || rebuilt ? (
        <div className="follow__state" role="status">
          {running ? <p>{running}</p> : null}
          {rebuilt ? <p className="mute">{rebuilt}</p> : null}
          <p className="mute">{UPDATES_PAUSED}</p>
        </div>
      ) : null}

      {problem && status?.mode !== 'following' ? (
        <div className="follow__problem" role="alert" data-mode={status?.mode}>
          <p>
            <strong>{problem.title}.</strong> {problem.hint}
          </p>
          {problem.tail.length > 0 ? (
            // Read only, so it can be reached with the keyboard, scrolled and copied from.
            <textarea
              className="follow__tail"
              readOnly
              spellCheck={false}
              rows={Math.min(problem.tail.length, 10)}
              aria-label="The end of the build's output"
              value={problem.tail.join('\n')}
            />
          ) : null}
        </div>
      ) : null}

      {restart ? (
        <div className="follow__actions">
          <Button type="button" size="sm" disabled={busy || edited} onClick={() => onRestart?.()}>
            {restart}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** What Core said, or a plain line when it never answered. */
function refusal(err: unknown): Refused {
  if (err instanceof ApiCallError) return { title: err.body.error.title, hint: err.body.error.hint };
  return {
    title: 'The setting was not saved',
    hint: 'Check that NVX Ancile is running, then try again.',
  };
}

export function FollowCheckout() {
  const q = useFollow();
  const [typed, setTyped] = useState<string | null>(null);
  const [refused, setRefused] = useState<Refused | null>(null);
  const [busy, setBusy] = useState(false);
  if (!q.data)
    // A read that failed says so and offers another go: it showed Loading for good (29 Nov).
    return q.isError ? (
      <div className="follow" role="alert">
        <p className="follow__unread">
          This setting could not be read. Check that NVX Ancile is running, then try again.
        </p>
        <div className="follow__actions">
          <Button type="button" size="sm" onClick={() => void q.refetch()}>
            Try again
          </Button>
        </div>
      </div>
    ) : (
      <Skeleton lines={2} label="Loading" />
    );
  const state = q.data;

  const save = async (patch: Parameters<typeof saveFollow>[0], done?: () => void) => {
    setBusy(true);
    try {
      await saveFollow(patch);
      setRefused(null);
      done?.();
    } catch (err) {
      setRefused(refusal(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <FollowCheckoutView
      state={state}
      typed={typed}
      refused={refused}
      busy={busy}
      onType={(p) => {
        setTyped(p);
        setRefused(null);
      }}
      // Turning it on with a folder typed but not yet used saves both at once: one step, not two.
      onSwitch={(on) =>
        void save(on ? { enabled: true, path: (typed ?? state.path).trim() } : { enabled: false }, () =>
          setTyped(null),
        )
      }
      onSaveFolder={() => void save({ path: (typed ?? '').trim() }, () => setTyped(null))}
      onRestart={() => {
        void command('follow.restart')
          .then(() =>
            notify({
              level: 'info',
              title: 'Restarting NVX Ancile',
              body: 'It rebuilds what changed first, so this can take a few minutes. The start-up screen shows each step.',
            }),
          )
          .catch((err) => {
            const r = refusal(err);
            notify({ level: 'error', title: 'Could not restart', body: r.hint });
          });
      }}
    />
  );
}
