/**
 * ------------------------------------------------------------------
 *  Title    |  Safe mode banner
 *  Ref      |  ST1 §5.5, §7 (spec ST1) · ST1c
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  While safe mode is on, say so plainly and offer the
 *           |  two things that matter: find the cause, and leave.
 *           |  While "Find the cause" runs, it asks one question at a
 *           |  time ("Fine now" or "Still broken") and ends with one
 *           |  sentence about what it found.
 *  How      |  A row of its own in the shell grid (AppShell), so it
 *           |  covers nothing. It reads the run in safe/bisect.ts.
 *  Note     |  Loaded only in safe mode.
 * ------------------------------------------------------------------
 */

import { Button, buttonClass } from '@nvx/aperture';
import type { Recovery } from '@nvx/contracts/recovery';
import { type BisectState, bisectOn } from '@nvx/contracts/settings-recovery';
import { useState } from 'react';
import { queryClient } from '../lib/query';
import { RECOVERY_KEY } from '../lib/recovery';
import { settingsPath } from '../lib/settingsAt';
import { applyLeaf } from '../settings/undo';
import { notify } from '../state/notify';
import { Icon } from '../ui/Icon';
import '../styles/safe.css';
import { useBisect } from './bisect';
import { leaveSafeMode } from './leave';

const stepsLeft = (r: BisectState) => Math.max(1, Math.ceil(Math.log2(Math.max(2, r.suspects.length))));

/** The suspects switched on for this step that were not already cleared, in words. */
function newlyOn(r: BisectState): string {
  const cleared = new Set(r.cleared);
  const names = r.all.filter((s) => bisectOn(r).has(s.id) && !cleared.has(s.id)).map((s) => s.label);
  if (names.length <= 2) return names.join(' and ');
  return `${names[0]}, ${names[1]} and ${names.length - 2} more`;
}

/** What was found, as one sentence. */
function sentence(r: BisectState): string {
  if (r.found) return `Found it: ${r.found.label}.`;
  return 'Nothing in your settings, extensions or custom CSS explains it.';
}

export function SafeBanner() {
  const run = useBisect((s) => s.run);
  const held = useBisect((s) => s.held);
  const [kept, setKept] = useState(false);
  // DR1: Core's own safe mode (started after two crashes) also has engines and automations off.
  const coreSafe = queryClient.getQueryData<Recovery>(RECOVERY_KEY)?.safe_mode.active === true;

  const copyFound = () => {
    const text = run ? `${sentence(run)} Safe mode, ${run.steps} steps.` : '';
    void navigator.clipboard
      ?.writeText(text)
      .then(() => notify({ level: 'success', title: 'Copied', body: 'Paste it into your report.' }))
      .catch(() =>
        notify({ level: 'error', title: 'Could not copy', body: 'Select the text and copy it yourself.' }),
      );
  };

  if (run?.found || run?.none) {
    const f = run.found;
    const change = f ? held[f.id] : undefined;
    return (
      <div className="safe-banner" role="status" data-state="found">
        <Icon name="shield" size={14} />
        <span className="safe-banner__text">{sentence(run)}</span>
        <span className="safe-banner__actions">
          {change && !kept ? (
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => {
                applyLeaf(change.path, change.from, {
                  via: 'safe mode',
                  author: { kind: 'automatic', name: 'Safe mode' },
                });
                setKept(true);
              }}
            >
              Put it back how it was
            </Button>
          ) : null}
          {f?.kind === 'css' ? (
            <a
              className={buttonClass({ variant: 'quiet', size: 'sm' })}
              href={settingsPath('look', 'customCss')}
            >
              Open custom CSS
            </a>
          ) : null}
          <Button type="button" variant="quiet" size="sm" onClick={copyFound}>
            Copy what was found
          </Button>
          <Button type="button" size="sm" onClick={leaveSafeMode}>
            Leave safe mode
          </Button>
        </span>
      </div>
    );
  }

  if (run) {
    return (
      <div className="safe-banner" role="status" data-state="step">
        <Icon name="shield" size={14} />
        <span className="safe-banner__text">
          <strong>
            Step {run.steps + 1} of about {run.steps + stepsLeft(run)}.
          </strong>{' '}
          Turned back on: {newlyOn(run)}. Is it fine now?
        </span>
        <span className="safe-banner__actions">
          <Button type="button" variant="quiet" size="sm" onClick={() => useBisect.getState().answer('fine')}>
            Fine now
          </Button>
          <Button
            type="button"
            variant="quiet"
            size="sm"
            onClick={() => useBisect.getState().answer('broken')}
          >
            Still broken
          </Button>
          <Button type="button" size="sm" onClick={() => useBisect.getState().stop()}>
            Stop
          </Button>
        </span>
      </div>
    );
  }

  return (
    <div className="safe-banner" role="status" data-state="safe">
      <Icon name="shield" size={14} />
      <span className="safe-banner__text">
        <strong>Safe mode:</strong> your look, extensions and custom CSS are off.
        {coreSafe ? ' Engines and automations are off too.' : ''}
      </span>
      <span className="safe-banner__actions">
        <Button type="button" variant="primary" size="sm" onClick={() => useBisect.getState().start()}>
          Find the cause
        </Button>
        <Button type="button" size="sm" onClick={leaveSafeMode}>
          Leave safe mode
        </Button>
      </span>
    </div>
  );
}
