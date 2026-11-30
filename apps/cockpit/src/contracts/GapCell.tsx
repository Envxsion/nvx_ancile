/**
 * ------------------------------------------------------------------
 *  Title    |  The test, drawn as a failure
 *  Ref      |  UR3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Show what the gallery says when a contract declares a
 *           |  state nobody drew: "Not drawn: ANSI art", a cross, and
 *           |  "The contract declares it; the gallery has no drawing.
 *           |  The build fails." Beside it, the cell once it is drawn.
 *  How      |  Worked out by checkContract on a planted contract, so
 *           |  the picture is the check's real answer, not a mock.
 * ------------------------------------------------------------------
 */

import { Icon } from '../ui/Icon';
import '../styles/contractCard.css';

export function GapCell({ state, drawn }: { state: string; drawn: boolean }) {
  const label = state.replace(/-/g, ' ');
  return (
    <div className="gap-cell" data-drawn={drawn || undefined}>
      <p className="gap-cell__head">
        <Icon name={drawn ? 'check' : 'close'} size={14} />
        <span>{drawn ? `Drawn: ${label}` : `Not drawn: ${label}`}</span>
      </p>
      <p className="gap-cell__body">
        {drawn
          ? 'The contract declares it and the gallery draws it.'
          : 'The contract declares it; the gallery has no drawing. The build fails.'}
      </p>
    </div>
  );
}
