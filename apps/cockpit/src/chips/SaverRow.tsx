/**
 * ------------------------------------------------------------------
 *  Title    |  Quick settings: the Saver row
 *  Ref      |  TX1 (spec TX1b) · ST1 §5.9 · CX1b
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Switch the Saver (Off, Balanced, Max) for this thread
 *           |  or for this notebook from the panel you reach while you
 *           |  work, and see where the value in force comes from.
 *  How      |  SaverControl is the drawing and takes plain props, so
 *           |  the gallery shows every state. SaverRow reads the
 *           |  thread's, the notebook's and the workspace's stored
 *           |  values (GET /settings/:scope), resolves them the way
 *           |  Core does (the thread beats the notebook, the notebook
 *           |  beats the workspace), and writes to the level chosen
 *           |  (PUT /settings/thread:<id>). "Use the notebook's
 *           |  setting" removes the narrower value instead of copying
 *           |  it, so a later change to the wider one still applies.
 *  Note     |  With no thread open the row is not shown: the default
 *           |  for every thread is Settings › Models › Saver. Loaded with the panel, never in the first download.
 *           |  QU1: the level choice shows only inside a thread.
 * ------------------------------------------------------------------
 */

import { Button, Segmented } from '@nvx/aperture';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/api';
import { useThread } from '../lib/data';
import { useThreadIdFromRoute } from '../lib/models';
import { notify } from '../state/notify';
import {
  resolveSaver,
  SAVER_MODES,
  SAVER_PATH,
  type SaverLevel,
  type SaverMode,
  sourceWords,
} from './saverScope';
import { useSetting } from './useSetting';

export type SaverTarget = 'thread' | 'notebook';

export interface SaverControlProps {
  mode: SaverMode;
  level: SaverLevel;
  /** A thread is open: the value can differ for it. */
  inThread: boolean;
  /** The thread is in a notebook: the value can differ for the notebook. */
  hasNotebook: boolean;
  /** Where a change is written. */
  target: SaverTarget;
  /** The target level has a value of its own that "Use the … setting" would remove. */
  owns: boolean;
  /** Read-only, with the reason on hover. */
  reason?: string | undefined;
  onMode: (m: SaverMode) => void;
  onTarget: (t: SaverTarget) => void;
  onClear: () => void;
}

const TARGETS = [
  { value: 'thread' as const, label: 'This thread' },
  { value: 'notebook' as const, label: 'This notebook' },
];

export function SaverControl(p: SaverControlProps) {
  const disabled = p.reason !== undefined;
  const fallback = p.target === 'thread' && p.hasNotebook ? 'the notebook’s' : 'the default';
  return (
    <div className="qs__row qs__saver" data-setting="models.saver" data-readonly={disabled ? '' : undefined}>
      <span className="qs__name">Saver</span>
      <fieldset className="st-ctl qs__ctl" disabled={disabled} title={p.reason}>
        <Segmented<SaverMode>
          label="Saver"
          value={p.mode}
          options={[...SAVER_MODES]}
          onChange={p.onMode}
          size="sm"
        />
      </fieldset>
      {p.inThread ? (
        <fieldset className="st-ctl qs__saver-at" disabled={disabled} title={p.reason}>
          <Segmented<SaverTarget>
            label="Apply the Saver to"
            value={p.target}
            options={p.hasNotebook ? TARGETS : TARGETS.slice(0, 1)}
            onChange={p.onTarget}
            size="sm"
          />
        </fieldset>
      ) : null}
      {p.inThread ? (
        <span className="qs__saver-note qs__words" data-text="meta" data-level={p.level}>
          {sourceWords(p.level, { inThread: p.inThread, hasNotebook: p.hasNotebook })}
          {p.inThread && p.owns ? (
            <>
              {' '}
              <Button type="button" variant="link" disabled={disabled} onClick={p.onClear}>
                Use {fallback} setting
              </Button>
            </>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

type Doc = { values: Record<string, unknown> };

const docKey = (scope: string | null) => ['settings', 'doc', scope] as const;

/** The values stored for one place (a thread, a notebook, everywhere); the Web search row reads them the same way. */
export function useDoc(scope: string | null) {
  return useQuery({
    queryKey: docKey(scope),
    queryFn: () => api.get<Doc>(`/settings/${scope}`),
    enabled: scope !== null,
    staleTime: 5_000,
    retry: false,
  }).data?.values;
}

export function SaverRow() {
  const threadId = useThreadIdFromRoute();
  const notebookId = useThread(threadId).data?.notebookId ?? null;
  const workspace = useSetting('models.saver');
  const [target, setTarget] = useState<SaverTarget>('thread');
  const qc = useQueryClient();

  const threadScope = threadId ? `thread:${threadId}` : null;
  const notebookScope = notebookId ? `notebook:${notebookId}` : null;
  const inThread = threadScope !== null;
  const thread = useDoc(threadScope);
  const notebook = useDoc(notebookScope);
  const { mode, level } = resolveSaver({ thread, notebook, everywhere: workspace.value });
  const at: SaverTarget = target === 'notebook' && notebookScope ? 'notebook' : 'thread';
  const scope = at === 'notebook' ? notebookScope : threadScope;
  const owns = Object.hasOwn((at === 'notebook' ? notebook : thread) ?? {}, SAVER_PATH);

  const hidden = !threadId;

  const write = useMutation({
    mutationFn: (to: SaverMode | null) =>
      api.put(`/settings/${scope}`, { set: { [SAVER_PATH]: to }, author: { kind: 'you' }, via: 'chip' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['settings', 'doc'] }),
    onError: () =>
      notify({
        level: 'error',
        title: 'The Saver was not changed',
        body: 'Core did not answer. Check that it is running, then try again.',
      }),
  });

  // QU1: the panel carries this row only inside a thread; the default for every thread is in Settings.
  if (hidden) return null;
  return (
    <SaverControl
      mode={mode}
      level={level}
      inThread={inThread}
      hasNotebook={notebookScope !== null}
      target={at}
      owns={owns}
      reason={inThread ? undefined : workspace.canWrite ? undefined : workspace.reason}
      onMode={(m) => (inThread && scope ? write.mutate(m) : void workspace.set(m))}
      onTarget={setTarget}
      onClear={() => write.mutate(null)}
    />
  );
}
