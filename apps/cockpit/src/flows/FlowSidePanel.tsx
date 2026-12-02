/**
 * ------------------------------------------------------------------
 *  Title    |  The flow editor: the panel beside the canvas
 *  Ref      |  LF1 · moved out of FlowEditor.tsx unchanged · DESIGN.md
 *           |  §16.6
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Show one panel at a time beside the canvas: the chosen
 *           |  node or edge, Try, the fixes, versions, close routing
 *           |  calls or the flow’s settings.
 *  How      |  The editor decides which panel is open; this draws it
 *           |  with the node, edge and models it is given, and hands
 *           |  back what the versions panel saved and what the settings
 *           |  panel changed.
 *  Note     |  A node or edge panel with nothing chosen is not drawn.
 * ------------------------------------------------------------------
 */

import { IconButton } from '@nvx/aperture';
import { Icon } from '../ui/Icon';
import type { useFlowModels } from './models';
import { NodePanel } from './NodePanel';
import { CloseCallsPanel, EdgePanel, LintPanel, SettingsPanel, TryPanel, VersionsPanel } from './Panels';
import type { useEditor } from './store';

type EditorState = ReturnType<typeof useEditor.getState>;

export function FlowSidePanel({
  s,
  panel,
  selectedNode,
  selectedEdge,
  models,
  meta,
  onVersionsSaved,
  onMeta,
}: {
  s: EditorState;
  panel: EditorState['panel'];
  selectedNode: EditorState['graph']['nodes'][number] | undefined;
  selectedEdge: EditorState['graph']['edges'][number] | undefined;
  models: ReturnType<typeof useFlowModels>['list'];
  meta: EditorState['meta'];
  onVersionsSaved: () => void;
  onMeta: Parameters<typeof SettingsPanel>[0]['onMeta'];
}) {
  return (
    <aside className="fpanel m-glass" aria-label="Details">
      <IconButton
        type="button"
        size="xs"
        className="fpanel__close"
        label="Close the panel"
        onClick={() => s.setPanel(null)}
      >
        <Icon name="close" size={11} />
      </IconButton>
      {panel === 'node' && selectedNode ? (
        <NodePanel node={selectedNode} models={models} flowId={meta?.id} />
      ) : null}
      {panel === 'edge' && selectedEdge ? <EdgePanel edge={selectedEdge} /> : null}
      {panel === 'try' ? <TryPanel scopeRef={meta?.scope === 'notebook' ? meta.scopeRef : null} /> : null}
      {panel === 'lint' ? <LintPanel /> : null}
      {panel === 'versions' ? <VersionsPanel onSaved={onVersionsSaved} /> : null}
      {panel === 'calls' ? <CloseCallsPanel /> : null}
      {panel === 'settings' ? <SettingsPanel onMeta={onMeta} /> : null}
    </aside>
  );
}
