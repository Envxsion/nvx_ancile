/**
 * ------------------------------------------------------------------
 *  Title    |  Your prompts, personas and transformations
 *  Ref      |  W3 · contracts/prompts.ts · /prompts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One place to see, make, change and remove what you have
 *           |  saved: prompts for the composer's "/" menu, personas for
 *           |  a thread, and transformations that run on a source.
 *  How      |  Three tabs over GET /prompts and GET /personas, with
 *           |  everything saved shown (the notebook's own and the
 *           |  workspace's). A row opens its form; removing one says
 *           |  so with an Undo that saves it again. A transformation
 *           |  can be run on one source of the open notebook from its
 *           |  row, and says what it kept or why it kept nothing.
 *  Note     |  Quiet: a row shows its name and one line of meta; the
 *           |  actions appear on hover and focus (and always on touch).
 * ------------------------------------------------------------------
 */

import { Button, buttonClass, Dialog, List, ListRow, Select, Tabs } from '@nvx/aperture';
import type { PersonaView, SavedPrompt } from '@nvx/contracts';
import { useState } from 'react';
import { useLayer } from '../keys/dispatch';
import { ApiCallError } from '../lib/api';
import { useModels, useSources } from '../lib/data';
import { notify } from '../state/notify';
import {
  createPersona,
  createPrompt,
  deletePersona,
  deletePrompt,
  runTransformation,
  runWords,
  usePersonas,
  usePrompts,
} from './api';
import { PersonaEditor, PromptEditor } from './LibraryForms';

export type LibraryTab = 'prompts' | 'personas' | 'transformations';

type Editing =
  | { kind: 'prompt' | 'transformation'; was: SavedPrompt | null }
  | { kind: 'persona'; was: PersonaView | null };

const TABS = [
  { id: 'prompts' as const, label: 'Prompts' },
  { id: 'personas' as const, label: 'Personas' },
  { id: 'transformations' as const, label: 'Transformations' },
];

const LEDE: Record<LibraryTab, string> = {
  prompts: 'Type / in the message box to use one. Words in {{double braces}} are filled in each time.',
  personas:
    'A persona sets who answers, which model asks first and which tools are in reach, for one thread.',
  transformations:
    'A transformation runs on a source and saves a summary on it that search can find. Run it by hand, or on every new source.',
};

export function Library({
  notebookId,
  tab: first,
  onClose,
}: {
  notebookId: string | null;
  tab: LibraryTab;
  onClose: () => void;
}) {
  useLayer(true);
  const [tab, setTab] = useState<LibraryTab>(first);
  const [editing, setEditing] = useState<Editing | null>(null);
  const prompts = usePrompts(notebookId, { all: true });
  const personas = usePersonas(notebookId, { all: true });
  const models = useModels({ all: true });
  const modelName = (id: string) => models.data?.find((m) => m.id === id)?.name ?? id;
  const shown = (prompts.data ?? []).filter((p) =>
    tab === 'transformations' ? p.kind === 'transformation' : p.kind === 'prompt',
  );
  const mine = (nb: string | null) => (nb ? 'One notebook' : 'Every notebook');

  const removePrompt = async (p: SavedPrompt) => {
    try {
      const gone = await deletePrompt(p.id);
      notify({
        level: 'info',
        title: `${gone.name} removed`,
        undo: () =>
          void createPrompt({
            kind: gone.kind,
            name: gone.name,
            body: gone.body,
            notebook_id: gone.notebook_id,
            model: gone.model,
            apply_to_new_sources: gone.apply_to_new_sources,
          }),
        ttlMs: 10_000,
      });
    } catch (error) {
      notify({ level: 'error', title: 'That was not removed', body: reason(error) });
    }
  };
  const removePersona = async (p: PersonaView) => {
    try {
      await deletePersona(p.id);
      notify({
        level: 'info',
        title: `${p.name} removed`,
        body: 'Threads that chose it keep the words it gave them.',
        undo: () =>
          void createPersona({
            name: p.name,
            prompt: p.prompt,
            notebook_id: p.notebook_id,
            model: p.model,
            tool_preset: p.tool_preset,
          }),
        ttlMs: 10_000,
      });
    } catch (error) {
      notify({ level: 'error', title: 'That was not removed', body: reason(error) });
    }
  };

  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay />
        <Dialog.Content className="pmt-lib" aria-describedby="pmt-lib-lede">
          <Dialog.Title>Prompts and personas</Dialog.Title>
          <Tabs
            label="What you have saved"
            tabs={TABS}
            value={tab}
            onChange={(t) => {
              setTab(t);
              setEditing(null);
            }}
          />
          <p id="pmt-lib-lede" className="ap-dialog__lede">
            {LEDE[tab]}
          </p>
          {editing ? (
            editing.kind === 'persona' ? (
              <PersonaEditor was={editing.was} notebookId={notebookId} onDone={() => setEditing(null)} />
            ) : (
              <PromptEditor
                was={editing.was}
                kind={editing.kind}
                notebookId={notebookId}
                onDone={() => setEditing(null)}
              />
            )
          ) : (
            <>
              <List
                label={TABS.find((t) => t.id === tab)?.label ?? 'Saved'}
                loading={tab === 'personas' ? personas.isLoading : prompts.isLoading}
                {...((tab === 'personas' ? personas.isError : prompts.isError) && {
                  error: 'This could not be read. Check that NVX Ancile is running, then open it again.',
                })}
                empty={<p className="mute">{EMPTY[tab]}</p>}
              >
                {tab === 'personas'
                  ? (personas.data ?? []).map((p) => (
                      <ListRow
                        key={p.id}
                        title={p.name}
                        meta={[
                          mine(p.notebook_id),
                          p.model ? modelName(p.model) : null,
                          p.tool_preset ? `Tools: ${p.tool_preset.replace(/_/g, ' ')}` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                        onSelect={() => setEditing({ kind: 'persona', was: p })}
                        actions={
                          <Button
                            type="button"
                            size="sm"
                            variant="quiet"
                            onClick={() => void removePersona(p)}
                          >
                            Remove
                          </Button>
                        }
                      />
                    ))
                  : shown.map((p) => (
                      <ListRow
                        key={p.id}
                        title={p.name}
                        meta={
                          p.kind === 'prompt'
                            ? [
                                mine(p.notebook_id),
                                p.variables.length ? `Asks for ${p.variables.join(', ')}` : null,
                              ]
                                .filter(Boolean)
                                .join(' · ')
                            : [
                                mine(p.notebook_id),
                                p.model ? modelName(p.model) : 'A helper model',
                                p.apply_to_new_sources ? 'Runs on new sources' : null,
                              ]
                                .filter(Boolean)
                                .join(' · ')
                        }
                        onSelect={() => setEditing({ kind: p.kind, was: p })}
                        actions={
                          <>
                            {p.kind === 'transformation' ? <RunOn t={p} notebookId={notebookId} /> : null}
                            <Button
                              type="button"
                              size="sm"
                              variant="quiet"
                              onClick={() => void removePrompt(p)}
                            >
                              Remove
                            </Button>
                          </>
                        }
                      />
                    ))}
              </List>
              <div className="ap-dialog__actions">
                <Button
                  type="button"
                  variant="primary"
                  onClick={() =>
                    setEditing(
                      tab === 'personas'
                        ? { kind: 'persona', was: null }
                        : { kind: tab === 'prompts' ? 'prompt' : 'transformation', was: null },
                    )
                  }
                >
                  {NEW[tab]}
                </Button>
                <Dialog.Close className={buttonClass({})} type="button">
                  Close
                </Dialog.Close>
              </div>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const EMPTY: Record<LibraryTab, string> = {
  prompts: 'No saved prompts yet. A saved prompt is text you reuse, with blanks you fill in.',
  personas: 'No personas yet. A persona is a short prompt, a model and a tool preset.',
  transformations: 'No transformations yet. One turns each source into a summary you can search.',
};
const NEW: Record<LibraryTab, string> = {
  prompts: 'New prompt',
  personas: 'New persona',
  transformations: 'New transformation',
};

const reason = (error: unknown) =>
  error instanceof ApiCallError
    ? `${error.body.error.title}. ${error.body.error.hint}`
    : "That didn't reach Core. Check that NVX Ancile is running, then try again.";

/** Run one transformation on one source of the open notebook, and say what it kept. */
function RunOn({ t, notebookId }: { t: SavedPrompt; notebookId: string | null }) {
  const sources = useSources(notebookId);
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState('');
  const [busy, setBusy] = useState(false);
  const ready = (sources.data ?? []).filter((s) => s.status === 'ready');
  if (!notebookId || !ready.length) return null;
  if (!open)
    return (
      <Button type="button" size="sm" variant="quiet" onClick={() => setOpen(true)}>
        Run on a source
      </Button>
    );
  const run = async () => {
    setBusy(true);
    try {
      const r = await runTransformation(t.id, source);
      const w = runWords(r, t.name);
      notify({ level: r.status === 'saved' ? 'success' : 'warn', title: w.title, body: w.body });
      setOpen(false);
    } catch (error) {
      notify({ level: 'error', title: `${t.name} did not run`, body: reason(error) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="pmt-lib__run">
      <Select aria-label="Source to run it on" value={source} onChange={(e) => setSource(e.target.value)}>
        <option value="">Choose a source</option>
        {ready.map((s) => (
          <option key={s.id} value={s.id}>
            {s.title}
          </option>
        ))}
      </Select>
      <Button type="button" size="sm" variant="primary" disabled={!source || busy} onClick={() => void run()}>
        {busy ? 'Running' : 'Run'}
      </Button>
    </span>
  );
}
