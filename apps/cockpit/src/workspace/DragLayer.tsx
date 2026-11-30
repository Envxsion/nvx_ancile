/**
 * ------------------------------------------------------------------
 *  Title    |  Where it can land, drawn while you hold it
 *  Ref      |  WS4 · DX1 layer table (snap zones as outlines)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  While a tab or a pane is held: a faint outline on
 *           |  every pane it could land by, the target under the
 *           |  pointer as a full outline with small round joins on
 *           |  the edge it would share, its words inside, and one
 *           |  quiet hint, "Esc puts it back".
 *  How      |  A chunk of its own, drawn only while the store holds a
 *           |  drag. Outlines are borders over the panes (layer 4,
 *           |  no shadow), never content: it takes no pointer events.
 *           |  The outline arrives on Arrive; Reduced motion shows it
 *           |  at once (workspace.css).
 * ------------------------------------------------------------------
 */

import type { Rect } from './geometry';
import { useWorkspace } from './store';

/** `r` kept inside the workspace: an outline never runs past it, whatever the target said. */
function inside(r: Rect, box: { w: number; h: number }): Rect {
  const x = Math.max(0, Math.min(r.x, box.w));
  const y = Math.max(0, Math.min(r.y, box.h));
  return {
    x,
    y,
    w: Math.max(0, Math.min(r.x + r.w, box.w) - x),
    h: Math.max(0, Math.min(r.y + r.h, box.h) - y),
  };
}

export function DragLayer({ panes, box }: { panes: readonly Rect[]; box: { w: number; h: number } }) {
  const drag = useWorkspace((s) => s.drag);
  if (!drag) return null;
  const target = drag.hot >= 0 ? drag.targets[drag.hot] : undefined;
  const hot = target ? { ...target, rect: inside(target.rect, box) } : undefined;
  const join = hot && (hot.kind === 'split' || hot.kind === 'dock') ? hot.side : undefined;
  return (
    <div className="ws-drag" aria-hidden="true" data-hint="Esc puts it back">
      {panes.map((r, i) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: one outline per pane, in place
          key={i}
          className="ws-drag__pane"
          style={{ transform: `translate(${r.x}px, ${r.y}px)`, width: r.w, height: r.h }}
        />
      ))}
      {hot ? (
        <span
          key={`${hot.kind}${hot.label}`}
          className="ws-drag__hot"
          data-kind={hot.kind}
          data-join={join}
          style={{
            transform: `translate(${hot.rect.x}px, ${hot.rect.y}px)`,
            width: hot.rect.w,
            height: Math.max(hot.rect.h, 4),
          }}
        >
          <span className="ws-drag__label" data-label={hot.kind === 'fold' ? undefined : hot.label} />
        </span>
      ) : null}
    </div>
  );
}
