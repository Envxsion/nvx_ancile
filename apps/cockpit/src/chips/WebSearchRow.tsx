/**
 * ------------------------------------------------------------------
 *  Title    |  Quick settings: the Web search row
 *  Ref      |  NW1 · docs/search.md (The setting) · the Saver row (TX1b)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Choose who searches the web for this thread or for
 *           |  this notebook (the model itself, NVX Ancile's search,
 *           |  or nobody) from the panel you reach while you work, and
 *           |  see where the value in force comes from.
 *  How      |  WebSearchControl is the drawing and takes plain props,
 *           |  so the gallery shows every state. WebSearchRow reads the
 *           |  thread's, the notebook's and the workspace's stored
 *           |  values (GET /settings/:scope), resolves them the way
 *           |  Core does (contracts resolveWebSearch: the thread beats
 *           |  the notebook, the notebook beats everywhere), and writes
 *           |  to the level chosen (PUT /settings/thread:<id>). "Use
 *           |  the notebook's setting" removes the narrower value
 *           |  instead of copying it, so a later change to the wider
 *           |  one still applies: that is "inherit".
 *  Note     |  QU1: with no thread open the row is not shown (the
 *           |  default for every thread is Settings, Search the web),
 *           |  the level choice shows only inside a thread, and the
 *           |  private note speaks only where it matters (the model's
 *           |  own search chosen in a private scope). It is a privacy
 *           |  row, so it is read-only without this window's session.
 *           |  The panel's row grid and the Saver row's classes are
 *           |  reused: the layout is the same.
 * ------------------------------------------------------------------
 */

import { Button, Segmented } from '@nvx/aperture';
import {
  resolveWebSearch,
  WEB_SEARCH_CHOICES,
  WEB_SEARCH_PATH,
  type WebSearchLevel,
  type WebSearchMode,
  webSearchSourceWords,
} from '@nvx/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/api';
import { useThread } from '../lib/data';
import { useThreadIdFromRoute } from '../lib/models';
import { usePrivateOpen } from '../settings/privateOpen';
import { notify } from '../state/notify';
import { useDoc } from './SaverRow';
import { useSetting } from './useSetting';

export type WebSearchTarget = 'thread' | 'notebook';

export interface WebSearchControlProps {
  mode: WebSearchMode;
  level: WebSearchLevel;
  /** A thread is open: the value can differ for it. */
  inThread: boolean;
  /** The thread is in a notebook: the value can differ for the notebook. */
  hasNotebook: boolean;
  /** Where a change is written. */
  target: WebSearchTarget;
  /** The target level has a value of its own that "Use the … setting" would remove. */
  owns: boolean;
  /** The scope is private: the model's own search is never used here. */
  nativeBlocked: boolean;
  /** Read-only, with the reason on hover. */
  reason?: string | undefined;
  onMode: (m: WebSearchMode) => void;
  onTarget: (t: WebSearchTarget) => void;
  onClear: () => void;
}

const TARGETS = [
  { value: 'thread' as const, label: 'This thread' },
  { value: 'notebook' as const, label: 'This notebook' },
];

const OPTIONS = WEB_SEARCH_CHOICES.map((c) => ({ value: c.value, label: c.label }));

export function WebSearchControl(p: WebSearchControlProps) {
  const disabled = p.reason !== undefined;
  const fallback = p.target === 'thread' && p.hasNotebook ? 'the notebook’s' : 'the default';
  return (
    <div
      className="qs__row qs__saver qs__web"
      data-setting="privacy.webSearch"
      data-readonly={disabled ? '' : undefined}
    >
      <span className="qs__name">Web search</span>
      <fieldset className="st-ctl qs__ctl" disabled={disabled} title={p.reason}>
        <Segmented<WebSearchMode>
          label="Web search"
          value={p.mode}
          options={OPTIONS}
          onChange={p.onMode}
          size="sm"
        />
      </fieldset>
      {p.inThread ? (
        <fieldset className="st-ctl qs__saver-at" disabled={disabled} title={p.reason}>
          <Segmented<WebSearchTarget>
            label="Apply web search to"
            value={p.target}
            options={p.hasNotebook ? TARGETS : TARGETS.slice(0, 1)}
            onChange={p.onTarget}
            size="sm"
          />
        </fieldset>
      ) : null}
      {p.inThread ? (
        <span className="qs__saver-note qs__words" data-text="meta" data-level={p.level}>
          {webSearchSourceWords(p.level, { inThread: p.inThread, hasNotebook: p.hasNotebook })}
          {p.owns ? (
            <>
              {' '}
              <Button type="button" variant="link" disabled={disabled} onClick={p.onClear}>
                Use {fallback} setting
              </Button>
            </>
          ) : null}
        </span>
      ) : null}
      {p.nativeBlocked && p.mode === 'native' ? (
        <span className="qs__saver-note qs__words" data-text="meta" data-private="">
          Private here, so the model’s own search is not used. NVX Ancile’s search follows your private
          notebook settings.
        </span>
      ) : null}
    </div>
  );
}

export function WebSearchRow() {
  const threadId = useThreadIdFromRoute();
  const notebookId = useThread(threadId).data?.notebookId ?? null;
  const workspace = useSetting('privacy.webSearch');
  const [target, setTarget] = useState<WebSearchTarget>('thread');
  const isPrivate = usePrivateOpen((s) => s.open);
  const qc = useQueryClient();

  const threadScope = threadId ? `thread:${threadId}` : null;
  const notebookScope = notebookId ? `notebook:${notebookId}` : null;
  const thread = useDoc(threadScope);
  const notebook = useDoc(notebookScope);
  const { mode, level, nativeBlocked } = resolveWebSearch(
    { thread, notebook, everywhere: workspace.value },
    { private: isPrivate },
  );
  const at: WebSearchTarget = target === 'notebook' && notebookScope ? 'notebook' : 'thread';
  const scope = at === 'notebook' ? notebookScope : threadScope;
  const owns = Object.hasOwn((at === 'notebook' ? notebook : thread) ?? {}, WEB_SEARCH_PATH);

  const write = useMutation({
    mutationFn: (to: WebSearchMode | null) =>
      api.put(`/settings/${scope}`, {
        set: { [WEB_SEARCH_PATH]: to },
        author: { kind: 'you' },
        via: 'chip',
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['settings', 'doc'] }),
    onError: () =>
      notify({
        level: 'error',
        title: 'Web search was not changed',
        body: 'Core did not answer, or this window may not change it. Check that Core is running, then try again.',
      }),
  });

  // QU1: the panel carries this row only inside a thread; the default for every thread is in Settings.
  if (!threadId) return null;
  return (
    <WebSearchControl
      mode={mode}
      level={level}
      inThread
      hasNotebook={notebookScope !== null}
      target={at}
      owns={owns}
      nativeBlocked={nativeBlocked}
      reason={workspace.canWrite ? undefined : workspace.reason}
      onMode={(m) => scope && write.mutate(m)}
      onTarget={setTarget}
      onClear={() => write.mutate(null)}
    />
  );
}
