/**
 * ------------------------------------------------------------------
 *  Title    |  Live previews in Settings
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Two small samples drawn with the real tokens and the
 *           |  thread's own classes, so a change to the reading text
 *           |  or the accent can be seen without leaving Settings.
 *  How      |  They show only where they are asked for: the sample
 *           |  answer inside Reading and writing › Answers once that
 *           |  section is open, the accent at work beside the swatches.
 * ------------------------------------------------------------------
 */

import { buttonClass } from '@nvx/aperture';
import { CodeBlock } from '../../thread/Code';

const PREVIEW_CODE = ['total = sum(entries) - duplicates', 'print(total)  # 1240'].join('\n');

/** A short answer, so every Text control above it changes something you can see. */
export function ReadingPreview() {
  return (
    <div className="reading-preview st-preview" aria-label="Preview of an answer" role="group" inert>
      <div className="msg" data-role="assistant">
        <div className="msg__body">
          <div className="md">
            <p>
              Your sources agree on the date, but the second report counts the late entries twice. The figure
              that holds up is <strong>1,240</strong>, not 1,310.
            </p>
            <p>Line spacing and width change how long lines feel to read; code keeps its own size.</p>
          </div>
          <CodeBlock code={PREVIEW_CODE} lang="python" clamp={0} />
        </div>
      </div>
    </div>
  );
}

/** The accent at work, live: what --signal is for and nothing else. */
export function AccentPreview() {
  return (
    <div className="accent-preview" aria-hidden="true">
      <span className={buttonClass({ variant: 'primary', size: 'sm' }, 'accent-preview__btn')}>
        Start node
      </span>
      <span className={buttonClass({ size: 'sm' }, 'accent-preview__focus')}>Focused</span>
      <span className="accent-preview__live">
        <span className="accent-preview__dot" />
        Live
      </span>
    </div>
  );
}
