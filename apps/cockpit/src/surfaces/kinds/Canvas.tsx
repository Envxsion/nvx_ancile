/**
 * ------------------------------------------------------------------
 *  Title    |  Surface kind: canvas, a live picture on a card
 *  Ref      |  roadmap DI1, GU1 (CMP1b)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Run the page a model wrote (a 3D part you can turn, a
 *           |  simulation, an animation, a small tool) inside the usual
 *           |  surface frame, with the isolation every artifact has.
 *  How      |  The checked spec's page goes to ArtifactFrame as an html
 *           |  artifact: <iframe sandbox="allow-scripts"> on the frame
 *           |  host, an opaque origin, a policy that leaves the network
 *           |  off (a canvas has no switch for it). The frame is mounted
 *           |  when the card first comes near the screen, so a thread
 *           |  with three of them does not start three at once. A
 *           |  small icon opens the same page in the artifact panel
 *           |  ("Open larger", with its code, copy and download). A
 *           |  copy or download the page asks for waits in the same
 *           |  bar the panel uses. A runtime error the page reports is
 *           |  said under it; a page that fails its checks never gets
 *           |  here (the host draws the failed-surface state).
 *  Note     |  Nothing on the card is the model's own words except the
 *           |  title and note, drawn as text. The page can reach
 *           |  nothing of the Cockpit or Core.
 * ------------------------------------------------------------------
 */

import { IconButton } from '@nvx/aperture';
import { CANVAS_LIMITS, type CanvasSpec, type Surface } from '@nvx/contracts';
import { useEffect, useRef, useState } from 'react';
import { ArtifactFrame, type ArtifactOffer } from '../../artifacts/ArtifactFrame';
import { Offers } from '../../artifacts/Offers';
import { openArtifact } from '../../artifacts/store';
import { Icon } from '../../ui/Icon';

/** True once the element has come within a screen's reach (always, where the browser cannot say). */
function useNear(ref: React.RefObject<Element | null>): boolean {
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const el = ref.current;
    if (near || !el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true);
          io.disconnect();
        }
      },
      { rootMargin: '400px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [near, ref]);
  return near;
}

export function Canvas({ surface, spec }: { surface: Pick<Surface, 'id' | 'thread_id'>; spec: CanvasSpec }) {
  const stage = useRef<HTMLDivElement>(null);
  const near = useNear(stage);
  const [error, setError] = useState<string | null>(null);
  const [offers, setOffers] = useState<ArtifactOffer[]>([]);
  const height = spec.height ?? CANVAS_LIMITS.heightDefault;

  const openLarger = () =>
    openArtifact({
      threadId: surface.thread_id,
      messageId: null,
      artifact: {
        key: `canvas-${surface.id}`,
        type: 'html',
        title: spec.title,
        language: 'html',
        content: spec.html,
        complete: true,
        start: 0,
        end: 0,
      },
    });

  return (
    <div className="cv">
      <div className="cv__head">
        <h3 className="cv__title" dir="auto">
          {spec.title}
        </h3>
        {/* An icon, no new words; its name is the tooltip and the label (no tooltip provider is needed in a card). */}
        <IconButton type="button" size="sm" label="Open larger" onClick={openLarger}>
          <Icon name="expand" size={14} />
        </IconButton>
      </div>
      <div ref={stage} className="cv__stage" style={{ height }} data-state={near ? 'live' : 'waiting'}>
        {near ? (
          <ArtifactFrame
            type="html"
            content={spec.html}
            title={spec.title}
            allowNetwork={false}
            onOffer={(o) => setOffers((l) => [...l, o].slice(-5))}
            onError={setError}
            className="cv__frame"
          />
        ) : null}
      </div>
      {error ? (
        <p className="cv__error" role="status">
          <Icon name="warn" size={13} />
          <span>The canvas reported an error: {error.slice(0, 200)}</span>
        </p>
      ) : null}
      <Offers offers={offers} onDone={(i) => setOffers((l) => l.filter((_, k) => k !== i))} />
      {spec.note ? <p className="cv__note">{spec.note}</p> : null}
    </div>
  );
}
