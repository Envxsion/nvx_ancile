/**
 * ------------------------------------------------------------------
 *  Title    |  An artifact in a browser window of its own
 *  Ref      |  docs/artifacts.md (Windows)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What `/artifact/popout?h=<nonce>` shows: one artifact
 *           |  filling the window, with the same preview, code,
 *           |  versions, network switch and offers it has in the app.
 *  How      |  The artifact is read from the handoff the app left in
 *           |  localStorage (artifacts/winPopout.ts). Nothing else of
 *           |  the app is drawn: no sidebar, no status bar. A handoff
 *           |  that is not there says so and how to get another.
 *  Note     |  The sandboxed frame is the same one the app uses, with
 *           |  the same flags; nothing about its isolation changes.
 * ------------------------------------------------------------------
 */

import { useRouterState } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { ArtifactTools, ArtifactView, useArtifactData, useArtifactSub } from '../artifacts/ArtifactView';
import { TYPE_ICON } from '../artifacts/meta';
import { readHandoff } from '../artifacts/winPopout';
import { Icon } from '../ui/Icon';
import { EmptyState } from '../ui/primitives';

/** The route: the handoff's nonce comes from the address. */
export function ArtifactPopoutRoute() {
  const search = useRouterState({ select: (s) => s.location.search }) as { h?: string };
  return <ArtifactPopout {...(search.h ? { handoff: search.h } : {})} />;
}

export function ArtifactPopout({ handoff }: { handoff?: string }) {
  const first = useMemo(() => readHandoff(handoff), [handoff]);
  const [version, setVersion] = useState<number | null>(first?.version ?? null);
  if (!first)
    return (
      <main id="main" className="art-popout art-popout--empty" tabIndex={-1}>
        <EmptyState
          icon="search"
          title="This artifact is not here any more"
          body="A pop-out window keeps its artifact for a day. Open the artifact again from its thread and pop it out again."
        />
      </main>
    );
  return <Popped open={{ ...first, version }} onPick={setVersion} />;
}

function Popped({
  open,
  onPick,
}: {
  open: NonNullable<ReturnType<typeof readHandoff>>;
  onPick: (v: number | null) => void;
}) {
  const { current } = useArtifactData(open);
  const sub = useArtifactSub(open);
  const title = current?.title ?? open.artifact.title;
  return (
    <main id="main" className="art-popout" tabIndex={-1} aria-label={`Artifact: ${title}`}>
      <div className="artifact-panel art-popout__frame">
        <header className="artifact-panel__head">
          <span className="artifact-panel__tile" aria-hidden="true">
            <Icon name={TYPE_ICON[open.artifact.type]} size={15} />
          </span>
          <div className="artifact-panel__titles">
            <h1 className="artifact-panel__title" dir="auto">
              {title}
            </h1>
            <p className="artifact-panel__sub">{sub}</p>
          </div>
          <ArtifactTools open={open} />
        </header>
        <ArtifactView open={open} onPick={onPick} />
      </div>
    </main>
  );
}
