/**
 * ------------------------------------------------------------------
 *  Title    |  The flow editor: the toolbar
 *  Ref      |  LF1 · moved out of FlowEditor.tsx unchanged · DESIGN.md
 *           |  §16.6
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Draw the row of tools above the canvas: the way back,
 *           |  the name and its state, undo and redo, Add, the check,
 *           |  Try and Save, with the rest behind More when the editor
 *           |  is narrow.
 *  How      |  The editor passes what it knows and the actions its keys
 *           |  run; nothing here owns state. Under 900 px the tools
 *           |  that are not the way back, the name, undo, Add, the
 *           |  check, Try or Save wait behind More, and a panel’s entry
 *           |  says Open while it is open.
 *  Note     |  A phone keeps every tool, in two rows (flows.css).
 * ------------------------------------------------------------------
 */

import { Button, buttonClass, IconButton } from '@nvx/aperture';
import { Link } from '@tanstack/react-router';
import type { Dispatch, SetStateAction } from 'react';
import { keysFor } from '../keys/registry';
import { Icon } from '../ui/Icon';
import { DropMenu, type MenuEntry } from '../ui/Menu';
import { Tip } from '../ui/primitives';
import type { useEditor } from './store';

type EditorState = ReturnType<typeof useEditor.getState>;

export function FlowToolbar({
  s,
  back,
  folded,
  name,
  dirty,
  draftOnly,
  meta,
  panel,
  errs,
  warns,
  sheet,
  saving,
  openAdd,
  layout,
  fitAll,
  setDiagram,
  setSheet,
  save,
}: {
  s: EditorState;
  back?: { to: string; label: string; params?: Record<string, string> };
  folded: boolean;
  name: string;
  dirty: boolean;
  draftOnly: boolean | null | undefined;
  meta: EditorState['meta'];
  panel: EditorState['panel'];
  errs: number;
  warns: number;
  sheet: boolean;
  saving: boolean;
  openAdd: (screen?: { x: number; y: number }) => void;
  layout: () => Promise<void>;
  fitAll: () => void;
  setDiagram: Dispatch<SetStateAction<boolean>>;
  setSheet: Dispatch<SetStateAction<boolean>>;
  save: (message?: string) => Promise<void>;
}) {
  const keyOf = (id: string): { keys?: string } => {
    const k = keysFor(id);
    return k ? { keys: k } : {};
  };
  const toggle = (open: boolean): { detail?: string } => (open ? { detail: 'Open' } : {});
  const moreItems: MenuEntry[] = [
    { label: 'Tidy the layout', icon: 'grid', ...keyOf('flow.layout'), onSelect: () => void layout() },
    { label: 'Zoom to fit', icon: 'expand', ...keyOf('flow.fit'), onSelect: fitAll },
    { label: 'See it as a diagram', icon: 'tree', onSelect: () => setDiagram(true) },
    { kind: 'separator' },
    {
      label: 'Close routing calls',
      icon: 'inbox',
      ...toggle(panel === 'calls'),
      onSelect: () => s.setPanel(panel === 'calls' ? null : 'calls'),
    },
    {
      label: 'Versions and publishing',
      icon: 'clock',
      ...keyOf('flow.versions'),
      ...toggle(panel === 'versions'),
      onSelect: () => s.setPanel(panel === 'versions' ? null : 'versions'),
    },
    { label: 'Shortcuts', icon: 'keyboard', ...toggle(sheet), onSelect: () => setSheet((v) => !v) },
  ];

  return (
    <header className="ftool m-glass">
      {back ? (
        <Link
          to={back.to}
          params={back.params as never}
          className={buttonClass({ variant: 'bar', size: 'sm', icon: true })}
          aria-label={`Back to ${back.label}`}
        >
          <Icon name="chevronLeft" size={14} />
        </Link>
      ) : null}
      <button
        type="button"
        className="ftool__name"
        onClick={() => s.setPanel('settings')}
        title="Rename, limits and teamwork"
      >
        <span className="ftool__title">{name}</span>
        <span className="ftool__state" data-dirty={dirty || undefined}>
          {dirty ? 'Unsaved' : draftOnly ? `Draft v${meta?.version}` : `v${meta?.version}`}
          {meta && !dirty && !draftOnly ? <Icon name="seal" size={11} /> : null}
        </span>
      </button>
      <span className="ftool__sep" />
      <Tip label="Undo" binding="flow.undo">
        <IconButton
          type="button"
          size="sm"
          label="Undo"
          tip={false}
          disabled={!s.history.past.length}
          onClick={s.undo}
        >
          <Icon name="undo" size={14} />
        </IconButton>
      </Tip>
      <Tip label="Redo" binding="flow.redo">
        <IconButton
          type="button"
          size="sm"
          className="ftool__redo"
          label="Redo"
          tip={false}
          disabled={!s.history.future.length}
          onClick={s.redo}
        >
          <Icon name="undo" size={14} />
        </IconButton>
      </Tip>
      <span className="ftool__sep" />
      <Tip label="Add a node" binding="flow.add">
        <Button type="button" size="sm" onClick={() => openAdd()}>
          <Icon name="plus" size={13} /> Add
        </Button>
      </Tip>
      {folded ? null : (
        <>
          <Tip label="Tidy the layout" binding="flow.layout">
            <IconButton
              type="button"
              size="sm"
              label="Tidy the layout"
              tip={false}
              onClick={() => void layout()}
            >
              <Icon name="grid" size={14} />
            </IconButton>
          </Tip>
          <Tip label="Zoom to fit" binding="flow.fit">
            <IconButton type="button" size="sm" label="Zoom to fit" tip={false} onClick={fitAll}>
              <Icon name="expand" size={14} />
            </IconButton>
          </Tip>
          <Tip label="See it as a diagram">
            <IconButton
              type="button"
              size="sm"
              label="See it as a diagram"
              tip={false}
              onClick={() => setDiagram(true)}
            >
              <Icon name="tree" size={14} />
            </IconButton>
          </Tip>
        </>
      )}
      <span className="ftool__spacer" />
      <Tip label="What to fix" binding="flow.issues">
        <button
          type="button"
          className="ftool__lint"
          data-state={errs ? 'error' : warns ? 'warning' : 'ok'}
          aria-pressed={panel === 'lint'}
          onClick={() => s.setPanel(panel === 'lint' ? null : 'lint')}
        >
          <Icon name={errs ? 'alert' : warns ? 'warn' : 'check'} size={13} />
          {errs || warns ? `${errs + warns}` : 'Ready'}
        </button>
      </Tip>
      {folded ? null : (
        <>
          <Tip label="Close routing calls">
            <IconButton
              type="button"
              size="sm"
              label="Close routing calls"
              tip={false}
              aria-pressed={panel === 'calls'}
              onClick={() => s.setPanel(panel === 'calls' ? null : 'calls')}
            >
              <Icon name="inbox" size={14} />
            </IconButton>
          </Tip>
          <Tip label="Versions and publishing" binding="flow.versions">
            <IconButton
              type="button"
              size="sm"
              label="Versions"
              tip={false}
              aria-pressed={panel === 'versions'}
              onClick={() => s.setPanel(panel === 'versions' ? null : 'versions')}
            >
              <Icon name="clock" size={14} />
            </IconButton>
          </Tip>
          <Tip label="Shortcuts">
            <IconButton
              type="button"
              size="sm"
              label="Shortcuts"
              tip={false}
              aria-pressed={sheet}
              onClick={() => setSheet((v) => !v)}
            >
              <Icon name="keyboard" size={14} />
            </IconButton>
          </Tip>
        </>
      )}
      {folded ? (
        <DropMenu
          trigger={
            <IconButton type="button" size="sm" label="More">
              <Icon name="more" size={14} />
            </IconButton>
          }
          items={moreItems}
        />
      ) : null}
      <Tip label="Try a message" binding="flow.try">
        <Button
          type="button"
          size="sm"
          aria-pressed={panel === 'try'}
          onClick={() => s.setPanel(panel === 'try' ? null : 'try')}
          data-tour="flow-try"
        >
          <Icon name="play" size={13} /> Try
        </Button>
      </Tip>
      <Tip label="Save" binding="flow.save">
        <Button
          type="button"
          variant="primary"
          size="sm"
          disabled={!dirty || saving}
          data-busy={saving || undefined}
          onClick={() => void save()}
        >
          Save
        </Button>
      </Tip>
    </header>
  );
}
