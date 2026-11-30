/**
 * ------------------------------------------------------------------
 *  Title    |  The diagram block in an answer
 *  Ref      |  roadmap DI1 · packages/contracts/src/diagram.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Where an answer holds a fenced block called
 *           |  ancile-diagram, draw the diagram its id names, with
 *           |  the viewer, and keep the nudges a person makes.
 *  How      |  The block's body is an id (dg_ and sixteen characters).
 *           |  While the id is still being written there is nothing to
 *           |  ask for, so a quiet placeholder of the diagram's size
 *           |  holds the place. The diagram is read once from Core, run
 *           |  through the same checker Core ran (a stored diagram is
 *           |  never drawn unchecked: one that fails shows what is
 *           |  wrong in words), and drawn. A nudge is kept on Core.
 *           |  OwnDiagram is the same viewer for what Ancile draws
 *           |  from its own data (a flow, a run's model chain), whose
 *           |  nudges stay on this computer.
 *  Note     |  Loaded the first time an answer has such a block
 *           |  (thread/Code.tsx). Nothing in a diagram is run.
 * ------------------------------------------------------------------
 */

import {
  checkDiagram,
  type Diagram,
  type DiagramNudges,
  type DiagramSpec,
  diagramIdOf,
} from '@nvx/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useAnswer } from '../lib/threadContext';
import { notify } from '../state/notify';
import { diagramKeys, getDiagram, saveNudges } from './api';
import { DiagramView } from './DiagramView';
import { readNudges, writeNudges } from './nudges';

/** What a diagram that did not pass its checks says, in the viewer's place. */
export function DiagramProblems({
  problems,
  more = 0,
}: {
  problems: readonly { message: string }[];
  more?: number;
}) {
  return (
    <figure className="dgm" data-state="failed">
      <figcaption className="dgm__note" role="alert">
        This diagram did not pass its checks, so it is not drawn. Ask for it again.
      </figcaption>
      <ul className="dgm__problems">
        {problems.map((p) => (
          <li key={p.message}>{p.message}</li>
        ))}
        {more ? <li>{`and ${more} more`}</li> : null}
      </ul>
    </figure>
  );
}

/** A diagram that could not be read: gone with its thread, or Core is not answering. */
export function DiagramGone({ onRetry }: { onRetry: () => void }) {
  return (
    <figure className="dgm" data-state="failed">
      <p className="dgm__note" role="alert">
        This diagram is not available. It may have been deleted with its thread, or Core is not answering.{' '}
        <button type="button" className="dgm__btn dgm__btn--word" onClick={onRetry}>
          Try again
        </button>
      </p>
    </figure>
  );
}

/** The place a diagram will be, so nothing below it jumps when it arrives. */
export function DiagramPlaceholder({ note }: { note: string }) {
  return (
    <figure className="dgm" data-state="loading" aria-busy="true">
      <p className="dgm__note mute">{note}</p>
      <div style={{ height: 180 }} />
    </figure>
  );
}

export function DiagramBlock({ body }: { body: string }) {
  const id = diagramIdOf(body);
  const answer = useAnswer();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: diagramKeys.one(id ?? 'none'),
    enabled: Boolean(id),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
    queryFn: () => getDiagram(id as string),
  });
  const checked = useMemo(() => (q.data ? checkDiagram(q.data.spec) : null), [q.data]);

  if (!id)
    return answer?.streaming ? (
      <DiagramPlaceholder note="Drawing the diagram" />
    ) : (
      <DiagramProblems problems={[{ message: 'This block does not name a diagram.' }]} />
    );
  if (q.isPending) return <DiagramPlaceholder note="Drawing the diagram" />;
  if (q.isError || !q.data || !checked) return <DiagramGone onRetry={() => void q.refetch()} />;
  if (!checked.ok) return <DiagramProblems problems={checked.problems} more={checked.more} />;
  return (
    <DiagramView
      spec={checked.spec}
      nudges={q.data.nudges}
      onNudges={(n) => {
        // What the person sees is the truth: the cache takes their last move at once, so a slower answer to an
        // earlier save can never put an older one back.
        qc.setQueryData(diagramKeys.one(id), (d: Diagram | undefined) => d && { ...d, nudges: n });
        void saveNudges(id, n).catch(() =>
          notify({
            level: 'warn',
            title: 'Could not keep where you moved that',
            body: 'It stays as you left it until you leave this page. Try moving it again.',
          }),
        );
      }}
    />
  );
}

/** A diagram Ancile drew from its own data: nudges are kept on this computer under `nudgeKey`. */
export function OwnDiagram({
  nudgeKey,
  spec,
  live,
}: {
  nudgeKey: string;
  spec: DiagramSpec;
  live?: ReadonlySet<string> | undefined;
}) {
  const [nudges, setNudges] = useState<DiagramNudges>(() => readNudges(nudgeKey));
  return (
    <DiagramView
      spec={spec}
      nudges={nudges}
      live={live}
      onNudges={(n) => {
        setNudges(n);
        writeNudges(nudgeKey, n);
      }}
    />
  );
}
