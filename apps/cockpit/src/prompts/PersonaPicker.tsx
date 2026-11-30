/**
 * ------------------------------------------------------------------
 *  Title    |  Choose a persona for this thread
 *  Ref      |  W3 · contracts/prompts.ts (PersonaChosen) · /persona
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A persona is a prompt, a model and a set of tools.
 *           |  Choosing one sets those on this thread; the list
 *           |  says, quietly, which are no longer what they were.
 *  How      |  GET /personas for this notebook (the workspace's own
 *           |  and the notebook's), each with its state read fresh.
 *           |  Picking one is POST /threads/:id/persona. A part Core
 *           |  could not apply (a model that is gone, one with no
 *           |  key, one this notebook does not allow, a tool preset
 *           |  that was deleted) comes back as a notice, and every
 *           |  notice is shown as a warning, never skipped: the thread
 *           |  keeps what it had, and the notice says what that is.
 *  Note     |  Text typed after /persona narrows the list. Nothing
 *           |  here grants anything: a tool preset only narrows.
 * ------------------------------------------------------------------
 */

import { Button, buttonClass, Dialog, List, ListRow } from '@nvx/aperture';
import type { PersonaView } from '@nvx/contracts';
import { useState } from 'react';
import { openEditor } from '../editors/store';
import { useLayer } from '../keys/dispatch';
import { ApiCallError } from '../lib/api';
import { keys, useModels } from '../lib/data';
import { queryClient } from '../lib/query';
import type { ThreadView } from '../lib/types';
import { notify } from '../state/notify';
import { choosePersona, personaProblem, undoPersona, usePersonas } from './api';

export function PersonaPicker({
  threadId,
  notebookId,
  query,
  onClose,
}: {
  threadId: string;
  notebookId: string | null;
  query: string;
  onClose: () => void;
}) {
  useLayer(true);
  const q = usePersonas(notebookId, { thread: threadId });
  const models = useModels({ all: true });
  const [busy, setBusy] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const current = queryClient.getQueryData<ThreadView>(keys.thread(threadId))?.personaId ?? null;
  const modelName = (id: string) => models.data?.find((m) => m.id === id)?.name ?? id;
  const want = query.trim().toLowerCase();
  const rows = (q.data ?? []).filter((p) => !want || p.name.toLowerCase().includes(want));

  const choose = async (p: PersonaView | null) => {
    setBusy(p?.id ?? 'none');
    setFail(null);
    try {
      const r = await choosePersona(threadId, p?.id ?? null);
      // Each toast carries the way back for ten seconds: it puts the thread as the choice found it.
      const undo = () => void undoPersona(threadId, r.previous).catch(() => undefined);
      for (const n of r.notices)
        notify({
          level: n.code === 'persona.cleared' ? 'info' : 'warn',
          title: n.title,
          body: n.hint,
          undo,
          ttlMs: 10_000,
        });
      if (p && !r.notices.length)
        notify({
          level: 'success',
          title: `${p.name} is on for this thread`,
          body: 'It applies from the next message.',
          undo,
          ttlMs: 10_000,
        });
      onClose();
    } catch (error) {
      setFail(
        error instanceof ApiCallError
          ? `${error.body.error.title}. ${error.body.error.hint}`
          : "That didn't reach Core. Check that NVX Ancile is running, then try again.",
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay />
        <Dialog.Content className="pmt-personas" aria-describedby="pmt-personas-lede">
          <Dialog.Title>Persona for this thread</Dialog.Title>
          <p id="pmt-personas-lede" className="ap-dialog__lede">
            A persona sets who answers, which model asks first and which tools are in reach. It applies from
            the next message.
          </p>
          <List
            label="Personas"
            loading={q.isLoading}
            {...(q.isError && {
              error:
                'The personas could not be read. Check that NVX Ancile is running, then open this again.',
            })}
            empty={
              <p className="mute">
                {want
                  ? `No persona matches "${query.trim()}".`
                  : 'You have no personas yet. A persona is a short prompt, a model and a tool preset.'}
              </p>
            }
          >
            {rows.map((p) => {
              const problem = personaProblem(p.state);
              return (
                <ListRow
                  key={p.id}
                  title={p.name}
                  meta={
                    <>
                      {[
                        p.model ? modelName(p.model) : 'Keeps the thread’s model',
                        p.tool_preset ? `Tools: ${p.tool_preset.replace(/_/g, ' ')}` : null,
                        p.notebook_id ? 'This notebook only' : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                      {problem ? (
                        <span className="pmt-personas__problem" data-tone="warn">
                          {' · '}
                          {problem}
                        </span>
                      ) : null}
                    </>
                  }
                  trail={p.id === current ? 'On this thread' : undefined}
                  selected={p.id === current}
                  disabled={busy !== null}
                  onSelect={() => void choose(p)}
                />
              );
            })}
          </List>
          {fail ? (
            <p className="field__error" role="alert">
              {fail}
            </p>
          ) : null}
          <div className="ap-dialog__actions">
            <Button
              type="button"
              variant="quiet"
              onClick={() => {
                onClose();
                openEditor({ kind: 'library', notebookId, tab: 'personas' });
              }}
            >
              Manage personas
            </Button>
            {current ? (
              <Button
                type="button"
                variant="quiet"
                disabled={busy !== null}
                onClick={() => void choose(null)}
              >
                Take persona off
              </Button>
            ) : null}
            <Dialog.Close className={buttonClass({})} type="button">
              Close
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
