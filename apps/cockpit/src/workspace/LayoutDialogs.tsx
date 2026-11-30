/**
 * ------------------------------------------------------------------
 *  Title    |  Save, export and import a layout
 *  Ref      |  WS1 (saved layouts) · herdr's layout export (Apache-2.0, idea only)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Name the layout in force and keep it; take it away as
 *           |  a file; bring a file in as a saved layout and use it.
 *  How      |  A chunk of its own, opened from the Layouts menu or
 *           |  Keystone. The file is `nvx-ancile-layout` version 2
 *           |  (packages/contracts/src/workspace.ts). Threads are left
 *           |  out of an exported file: it is an arrangement, not a
 *           |  list of conversations. A file that cannot be read says
 *           |  why, with what to do (workspace.import_invalid,
 *           |  workspace.import_too_new in docs/errors.md), and
 *           |  changes nothing.
 * ------------------------------------------------------------------
 */

import { Button, Dialog, Input } from '@nvx/aperture';
import {
  LAYOUT_FILE_KIND,
  type LayoutFileError,
  readLayoutFile,
  WORKSPACE_VERSION,
  type WorkspaceLayout,
} from '@nvx/contracts/workspace';
import { type FormEvent, useState } from 'react';
import { useLayoutDialog } from './dialogs';
import { applyLayout, saveLayout, useWorkspace } from './store';
import { normalise, prune } from './tree';

/** What a person reads when a file cannot be used: what happened, and what to do. */
export const IMPORT_ERRORS: Record<LayoutFileError, { title: string; hint: string }> = {
  'workspace.import_invalid': {
    title: 'That file is not an NVX Ancile layout',
    hint: 'Choose a file made with Export this layout. Nothing was changed.',
  },
  'workspace.import_too_new': {
    title: 'That layout comes from a newer NVX Ancile',
    hint: 'Update NVX Ancile on this computer, then import it again. Nothing was changed.',
  },
};

/** The file for a layout: threads left out. */
export function layoutFile(name: string, layout: WorkspaceLayout): string {
  const bare = normalise(prune(layout, (s) => s.startsWith('thread:')));
  return `${JSON.stringify({ kind: LAYOUT_FILE_KIND, version: WORKSPACE_VERSION, name, layout: bare }, null, 2)}\n`;
}

const fileName = (name: string) =>
  `nvx-ancile-layout-${
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'layout'
  }.json`;

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName(name);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function LayoutDialogs() {
  const open = useLayoutDialog((s) => s.open);
  const close = () => useLayoutDialog.setState({ open: null });
  const [name, setName] = useState('');
  const [error, setError] = useState<LayoutFileError | null>(null);

  const titles = {
    save: 'Save this layout',
    export: 'Export this layout',
    import: 'Import a layout',
  } as const;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (!n) return;
    if (open === 'save') saveLayout(n);
    else if (open === 'export') download(n, layoutFile(n, useWorkspace.getState().layout));
    setName('');
    close();
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    const r = readLayoutFile(await file.text());
    if (!r.ok) {
      setError(r.code);
      return;
    }
    setError(null);
    saveLayout(r.name, r.layout, true);
    applyLayout(r.layout, r.name);
    close();
  };

  return (
    <Dialog.Root
      open={open !== null}
      onOpenChange={(o) => {
        if (!o) {
          setError(null);
          close();
        }
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay />
        <Dialog.Content className="ws-dialog" aria-describedby="ws-dialog-lede">
          <Dialog.Title>{open ? titles[open] : ''}</Dialog.Title>
          {open === 'import' ? (
            <div className="ap-dialog__lede" id="ws-dialog-lede">
              <p>Choose a layout file. It is added to your layouts and used now; Undo puts yours back.</p>
              <Input
                type="file"
                accept="application/json,.json"
                aria-label="Layout file"
                onChange={(e) => void onFile(e.currentTarget.files?.[0])}
              />
              {error ? (
                <p className="ws-dialog__error" role="alert" data-code={error}>
                  <strong>{IMPORT_ERRORS[error].title}.</strong> {IMPORT_ERRORS[error].hint}
                </p>
              ) : null}
              <div className="ap-dialog__actions">
                <Button type="button" onClick={close}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <form onSubmit={submit}>
              <p className="ap-dialog__lede" id="ws-dialog-lede">
                {open === 'export'
                  ? 'Saves the arrangement as a file you can import on another computer. Threads are left out.'
                  : 'Keeps the arrangement under a name, in the Layouts menu.'}
              </p>
              <Input
                value={name}
                maxLength={60}
                placeholder="Name the layout"
                aria-label="Layout name"
                autoFocus
                onChange={(e) => setName(e.target.value)}
              />
              <div className="ap-dialog__actions">
                <Button type="button" onClick={close}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" disabled={!name.trim()}>
                  {open === 'export' ? 'Export layout' : 'Save layout'}
                </Button>
              </div>
            </form>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
