/**
 * ------------------------------------------------------------------
 *  Title    |  Settings > This computer > Recovery
 *  Ref      |  ST1 §5.4, §5.5, §7 (spec ST1) · ST1c
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Two rows of the Recovery section. Last good copy says
 *           |  when a settings document failed to load and which
 *           |  copy took its place, and shows the difference. Safe
 *           |  mode starts the default look with no extensions and no
 *           |  custom CSS, or says that it is on.
 *  How      |  Core's notices (GET /settings/recovery) and this
 *           |  browser's own (settings/lastGood.ts) are listed as
 *           |  they are. Nothing is shown when nothing needed
 *           |  recovering. Safe mode is `?safe=1`, the same address
 *           |  the error screen, the start-up screen and the desktop
 *           |  app's --safe-mode flag use.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { prefLeaves } from '@nvx/contracts/prefs';
import type { RecoveryDiff, RecoveryNotice } from '@nvx/contracts/settings-recovery';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { safeMode } from '../app/userCss';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';
import { DAMAGED_KEY } from '../settings/lastGood';
import { usePrefs } from '../state/prefs';
import '../styles/safe.css';
import { useBisect } from './bisect';
import { leaveSafeMode } from './leave';

const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString(undefined, {
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
      })
    : null;

const text = (v: unknown): string =>
  v === undefined ? 'none' : typeof v === 'string' ? v : JSON.stringify(v);

function Rows({ rows }: { rows: { path: string; damaged?: unknown; kept?: unknown; note?: string }[] }) {
  if (!rows.length)
    return <p className="mute">No setting differs. The file was damaged in some other way.</p>;
  return (
    <ul className="rc-diff" aria-label="What differed">
      <li className="rc-diff__head" data-text="meta" aria-hidden="true">
        <span>Setting</span>
        <span>In the damaged file</span>
        <span>Now</span>
      </li>
      {rows.slice(0, 40).map((r) => (
        <li key={r.path}>
          <code>{r.path}</code>
          {r.note ? (
            <span className="mute" style={{ gridColumn: 'span 2' }}>
              {r.note}
            </span>
          ) : (
            <>
              <span>{text(r.damaged)}</span>
              <span>{text(r.kept)}</span>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

function CoreNotice({ n }: { n: RecoveryNotice }) {
  const [open, setOpen] = useState(false);
  const diff = useQuery({
    queryKey: ['settings', 'recovery', n.scope, 'diff'],
    queryFn: () => api.get<RecoveryDiff>(`/settings/recovery/${encodeURIComponent(n.scope)}/diff`),
    enabled: open,
  });
  const dismiss = useMutation({
    mutationFn: () => api.post(`/settings/recovery/${encodeURIComponent(n.scope)}/dismiss`, {}),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['settings', 'recovery'] }),
  });
  return (
    <div className="rc-card" data-state="bad-file">
      <p>
        <strong>Settings had an error.</strong>{' '}
        {n.copy_at
          ? `Using the copy from ${when(n.copy_at)}.`
          : 'There was no earlier copy, so Core started from the defaults.'}{' '}
        <span className="mute">
          Found {when(n.found_at)}: {n.reason}.
        </span>
      </p>
      {open ? (
        diff.data ? (
          <Rows rows={diff.data.rows} />
        ) : (
          <p className="mute">Reading the difference.</p>
        )
      ) : null}
      <div className="rc-card__actions">
        <Button type="button" variant="quiet" size="sm" onClick={() => setOpen((o) => !o)}>
          {open ? 'Hide the difference' : 'Show the difference'}
        </Button>
        <Button type="button" size="sm" onClick={() => dismiss.mutate()}>
          Got it
        </Button>
      </div>
    </div>
  );
}

/** What this browser's damaged copy held, set against what it holds now. */
function browserRows() {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(DAMAGED_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  let damaged: Record<string, unknown> = {};
  try {
    const v = JSON.parse(raw) as { state?: { prefs?: unknown } };
    damaged = prefLeaves(v?.state?.prefs);
  } catch {
    return [{ path: '(the whole file)', note: 'It could not be read as settings.' }];
  }
  const now = prefLeaves(usePrefs.getState().prefs);
  return [...new Set([...Object.keys(damaged), ...Object.keys(now)])]
    .sort()
    .filter((p) => JSON.stringify(damaged[p]) !== JSON.stringify(now[p]))
    .map((path) => ({ path, damaged: damaged[path], kept: now[path] }));
}

function BrowserNotice() {
  const [gone, setGone] = useState(false);
  const [open, setOpen] = useState(false);
  const rows = gone ? null : browserRows();
  if (!rows) return null;
  return (
    <div className="rc-card" data-state="bad-file">
      <p>
        <strong>This browser's settings had an error.</strong> It is using its last good copy.
      </p>
      {open ? <Rows rows={rows} /> : null}
      <div className="rc-card__actions">
        <Button type="button" variant="quiet" size="sm" onClick={() => setOpen((o) => !o)}>
          {open ? 'Hide the difference' : 'Show the difference'}
        </Button>
        <Button
          type="button"
          size="sm"
          onClick={() => {
            try {
              localStorage.removeItem(DAMAGED_KEY);
            } catch {
              /* nothing kept */
            }
            setGone(true);
          }}
        >
          Got it
        </Button>
      </div>
    </div>
  );
}

export function LastGood() {
  const q = useQuery({
    queryKey: ['settings', 'recovery'],
    queryFn: () => api.get<{ notices: RecoveryNotice[] }>('/settings/recovery'),
    retry: false,
  });
  const notices = q.data?.notices ?? [];
  const browser = browserRows();
  return (
    <div className="rc-stack" style={{ display: 'grid', gap: 10, minWidth: 0 }}>
      {notices.map((n) => (
        <CoreNotice key={n.scope} n={n} />
      ))}
      <BrowserNotice />
      {!notices.length && !browser ? (
        <p className="mute">Nothing has needed recovering. Settings loaded as they were saved.</p>
      ) : null}
    </div>
  );
}

export function SafeMode() {
  const on = safeMode();
  const run = useBisect((s) => s.run);
  return (
    <div className="rc-card" data-state={on ? 'safe-on' : 'safe-off'}>
      {on ? (
        <>
          <p>Safe mode is on in this window. The banner at the top has Find the cause and Leave safe mode.</p>
          <div className="rc-card__actions">
            {!run ? (
              <Button type="button" variant="primary" size="sm" onClick={() => useBisect.getState().start()}>
                Find the cause
              </Button>
            ) : null}
            <Button type="button" size="sm" onClick={leaveSafeMode}>
              Leave safe mode
            </Button>
          </div>
        </>
      ) : (
        <>
          <p>
            Starts again with the default look and layout, no extensions, no custom CSS and no Pro
            customisations. Your notebooks, keys and models stay as they are. Nothing you have set is lost.
          </p>
          <div className="rc-card__actions">
            <Button type="button" variant="quiet" size="sm" onClick={() => location.assign('/?safe=1')}>
              Start in safe mode
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
