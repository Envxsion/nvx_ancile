/**
 * ------------------------------------------------------------------
 *  Title    |  Settings, Sources: Meaning search
 *  Ref      |  ROADMAP SR4 · docs/knowledge.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The choice behind "Use a multilingual model": which
 *           |  model matches your questions to passages by meaning,
 *           |  how far a switch has got, and Cancel or Resume while
 *           |  they apply.
 *  How      |  GET and PUT /knowledge/embeddings/config for the
 *           |  choice, GET /knowledge/embeddings for the job (kept
 *           |  live by the global stream, sources/embedder.ts). A
 *           |  model on this computer or your own network is chosen
 *           |  at once and re-embeds in the background. A provider or
 *           |  node shows its estimate first and is chosen from the
 *           |  dialog; without Pro the last entry shows the Pro card
 *           |  and changes nothing.
 *  Note     |  The status line is the only always-visible text this
 *           |  row adds, and it is violet only while a switch runs.
 *           |  Search keeps the old model until the new one is
 *           |  complete; a pause is a line, never an error toast.
 *           |  Private notebooks keep using a model on this computer
 *           |  whatever is chosen here; Core enforces that.
 * ------------------------------------------------------------------
 */

import { Button, Select } from '@nvx/aperture';
import { EmbeddingConfigView, EmbeddingEstimate, type EmbeddingOption } from '@nvx/contracts';
import { useMutation } from '@tanstack/react-query';
import { type CSSProperties, useContext, useEffect, useRef, useState } from 'react';
import { Hint } from '../help/Hint';
import { ApiCallError, api } from '../lib/api';
import { usd } from '../lib/format';
import { queryClient } from '../lib/query';
import { reportFailure } from '../ops/common';
import { ProNudge } from '../pro/ProNudge';
import { useProFeature } from '../pro/slot';
import { Block, matches, RowNote, SearchContext } from '../routes/settings/rows';
import { ConfirmDialog } from '../ui/Confirm';
import { LoadFailed } from '../ui/LoadFailed';
import { Skeleton } from '../ui/primitives';
import {
  cancelReembed,
  contextDetail,
  contextLine,
  EMBED_CONFIG_KEY,
  EMBED_CONFIG_PATH,
  EMBED_STATUS_KEY,
  embedControls,
  modelLabel,
  optionForKey,
  readFailure,
  resumeReembed,
  statusLine,
  suggestedOption,
  useEmbedConfig,
  useEmbedderFocus,
  useEmbedStatus,
  useEmbedStopped,
} from './embedder';
import '../styles/embedder.css';

export const EMBED_LABEL = 'Search model';
export const EMBED_KEYWORDS =
  'meaning search embedding embeddings semantic vector model bge multilingual languages ollama nomic fastembed re-embed reindex provider gpu node';

/** What the Pro card says, word for word (SR4). */
export const REMOTE_PRO_COPY =
  'Embedding with a cloud provider or your GPU node is part of Pro. Free embeds with models on this computer or your own network, such as Ollama.';

/** How long a request to show the row stays good for. */
const ASK_LIFETIME_MS = 30_000;

/** The last entry of the choice: it opens the Pro card where the licence does not unlock it. */
const REMOTE = '__remote__';
const REMOTE_LABEL = 'Provider or GPU node';

/** One entry of the choice: its name, then quiet tags. */
export function optionLabel(o: EmbeddingOption, suggested = false): string {
  const tags = [
    o.locked ? 'Pro' : null,
    o.multilingual ? 'Multilingual' : null,
    o.local ? (o.installed ? 'On this computer' : 'Not installed') : 'Provider or node',
    suggested ? 'Suggested' : null,
  ].filter((t): t is string => t !== null);
  return [o.name, ...tags].join(' · ');
}

const n = (v: number) => v.toLocaleString('en-GB');

/** Extra disk as a person reads it. */
export function diskWords(mb: number): string {
  if (mb < 1) return 'less than 1 MB';
  if (mb < 1024) return `about ${Math.round(mb)} MB`;
  return `about ${(mb / 1024).toFixed(1)} GB`;
}

/** What switching would take, line by line, for the dialog. */
export function estimateLines(e: EmbeddingEstimate): string[] {
  const lines = [
    `${n(e.passages)} ${e.passages === 1 ? 'passage' : 'passages'} to re-embed, about ${n(e.tokens)} tokens.`,
    `Needs ${diskWords(e.extra_disk_mb)} of extra disk until the old vectors are removed.`,
  ];
  if (e.node) {
    const minutes = e.node.minutes === null ? null : Math.max(1, Math.round(e.node.minutes));
    lines.push(
      `GPU node at ${usd(e.node.hourly_usd)} an hour${
        minutes === null
          ? ', time not known yet'
          : `, about ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`
      }.`,
    );
  } else if (e.cost_usd !== null) lines.push(`Estimated cost ${usd(e.cost_usd, e.cost_usd < 0.1 ? 3 : 2)}.`);
  else if (e.free) lines.push('No charge: it runs on this computer or your own network.');
  if (e.new_sources_note.trim()) lines.push(e.new_sources_note.trim());
  lines.push('Search keeps the old model until the new one is complete.');
  return lines;
}

/** The Pro card for a provider or node, in the free build and wherever the licence lapsed. */
function RemoteCard() {
  const { build, noSeat, loading } = useProFeature('embed_remote');
  if (loading) return <Skeleton lines={1} label="Checking Pro" />;
  return <ProNudge what={REMOTE_PRO_COPY} build={build} noSeat={noSeat} />;
}

export function EmbedderRow() {
  const q = useContext(SearchContext);
  const visible = matches(q, EMBED_LABEL, 'Meaning search', EMBED_KEYWORDS);
  const status = useEmbedStatus({ enabled: visible });
  const config = useEmbedConfig({ enabled: visible });
  const stopped = useEmbedStopped((s) => s.stopped);
  const request = useEmbedderFocus((s) => s.request);
  // An entry shown in the choice that is not the saved one: the Pro card's, or the dialog's.
  const [pick, setPick] = useState<string | null>(null);
  const [showPro, setShowPro] = useState(false);
  const [suggested, setSuggested] = useState<string | null>(null);
  const [pending, setPending] = useState<{ option: EmbeddingOption; estimate: EmbeddingEstimate } | null>(
    null,
  );
  const [estimating, setEstimating] = useState(false);
  const [acting, setActing] = useState<'cancel' | 'resume' | null>(null);
  // The dialog closes after it confirms; only a dialog that was dismissed gives the choice back.
  const confirmed = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const selectRef = useRef<HTMLSelectElement>(null);

  const save = useMutation({
    mutationFn: (v: { model_id: string; estimate_id?: string }) =>
      api.put<EmbeddingConfigView>(EMBED_CONFIG_PATH, v, EmbeddingConfigView),
    onSuccess: (view) => {
      queryClient.setQueryData(EMBED_CONFIG_KEY, view);
      useEmbedStopped.getState().set(null);
      setPick(null);
      // The job starts at once; the stream will say so, and this does not wait for it.
      void queryClient.invalidateQueries({ queryKey: EMBED_STATUS_KEY });
      void queryClient.invalidateQueries({ queryKey: ['notebook-languages'] });
    },
    onError: (error) => {
      setPick(null);
      // A lapsed licence is the Pro card's to explain, not a failed save.
      if (error instanceof ApiCallError && error.body.error.code === 'pro.feature_required')
        return setShowPro(true);
      reportFailure(error, 'Switching the meaning-search model');
    },
  });

  const cfg = config.data;
  const job = status.data;
  const options = cfg?.options ?? [];
  const ready = visible && !!cfg && !!job;

  // Asked for from outside Settings (the palette, the mixed-language hint): show the row and its choice.
  // biome-ignore lint/correctness/useExhaustiveDependencies: acts once per request, when the row can take focus
  useEffect(() => {
    if (!request || !ready) return;
    useEmbedderFocus.getState().clear();
    // A request the row could not act on at the time (Knowledge was down) is not acted on much later.
    if (Date.now() - request.at > ASK_LIFETIME_MS) return;
    setSuggested(request.model ? (suggestedOption(request.model, options)?.model_id ?? null) : null);
    rootRef.current?.scrollIntoView?.({ block: 'center' });
    selectRef.current?.focus();
  }, [request, ready]);

  if (!visible) return null;

  const choose = async (value: string) => {
    setSuggested(null);
    if (!cfg) return;
    if (value === REMOTE) {
      setPick(REMOTE);
      return setShowPro(true);
    }
    const option = options.find((o) => o.model_id === value);
    if (!option) return;
    if (option.locked) {
      setPick(option.model_id);
      return setShowPro(true);
    }
    setShowPro(false);
    if (option.model_id === cfg.model_id) return setPick(null);
    // A model on this computer or your network costs nothing and does not leave: choose it now.
    if (option.local) {
      setPick(option.model_id);
      return save.mutate({ model_id: option.model_id });
    }
    // Anything else shows what it would take first.
    setPick(option.model_id);
    setEstimating(true);
    try {
      const estimate = await api.get<EmbeddingEstimate>(
        `/knowledge/embeddings/estimate?model=${encodeURIComponent(option.model_id)}`,
        EmbeddingEstimate,
      );
      setPending({ option, estimate });
    } catch (error) {
      setPick(null);
      reportFailure(error, 'The estimate');
    } finally {
      setEstimating(false);
    }
  };

  const act = async (what: 'cancel' | 'resume') => {
    setActing(what);
    try {
      await (what === 'cancel' ? cancelReembed() : resumeReembed());
    } finally {
      setActing(null);
    }
  };

  const label = (key: string | null) => modelLabel(key, options);
  const line = job ? statusLine(job, label, stopped) : null;
  const second = job ? contextLine(job.context) : null;
  const controls = embedControls(job, stopped);
  const activeOption = job ? optionForKey(job.active_model_key, options) : undefined;
  const suggestion = suggested ? options.find((o) => o.model_id === suggested) : undefined;
  const selected = pick ?? cfg?.model_id ?? '';

  return (
    <Block title="Meaning search">
      <div className="setting embed-row" ref={rootRef}>
        <div className="setting__words">
          <div className="setting__label">
            <label htmlFor="embed-model">{EMBED_LABEL}</label>
            <Hint id="setting-sources-embedder" title="Meaning search" article="search-by-meaning">
              Finds passages by what they mean, so a question about cars also finds a passage about
              automobiles. Switching the model re-embeds your sources in the background, and search keeps the
              old model until the new one is complete. Private notebooks always use a model on this computer.
            </Hint>
          </div>
          {suggestion ? (
            <RowNote>Suggested for sources in several languages: {suggestion.name}.</RowNote>
          ) : null}
          {ready ? (
            <div className="embed-status" role="status">
              {line ? (
                <p className="embed-status__line" data-live={line.live || undefined}>
                  {line.text}
                </p>
              ) : null}
              {line?.percent != null ? (
                <div
                  className="embed-status__bar"
                  role="progressbar"
                  aria-label="Re-embedding"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={line.percent}
                  aria-valuetext={`${line.percent}%`}
                  style={{ '--p': line.percent / 100 } as CSSProperties}
                >
                  <span className="embed-status__fill" />
                </div>
              ) : null}
              {second ? <p className="embed-status__line embed-status__line--second">{second}</p> : null}
            </div>
          ) : null}
          {ready && cfg && job ? (
            <details className="embed-details">
              <summary>Details</summary>
              <dl className="embed-details__list">
                <dt>Model key</dt>
                <dd data-num>{job.active_model_key ?? 'None yet'}</dd>
                {activeOption?.dim ? (
                  <>
                    <dt>Dimension</dt>
                    <dd data-num>{activeOption.dim}</dd>
                  </>
                ) : null}
              </dl>
              <p>Private notebooks use {cfg.local_name} on this computer.</p>
              <p>{contextDetail(job.context)}</p>
              {activeOption?.note ? <p>{activeOption.note}</p> : null}
            </details>
          ) : null}
        </div>
        <div className="setting__control embed-row__control">
          {status.isError && !job ? (
            <LoadFailed
              error={readFailure(status.error)}
              what="The meaning-search model"
              onRetry={() => status.refetch()}
              compact
            />
          ) : config.isError && !cfg ? (
            <LoadFailed
              error={readFailure(config.error)}
              what="The meaning-search models"
              onRetry={() => config.refetch()}
              compact
            />
          ) : !ready || !cfg ? (
            <Skeleton lines={1} label="Checking the meaning-search model" />
          ) : (
            <>
              <Select
                id="embed-model"
                ref={selectRef}
                className="embed-row__select"
                value={selected}
                disabled={save.isPending || estimating}
                onChange={(e) => void choose(e.target.value)}
              >
                {options.map((o) => (
                  <option
                    key={o.model_id}
                    value={o.model_id}
                    data-locked={o.locked || undefined}
                    data-installed={o.installed || undefined}
                  >
                    {optionLabel(o, o.model_id === suggested)}
                  </option>
                ))}
                {cfg.remote_unlocked ? null : (
                  <option value={REMOTE} data-locked>
                    {REMOTE_LABEL}
                  </option>
                )}
              </Select>
              {controls.cancel ? (
                <Button
                  type="button"
                  size="sm"
                  aria-label="Cancel re-embedding"
                  disabled={acting !== null}
                  data-busy={acting === 'cancel' || undefined}
                  onClick={() => void act('cancel')}
                >
                  Cancel
                </Button>
              ) : null}
              {controls.resume ? (
                <Button
                  type="button"
                  size="sm"
                  aria-label="Resume re-embedding"
                  disabled={acting !== null}
                  data-busy={acting === 'resume' || undefined}
                  onClick={() => void act('resume')}
                >
                  Resume
                </Button>
              ) : null}
            </>
          )}
        </div>
      </div>
      {showPro && cfg && !cfg.remote_unlocked ? (
        <div className="setting embed-pro" data-stack>
          <RemoteCard />
        </div>
      ) : null}
      <ConfirmDialog
        copy={
          pending
            ? {
                title: `Switch meaning search to ${pending.option.name}?`,
                body: (
                  <ul className="embed-estimate">
                    {estimateLines(pending.estimate).map((l) => (
                      <li key={l}>{l}</li>
                    ))}
                  </ul>
                ),
                action: 'Switch and re-embed',
                tone: 'primary',
              }
            : null
        }
        onConfirm={() => {
          confirmed.current = true;
          if (pending)
            save.mutate({
              model_id: pending.option.model_id,
              estimate_id: pending.estimate.estimate_id,
            });
        }}
        onClose={() => {
          setPending(null);
          if (!confirmed.current) setPick(null);
          confirmed.current = false;
        }}
      />
    </Block>
  );
}
