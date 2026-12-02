/**
 * ------------------------------------------------------------------
 *  Title    |  The flow editor: the selection bar, shortcut sheet,
 *           |  empty hint and live chip
 *  Ref      |  LF1 · moved out of FlowEditor.tsx unchanged · DESIGN.md
 *           |  §16.6
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Draw the small pieces that sit on the canvas: the bar
 *           |  that appears with two nodes chosen, the list of
 *           |  shortcuts, the hint on an empty flow, and the line that
 *           |  says a run is going.
 *  How      |  Each takes only what it shows and the callback it calls;
 *           |  the editor decides when to show it.
 *  Note     |  The shortcut list reads each key from the registry, so a
 *           |  rebinding shows here.
 * ------------------------------------------------------------------
 */

import { Bar, BarSegment, BarSeparator, Button, IconButton } from '@nvx/aperture';
import { keysFor } from '../keys/registry';
import { Icon } from '../ui/Icon';
import { Kbd, Tip } from '../ui/primitives';
import type { useEditor } from './store';

export function SelectionBar({ ids, onAct }: { ids: string[]; onAct: (a: string) => void }) {
  if (ids.length < 2) return null;
  const b = (a: string, icon: Parameters<typeof Icon>[0]['name'], label: string, binding?: string) => (
    <Tip label={label} binding={binding}>
      <IconButton type="button" size="sm" label={label} tip={false} onClick={() => onAct(a)}>
        <Icon name={icon} size={14} />
      </IconButton>
    </Tip>
  );
  return (
    <Bar className="fsel m-glass-thick" label={`${ids.length} nodes selected`}>
      <BarSegment static>{ids.length} selected</BarSegment>
      <BarSeparator />
      <span className="fsel__txt">
        <BarSegment onClick={() => onAct('left')}>Left</BarSegment>
        <BarSegment onClick={() => onAct('hcenter')}>Centre</BarSegment>
        <BarSegment onClick={() => onAct('top')}>Top</BarSegment>
        <BarSegment onClick={() => onAct('vcenter')}>Middle</BarSegment>
        <BarSegment onClick={() => onAct('dist-h')}>Space across</BarSegment>
        <BarSegment onClick={() => onAct('dist-v')}>Space down</BarSegment>
      </span>
      <BarSeparator />
      {b('group', 'folder', 'Group', 'flow.group')}
      {b('subflow', 'layout', 'Collapse into a subflow', 'flow.subflow')}
      {b('block', 'star', 'Save as a team block')}
      {b('duplicate', 'copy', 'Duplicate', 'flow.duplicate')}
      {b('bypass', 'eye', 'Bypass or restore', 'flow.bypass')}
      {b('delete', 'trash', 'Delete', 'flow.delete')}
    </Bar>
  );
}

const SHEET: { id: string; label: string }[] = [
  { id: 'flow.add', label: 'Add a node (or double-click the canvas)' },
  { id: 'flow.panel', label: 'Open the selected node' },
  { id: 'flow.delete', label: 'Delete' },
  { id: 'flow.duplicate', label: 'Duplicate' },
  { id: 'flow.copy', label: 'Copy' },
  { id: 'flow.paste', label: 'Paste (works across flows)' },
  { id: 'flow.undo', label: 'Undo' },
  { id: 'flow.redo', label: 'Redo' },
  { id: 'flow.selectAll', label: 'Select everything' },
  { id: 'flow.group', label: 'Group' },
  { id: 'flow.subflow', label: 'Collapse into a subflow' },
  { id: 'flow.fit', label: 'Zoom to fit' },
  { id: 'flow.layout', label: 'Tidy the layout' },
  { id: 'flow.pin', label: 'Pin the last output' },
  { id: 'flow.bypass', label: 'Bypass' },
  { id: 'flow.issues', label: 'What to fix' },
  { id: 'flow.versions', label: 'Versions' },
  { id: 'flow.try', label: 'Try a message' },
  { id: 'flow.save', label: 'Save' },
];

/** The shortcuts, as a sheet over the canvas. */
export function ShortcutSheet({ onClose }: { onClose: () => void }) {
  return (
    <div className="fsheet m-glass-thick" role="dialog" aria-label="Flow editor shortcuts">
      <header>
        <h3>Shortcuts</h3>
        <IconButton type="button" size="xs" label="Close" onClick={() => onClose()}>
          <Icon name="close" size={11} />
        </IconButton>
      </header>
      <ul>
        {SHEET.map((r) => (
          <li key={r.id}>
            <span>{r.label}</span>
            <Kbd keys={keysFor(r.id) ?? ''} binding={r.id} />
          </li>
        ))}
        <li>
          <span>Pan</span>
          <span className="fsheet__k">Space + drag, or scroll</span>
        </li>
        <li>
          <span>Select several</span>
          <span className="fsheet__k">Drag on the canvas, or Shift + click</span>
        </li>
      </ul>
    </div>
  );
}

/** The hint on a flow with nothing in it yet. */
export function EmptyFlow({ onAdd }: { onAdd: () => void }) {
  return (
    <div className="fempty m-glass-thick">
      <span className="fempty__mark">
        <Icon name="branch" size={18} />
      </span>
      <h2>Draw how your messages are answered</h2>
      <p>
        Press <Kbd keys="tab" /> or double-click to add a node. Drag from a port into empty space to add what
        comes next. Type a model’s name to drop it in, already set up.
      </p>
      <div className="fempty__actions">
        <Button type="button" variant="primary" size="sm" onClick={() => onAdd()}>
          <Icon name="plus" size={12} /> Add a node
        </Button>
      </div>
    </div>
  );
}

/** The line that says a run is going, finished or stopped. */
export function LiveChip({
  live,
  onClear,
}: {
  live: NonNullable<ReturnType<typeof useEditor.getState>['live']>;
  onClear: () => void;
}) {
  return (
    <div className="flive m-glass" data-state={live.state}>
      <span className="flive__dot" aria-hidden="true" />
      {live.state === 'running' ? 'Running' : live.state === 'failed' ? 'Stopped' : 'Done'} ·{' '}
      {Object.values(live.nodes).filter((n) => n.status !== 'running').length} steps · ${live.cost.toFixed(4)}
      <button type="button" className="fp-link" onClick={onClear}>
        Clear
      </button>
    </div>
  );
}
