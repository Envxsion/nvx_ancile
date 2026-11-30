/**
 * ------------------------------------------------------------------
 *  Title    |  Stage by part or line
 *  Ref      |  DESIGN.md §17 · RP1a item 6 · docs/repos.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The diff of one file as parts (hunks) with a box on
 *           |  every added or removed line, so a commit can hold just
 *           |  the parts you mean. "Stage part" takes a whole hunk;
 *           |  ticked lines go in with one button. On a staged file
 *           |  the same controls take parts back out.
 *  How      |  Core reads the hunks and builds the patch (GET
 *           |  /repos/:id/hunks, then the stage_patch operation). The
 *           |  digest of the diff you looked at goes back with the
 *           |  choice: if the file changed since, nothing is staged and
 *           |  the diff reloads. A binary file, a deleted file or a
 *           |  diff too large to read has no parts: it shows the plain
 *           |  diff and says it goes in whole.
 * ------------------------------------------------------------------
 */

import { Button, Checkbox } from '@nvx/aperture';
import type { FileHunks, HunkSelection } from '@nvx/contracts';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { Skeleton } from '../ui/primitives';
import { useHunks } from './data';
import type { Run } from './run';

const key = (hunk: number, line: number) => `${hunk}:${line}`;

/** The chosen lines, grouped by hunk the way the stage_patch operation takes them. */
export function selectionOf(picked: ReadonlySet<string>): HunkSelection[] {
  const by = new Map<number, number[]>();
  for (const k of picked) {
    const [h = '', l = ''] = k.split(':');
    const lines = by.get(Number(h)) ?? [];
    lines.push(Number(l));
    by.set(Number(h), lines);
  }
  return [...by]
    .sort(([a], [b]) => a - b)
    .map(([hunk, lines]) => ({ hunk, lines: lines.sort((a, b) => a - b) }));
}

export function HunkPicker({
  repoId,
  path,
  staged,
  run,
  busy,
  fallback,
}: {
  repoId: string;
  path: string;
  staged: boolean;
  run: Run;
  busy: string | null;
  /** The plain diff, for a file that goes in whole. */
  fallback: ReactNode;
}) {
  const q = useHunks(repoId, path, staged);
  const data: FileHunks | undefined = q.data;
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  // A reloaded diff has new indexes: old ticks mean nothing.
  const digest = data?.digest;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the digest is the signal, not a value used inside
  useEffect(() => setPicked(new Set()), [digest, path, staged]);
  const selection = useMemo(() => selectionOf(picked), [picked]);

  if (q.isPending) return <Skeleton lines={3} label="Loading the parts of this file" />;
  if (!data || !data.patchable || data.hunks.length === 0)
    return (
      <>
        {data?.reason ? <p className="mute repo__hint">{data.reason}</p> : null}
        {fallback}
      </>
    );

  const send = async (sel: HunkSelection[]) => {
    const r = await run(
      staged ? 'Unstaging' : 'Staging',
      { op: 'stage_patch', path, selection: sel, digest: data.digest, ...(staged && { unstage: true }) },
      undefined,
    );
    if (r) setPicked(new Set());
  };
  const toggle = (h: number, l: number, on: boolean) =>
    setPicked((p) => {
      const n = new Set(p);
      if (on) n.add(key(h, l));
      else n.delete(key(h, l));
      return n;
    });

  return (
    <div className="repo__hunks">
      {data.hunks.map((h) => {
        const last = h.new_start + Math.max(h.new_count, 1) - 1;
        return (
          <section key={h.index} className="repo__hunk">
            <div className="repo__hunk-head">
              <span className="mute" data-num>
                {h.new_count === 0 ? `After line ${h.new_start}` : `Lines ${h.new_start} to ${last}`}
              </span>
              <Button
                type="button"
                variant="link"
                disabled={!!busy}
                onClick={() => void send([{ hunk: h.index }])}
              >
                {staged ? 'Unstage part' : 'Stage part'}
              </Button>
            </div>
            <ul className="repo__hunk-lines">
              {h.lines.map((l, i) => {
                const n = l.new_no ?? l.old_no;
                return (
                  <li
                    // biome-ignore lint/suspicious/noArrayIndexKey: lines are positional within a hunk
                    key={i}
                    className="repo__hl"
                    data-kind={l.kind}
                  >
                    {l.kind === 'context' ? (
                      <span className="repo__hl-gap" />
                    ) : (
                      <Checkbox
                        checked={picked.has(key(h.index, i))}
                        disabled={h.whole_only}
                        title={
                          h.whole_only
                            ? 'This part ends a file with no final newline: stage it whole.'
                            : undefined
                        }
                        label={`${l.kind === 'add' ? 'Add' : 'Remove'} line ${n}`}
                        onChange={(on) => toggle(h.index, i, on)}
                      />
                    )}
                    <span className="repo__hl-no" data-num>
                      {n}
                    </span>
                    <code className="repo__hl-text">
                      {l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' '}
                      {l.text || ' '}
                    </code>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      {picked.size > 0 ? (
        <div className="repo__acts">
          <Button
            type="button"
            size="sm"
            variant="primary"
            disabled={!!busy}
            onClick={() => void send(selection)}
          >
            {staged ? 'Unstage' : 'Stage'} {picked.size} {picked.size === 1 ? 'line' : 'lines'}
          </Button>
          <Button type="button" size="sm" variant="quiet" onClick={() => setPicked(new Set())}>
            Clear
          </Button>
        </div>
      ) : null}
    </div>
  );
}
