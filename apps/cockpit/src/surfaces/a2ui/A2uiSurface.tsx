/**
 * ------------------------------------------------------------------
 *  Title    |  A surface from outside, in its frame
 *  Ref      |  roadmap XP7 · spec DI3 §8
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Draw the A2UI a file, an MCP server or an A2A agent
 *           |  sent, in the same fixed frame every surface has, with
 *           |  the provenance line that says where it came from and
 *           |  that it is from outside, so it cannot pass for a
 *           |  question NVX Ancile asked or for the permission prompt.
 *  How      |  The stored messages are checked again before anything
 *           |  draws (the caps, a field that asks for a secret, a
 *           |  button dressed as the gate, a catalogue we do not have):
 *           |  a surface that fails is shown as its text form with one
 *           |  sentence that says why. One that passes goes to the
 *           |  processor and the basic-catalogue renderer. A button's
 *           |  action event goes to Core, which decides it at the
 *           |  permission gate and sends it to the source as a tool
 *           |  call on that source, or says why not; the reply is
 *           |  shown as one quiet line. Nothing runs here.
 *  Note     |  Never waits on a run, never answers a question, never
 *           |  asks for a secret. The surface's own text is data.
 * ------------------------------------------------------------------
 */

import {
  A2UI_PART_NOT_DRAWN,
  type A2uiMessage,
  a2uiTextForm,
  checkInbound,
  type Surface,
} from '@nvx/contracts';
import { useMemo, useRef, useState } from 'react';
import { useSurfaceMotion } from '../motion';
import { SurfaceProcessor } from '../processor';
import { type A2uiActionRequest, A2uiRenderer } from './A2uiRenderer';
import { type ActionOutcome, sendA2uiAction } from './api';
import { ProvenanceMenu } from './ProvenanceMenu';
import { provenanceOf } from './provenance';

export type SendAction = (
  id: string,
  action: { component_id: string; name: string; context: Record<string, unknown> },
) => Promise<ActionOutcome>;

/** What went wrong with a send, as one sentence the person can act on. */
const sayError = (err: unknown): string =>
  (err as { hint?: string })?.hint ??
  (err as { title?: string })?.title ??
  'That did not go through. Try again.';

export function A2uiSurface({ surface, send }: { surface: Surface; send?: SendAction }) {
  const messages = useMemo(
    () =>
      ((surface.spec as { messages?: A2uiMessage[] }).messages ?? []).filter((m) => typeof m === 'object'),
    [surface.spec],
  );
  // The checks run again here, so a stored surface that no longer passes (or never did) is not drawn.
  const check = useMemo(() => checkInbound(messages), [messages]);
  // Core's own reason, for a surface it could not map onto one of our kinds.
  const saved = (surface.spec as { why?: unknown }).why;
  const whySaved = typeof saved === 'string' ? saved : null;
  const [p] = useState(() => {
    const proc = new SurfaceProcessor();
    if (check.mode === 'basic') for (const m of messages) proc.apply(m);
    return proc;
  });
  const [line, setLine] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const going = useRef(false);
  // VB1: the frame fades in place and its cards fill in turn (data-arrive="rows"); a later change settles.
  const frameRef = useRef<HTMLElement>(null);
  useSurfaceMotion(frameRef, surface.id);
  const text = useMemo(() => (check.mode === 'basic' ? '' : a2uiTextForm(messages)), [check.mode, messages]);

  const act = (a: A2uiActionRequest) => {
    if (going.current) return;
    going.current = true;
    setBusy(true);
    setLine(null);
    const go = send ?? sendA2uiAction;
    go(surface.id, { component_id: a.componentId, name: a.name, context: a.context })
      .then(
        (r) => setLine(r.line),
        (err: unknown) => setLine(sayError(err)),
      )
      .finally(() => {
        going.current = false;
        setBusy(false);
      });
  };

  return (
    <figure
      ref={frameRef}
      data-arrive="rows"
      className="sf a2ui"
      data-kind="a2ui"
      data-state="shown"
      data-outside=""
      aria-busy={busy || undefined}
    >
      <figcaption className="sf__prov" data-text="meta">
        {provenanceOf(surface)}
        <span className="a2ui__outside">{' · outside content'}</span>
        {surface.private ? ' · stays on this computer' : null}
        <ProvenanceMenu surfaceId={surface.id} />
      </figcaption>
      {check.mode === 'basic' ? (
        <A2uiRenderer p={p} act={act} busy={busy} withheld={check.withheld} />
      ) : (
        <>
          {(check.why ?? whySaved) ? <p className="sf__note">{check.why ?? whySaved}</p> : null}
          <pre className="a2ui__text">{text}</pre>
        </>
      )}
      {check.mode === 'basic' && check.notDrawn.length > 0 ? (
        <p className="sf__note">{A2UI_PART_NOT_DRAWN}</p>
      ) : null}
      {line ? (
        <p className="sf__state" role="status">
          {line}
        </p>
      ) : null}
    </figure>
  );
}
