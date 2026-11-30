/**
 * ------------------------------------------------------------------
 *  Title    |  Start anyway notice
 *  Ref      |  docs/errors.md (guard.memory_critical) · 0.2.0 rows C2, QF14
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Above the composer when your turn was refused because
 *           |  memory is very low: one button to allow it and send once.
 *  How      |  "Start anyway" posts /guard/start-anyway, clears the row,
 *           |  then sends the same message once. A second refusal puts
 *           |  the row back; nothing loops and nothing resends by itself.
 * ------------------------------------------------------------------
 */

import { Button, IconButton } from '@nvx/aperture';
import { useState } from 'react';
import { startAnyway } from '../compute/guard';
import { Icon } from '../ui/Icon';
import { clearStartAnyway, markStartAnyway, useStartAnywayStore } from './start-anyway-store';
import { RANK } from './track';
import { TrackItem } from './trackStore';
import '../styles/cclive.css';

export function StartAnywayNotice({ threadId }: { threadId: string }) {
  const ask = useStartAnywayStore((s) => s.byThread[threadId]);
  const [busy, setBusy] = useState(false);
  if (!ask) return <TrackItem id="start-anyway" n={null} />;
  const body = (
    <div className="cc-notice" data-kind="memory_critical" role="alert">
      <Icon name="warn" size={14} className="cc-notice__icon" />
      <div className="cc-notice__text">
        <p>
          <strong>Memory is very low.</strong> Close other programs, or start this turn anyway. Nothing was
          started.
        </p>
      </div>
      <div className="cc-notice__acts">
        <Button
          type="button"
          variant="primary"
          size="sm"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            clearStartAnyway(threadId);
            void startAnyway()
              .then(() => ask.again())
              .catch(() => markStartAnyway(threadId, ask.again))
              .finally(() => setBusy(false));
          }}
        >
          Start anyway
        </Button>
        <IconButton type="button" size="xs" label="Dismiss" onClick={() => clearStartAnyway(threadId)}>
          <Icon name="close" size={11} />
        </IconButton>
      </div>
    </div>
  );
  // The turn was refused until you say yes: a blocker.
  return (
    <TrackItem
      id="start-anyway"
      n={{
        tier: 'blocker',
        rank: RANK.startAnyway,
        icon: 'warn',
        label: 'Memory is very low',
        tone: 'fail',
        body,
      }}
    />
  );
}
