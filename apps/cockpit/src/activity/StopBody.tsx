/**
 * ------------------------------------------------------------------
 *  Title    |  Stop everything (the popover's body)
 *  Ref      |  ROADMAP.md RL1 section 6
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What will stop, what will not (GPU nodes, running
 *           |  housekeeping), the button, and afterwards what stopped
 *           |  and what did not, with the reason.
 *  How      |  `StopBodyView` is pure (props in, markup out) so the
 *           |  gallery shows every state; the default export wires it
 *           |  to the data. Loaded lazily by StopEverything.tsx.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { StopAllPreview, StopAllResult } from '@nvx/contracts';
import { useNavigate } from '@tanstack/react-router';
import {
  countsInWords,
  stopLabel,
  total,
  useResumeAutomations,
  useStopAll,
  useStopAllPreview,
} from './stopAll';

export interface StopBodyViewProps {
  preview: StopAllPreview | undefined;
  result: StopAllResult | undefined;
  stopping: boolean;
  /** The Controller or Core could not be asked. */
  failed: boolean;
  onStop: () => void;
  onResume: () => void;
  onNodes: () => void;
  onDone: () => void;
}

export function StopBodyView(p: StopBodyViewProps) {
  const { preview, result } = p;
  if (p.failed && !preview)
    return (
      <div className="stop-pop__body">
        <p className="stop-pop__title">NVX Ancile could not check what is running.</p>
        <p className="mute">Core is not answering. Try Stop on a single answer, or restart the app.</p>
      </div>
    );
  if (!preview) return <p className="mute">Looking at what is running.</p>;

  const nodes = result?.nodes ?? preview.nodes;
  const held = result ? result.automations_held : preview.automations_held;
  const nothing = total(preview.items) === 0;

  return (
    <div className="stop-pop__body" aria-live="polite">
      {result ? (
        <>
          <p className="stop-pop__title">
            {total(result.stopped) > 0 ? `Stopped ${countsInWords(result.stopped)}.` : 'Nothing was running.'}
          </p>
          {result.your_shell_kept_running ? <p className="mute">Your shell kept running.</p> : null}
          {result.failed.length > 0 ? (
            <ul className="stop-pop__list" aria-label="Did not stop">
              {result.failed.map((f, i) => (
                <li key={`${f.kind}-${f.id ?? i}`}>{f.reason}</li>
              ))}
            </ul>
          ) : null}
        </>
      ) : (
        <p className="stop-pop__title">{nothing ? 'Nothing is running.' : `${stopLabel(preview)}.`}</p>
      )}

      {held ? (
        <p className="mute">
          Your automations are held. They keep their schedules and start again when you press Resume.
        </p>
      ) : !result && !nothing ? (
        <p className="mute">Your automations will be held until you press Resume.</p>
      ) : null}

      {nodes.length > 0 ? (
        <p className="mute">
          {nodes.length === 1 ? '1 node is' : `${nodes.length} nodes are`} still running and costs money by
          the hour. Stopping everything leaves {nodes.length === 1 ? 'it' : 'them'} alone.{' '}
          <button type="button" className="stop-pop__link" onClick={p.onNodes}>
            Open Compute
          </button>
        </p>
      ) : null}
      {!preview.nodes_known ? (
        <p className="mute">The Controller did not answer, so running nodes may not be listed.</p>
      ) : null}

      <div className="stop-pop__actions">
        {held ? (
          <Button type="button" variant={result ? 'secondary' : 'quiet'} onClick={p.onResume}>
            Resume automations
          </Button>
        ) : null}
        {!result ? (
          <Button type="button" variant="primary" onClick={p.onStop} disabled={p.stopping || nothing}>
            {p.stopping ? 'Stopping' : stopLabel(preview)}
          </Button>
        ) : (
          <Button type="button" onClick={p.onDone}>
            Close
          </Button>
        )}
      </div>
    </div>
  );
}

export default function StopBody({ onDone }: { onDone: () => void }) {
  const navigate = useNavigate();
  const preview = useStopAllPreview(true);
  const stop = useStopAll();
  const resume = useResumeAutomations();
  return (
    <StopBodyView
      preview={preview.data}
      result={stop.data}
      stopping={stop.isPending}
      failed={preview.isError || stop.isError}
      onStop={() => stop.mutate()}
      onResume={() => resume.mutate(undefined, { onSuccess: () => stop.reset() })}
      onNodes={() => {
        onDone();
        void navigate({ to: '/compute' as never });
      }}
      onDone={onDone}
    />
  );
}
