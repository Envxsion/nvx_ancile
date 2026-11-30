/**
 * ------------------------------------------------------------------
 *  Title    |  Compare branches
 *  Ref      |  DESIGN.md §17 · RP1a item 5 · docs/repos.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Two branches side by side: how many commits each has
 *           |  that the other lacks, and the files the second one
 *           |  changed since it left the first.
 *  How      |  Core's compare (GET /repos/:id/compare), read when both
 *           |  are chosen. Read only: nothing is checked out.
 * ------------------------------------------------------------------
 */

import { Button, Dialog, Select } from '@nvx/aperture';
import { useEffect, useState } from 'react';
import { useLayer } from '../keys/dispatch';
import { relative } from '../lib/format';
import { Skeleton } from '../ui/primitives';
import { useCompare, useRepoBranches } from './data';

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const LETTER: Record<string, string> = {
  A: 'Added',
  M: 'Changed',
  D: 'Deleted',
  R: 'Renamed',
  C: 'Copied',
  T: 'Type changed',
};

export function CompareDialog({
  repoId,
  current,
  open,
  onClose,
}: {
  repoId: string;
  current: string | null;
  open: boolean;
  onClose: () => void;
}) {
  useLayer(open);
  const branches = useRepoBranches(repoId, open);
  const [base, setBase] = useState('');
  const [head, setHead] = useState('');
  useEffect(() => {
    if (open) setBase((b) => b || current || '');
    else {
      setBase('');
      setHead('');
    }
  }, [open, current]);
  const names = (branches.data ?? []).map((b) => b.name);
  const result = useCompare(repoId, open ? base : null, open ? head : null);
  const r = result.data;

  const pick = (label: string, value: string, set: (v: string) => void) => (
    <label className="repo__compare-pick">
      <span className="mute">{label}</span>
      <Select size="sm" value={value} aria-label={label} onChange={(e) => set(e.target.value)}>
        <option value="">Choose a branch</option>
        {names.map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </Select>
    </label>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Compare branches"
      description="See what one branch has that the other does not. Nothing changes."
      size="lg"
      footer={
        <Button type="button" variant="quiet" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="repo__compare">
        <div className="repo__compare-picks">
          {pick('From', base, setBase)}
          {pick('To', head, setHead)}
        </div>
        {base && head && base === head ? <p className="mute">Choose two different branches.</p> : null}
        {result.isPending && base && head && base !== head ? <Skeleton lines={3} label="Comparing" /> : null}
        {result.isError ? (
          <p className="repo__warn">One of those branches could not be read. Fetch and try again.</p>
        ) : null}
        {r ? (
          <>
            <p role="status">
              <strong>{r.head}</strong> is {plural(r.ahead, 'commit')} ahead of and{' '}
              {plural(r.behind, 'commit')} behind <strong>{r.base}</strong>.
            </p>
            {r.commits_ahead.length > 0 ? (
              <section>
                <h4 className="repo__h4">
                  In {r.head}, not in {r.base}
                </h4>
                <ul className="repo__log">
                  {r.commits_ahead.slice(0, 20).map((c) => (
                    <li key={c.sha}>
                      <code>{c.short}</code>
                      <span className="repo__subject" title={c.subject}>
                        {c.subject}
                      </span>
                      <span className="mute" data-num>
                        {relative(c.at)}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            {r.commits_behind.length > 0 ? (
              <section>
                <h4 className="repo__h4">
                  In {r.base}, not in {r.head}
                </h4>
                <ul className="repo__log">
                  {r.commits_behind.slice(0, 20).map((c) => (
                    <li key={c.sha}>
                      <code>{c.short}</code>
                      <span className="repo__subject" title={c.subject}>
                        {c.subject}
                      </span>
                      <span className="mute" data-num>
                        {relative(c.at)}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            {r.files.length > 0 ? (
              <section>
                <h4 className="repo__h4">
                  Files changed in {r.head} <span className="mute">{r.files.length}</span>
                </h4>
                <ul className="repo__files repo__compare-files">
                  {r.files.map((f) => (
                    <li key={`${f.status}:${f.path}`} className="repo__cmp-file">
                      <span
                        className="repo__letter"
                        data-kind={f.status}
                        title={LETTER[f.status] ?? f.status}
                      >
                        {f.status}
                      </span>
                      <code title={f.from ? `${f.from} → ${f.path}` : f.path}>{f.path}</code>
                      <span className="mute" data-num>
                        {f.additions === null ? 'binary' : `+${f.additions} −${f.deletions ?? 0}`}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : (
              <p className="mute">No file differences.</p>
            )}
            {r.truncated ? (
              <p className="mute">Only the first part is shown. The branches differ by more.</p>
            ) : null}
          </>
        ) : null}
      </div>
    </Dialog>
  );
}
