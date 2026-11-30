/**
 * ------------------------------------------------------------------
 *  Title    |  A tour card's contents
 *  Ref      |  H4 (spec W1-H4) section 2 (cards)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What a tour card says and offers: one short sentence,
 *           |  an optional clip, "Do it for me", "Skip" and "Stop
 *           |  the tour". Drawn apart from the engine so the gallery
 *           |  can show every state without running a tour.
 *  How      |  Plain props in, callbacks out. The clip slot plays a
 *           |  muted, captioned clip, or shows its still frame under
 *           |  Reduced motion (and while there is no video yet: a
 *           |  quiet placeholder). The caption is always there.
 *  Note     |  TODO(phase-6): H4 clips. Real clips come later; the
 *           |  slot is shipped with a placeholder still.
 * ------------------------------------------------------------------
 */

import { Button, IconButton } from '@nvx/aperture';
import { Icon } from '../ui/Icon';
import type { TourClip } from './tourTypes';

export interface TourCardProps {
  tourTitle: string;
  index: number;
  total: number;
  title: string;
  body: string;
  clip?: TourClip | undefined;
  /** Reduced motion: a clip shows its still frame instead of playing. */
  reduced?: boolean;
  /** The step waits for the person to do something: the button reads Skip, not Next. */
  waits: boolean;
  last: boolean;
  /** The step's registry action can be run for the person. */
  canDo: boolean;
  /** The target is not on this screen: say why in the card. */
  missing?: string | undefined;
  /** 30 seconds without a move: say it is fine to carry on. */
  idle?: boolean;
  /** The person has not said how well they know the app; a tour with branches asks once, here. */
  ask?: ((e: 'beginner' | 'experienced') => void) | undefined;
  onDo?: () => void;
  onNext: () => void;
  onBack?: (() => void) | undefined;
  onStop: () => void;
}

function Clip({ clip, reduced }: { clip: TourClip; reduced: boolean }) {
  const play = !!clip.src && !reduced;
  return (
    <figure className="tour__clip" data-play={play || undefined}>
      {play ? (
        // the caption is the figcaption below; the clip has no speech
        <video src={clip.src} muted loop autoPlay playsInline poster={clip.still} />
      ) : clip.still ? (
        <img src={clip.still} alt="" />
      ) : (
        <div className="tour__clip-still" aria-hidden="true" />
      )}
      <figcaption data-text="meta">{clip.caption}</figcaption>
    </figure>
  );
}

export function TourCardBody(p: TourCardProps) {
  return (
    <>
      <div className="tour__meta">
        <span className="tour__name">{p.tourTitle}</span>
        <span className="tour__dots" role="img" aria-label={`Step ${p.index + 1} of ${p.total}`}>
          {Array.from({ length: p.total }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: dots are positions, not data
            <i key={i} data-on={i <= p.index || undefined} />
          ))}
        </span>
      </div>
      <h2 id="tour-title" className="tour__title">
        {p.title}
      </h2>
      <p className="tour__body">{p.body}</p>
      {p.clip ? <Clip clip={p.clip} reduced={!!p.reduced} /> : null}
      {p.missing ? (
        <p className="tour__missing" role="status">
          {p.missing}
        </p>
      ) : p.idle ? (
        <p className="tour__missing" role="status">
          Still here when you are. Skip this step to carry on.
        </p>
      ) : null}
      {p.ask ? (
        <p className="tour__ask">
          <span>How well do you know NVX Ancile?</span>
          <Button type="button" variant="link" onClick={() => p.ask?.('beginner')}>
            I am new to it
          </Button>
          <Button type="button" variant="link" onClick={() => p.ask?.('experienced')}>
            I know my way around
          </Button>
        </p>
      ) : null}
      <div className="tour__actions">
        <Button type="button" variant="quiet" size="sm" onClick={p.onStop}>
          Stop the tour
        </Button>
        <span className="tour__spacer" />
        {p.index > 0 && p.onBack ? (
          <IconButton type="button" size="sm" label="Previous step" onClick={p.onBack}>
            <Icon name="chevronLeft" size={14} />
          </IconButton>
        ) : null}
        {p.canDo ? (
          <Button type="button" variant="quiet" size="sm" onClick={p.onDo}>
            Do it for me
          </Button>
        ) : null}
        <Button type="button" variant="primary" size="sm" onClick={p.onNext}>
          {p.last && !p.waits ? 'Done' : p.waits ? 'Skip' : 'Next'}
        </Button>
      </div>
    </>
  );
}

/** The quiet note that stands in while an approval is waiting: the gate wins, and the tour resumes after. */
export function TourPausedNote() {
  return (
    <p className="tour__paused" role="status" data-text="meta">
      Tour paused while an approval is waiting.
    </p>
  );
}
