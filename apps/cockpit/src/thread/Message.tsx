/**
 * ------------------------------------------------------------------
 *  Title    |  Message
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One turn of the conversation, with everything you can
 *           |  do to it one hover (or one key) away.
 *  How      |  User turns sit on a quiet plate on the answer's left
 *           |  edge; the assistant writes on the page itself at
 *           |  reading measure, so the answer, not the chrome, is the
 *           |  loudest thing. The footer is one quiet line (time,
 *           |  route, confidence, cost) that shows on hover and on
 *           |  keyboard focus, always on touch, and stays when a
 *           |  fact-check failed or found a contradiction. The model
 *           |  is named only when it changed. Each row pads itself
 *           |  (styles/thread.css).
 *  Note     |  Messages from Core render their parts (Parts.tsx);
 *           |  demo fixtures render hand-built blocks with claims.
 * ------------------------------------------------------------------
 */

import { Button, buttonClass, IconButton } from '@nvx/aperture';
import type { RetrievalTrace } from '@nvx/contracts';
import { Link } from '@tanstack/react-router';
import { type CSSProperties, memo, type ReactNode, useMemo, useRef, useState } from 'react';
import { InlineApproval } from '../approvals/InlineApproval';
import { UnknownMark } from '../claudecode/ThreadMarker';
import { StartNodeButton } from '../compute/StartNodeButton';
import { WakingNotice } from '../compute/WakingNotice';
import { PackSeam } from '../handoff/PackSeam';
import { useBinding } from '../keys/dispatch';
import { useFactcheck, useProgress } from '../lib/factcheck';
import { hueVar, modelById, modelName, percent, stamp, usd } from '../lib/format';
import { partsText, reasonWords, unknownCount, unknownKinds } from '../lib/mappers';
import { settingsAt } from '../lib/settingsAt';
import { AnswerContext } from '../lib/threadContext';
import { editMessage, regenerate, sendMessage, showVersion, stopMessage } from '../lib/turns';
import type { Block, CitationView, MessageView, Span } from '../lib/types';
import { messageMenuFor } from '../menus/bindings/message';
import { useObjectMenu } from '../menus/useObjectMenu';
import { tierPayerWords } from '../models/billing';
import { aliasAnswered } from '../models/lines';
import { familyShape } from '../models/mark';
import { receiptFacts } from '../receipt/facts';
import { ReceiptStrip } from '../receipt/ReceiptStrip';
import { usePrefs } from '../state/prefs';
import { useSelectionCheck } from '../state/selectionCheck';
import { useUi } from '../state/ui';
import { surfaceAnswered } from '../surfaces/answerText';
import { Icon } from '../ui/Icon';
import { lazyHost } from '../ui/lazyHost';
import { claudeCodeCostWords, isClaudeCodeModel } from '../usage/planCost';
import { BeamMembers } from './BeamMembers';
import { CiteProvider } from './Citations';
import { Cite, Claim, ClaimsProvider } from './Claims';
import { FactcheckChip } from './Factcheck';
import { regenerateRoute } from './flowActions';
import { InterruptedNote } from './InterruptedNote';
import { LabChanges } from './LabChanges';
import { LiveFooter } from './LiveFooter';
import { MemoryTray } from './MemoryTray';
import { MessageActions } from './MessageActions';
import { SeamActions } from './ModelSeam';
import { useModelGoneStore } from './model-gone-store';
import { Parts } from './Parts';
import { SavedNote } from './SavedNote';
import { SelectionToolbar } from './SelectionToolbar';
import { SteerNotes } from './SteerNotes';
import { useLiveTeam } from './teamworkState';
import { RunUndoLazy } from './UndoLazy';
import { useHighlight } from './useHighlight';
import { displayUserParts } from './userText';

// Closed, a receipt takes no room, and a flow's fold is a one-line header: both load after the
// first paint (preloaded when idle, main.tsx), so neither is in the first download (ROADMAP P1).
export const loadReceipt = () => import('../receipt/Receipt');
export const loadTeamwork = () => import('./Teamwork');
const Receipt = lazyHost(loadReceipt, 'Receipt');
const Teamwork = lazyHost(loadTeamwork, 'Teamwork', <div style={{ minHeight: 38 }} aria-hidden="true" />);
// The fact-check card for a highlighted claim: nothing of it loads until a highlight is checked.
const FactcheckCard = lazyHost(() => import('./FactcheckCard'), 'FactcheckCard');

function renderSpans(spans: Span[], citations: CitationView[] | undefined): ReactNode[] {
  return spans.map((s, i) => {
    const key = `${i}-${s.text.slice(0, 8)}`;
    if (s.cite !== undefined)
      return <Cite key={key} marker={s.cite} citation={citations?.find((c) => c.marker === s.cite)} />;
    if (s.code) return <code key={key}>{s.text}</code>;
    if (s.claim)
      return (
        <Claim key={key} id={s.claim.id} verdict={s.claim.verdict}>
          {s.text}
        </Claim>
      );
    return <span key={key}>{s.text}</span>;
  });
}

function renderBlock(b: Block, i: number, citations: CitationView[] | undefined) {
  if (b.kind === 'h') return <h3 key={i}>{b.text}</h3>;
  if (b.kind === 'ul')
    return (
      <ul key={i}>
        {b.items.map((item, j) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: items are positional in a fixed answer
          <li key={j}>{renderSpans(item, citations)}</li>
        ))}
      </ul>
    );
  return <p key={i}>{renderSpans(b.spans, citations)}</p>;
}

/** Under a grounded answer: what it drew on, and the seal when every paragraph cites. */
function Grounding({ trace, onWhy }: { trace: RetrievalTrace; onWhy: () => void }) {
  const cited = trace.hits.filter((h) => h.cited);
  const sources = new Set(cited.map((h) => h.source_title));
  if (!trace.hits.length)
    return (
      <p className="grounding grounding--none">
        <Icon name="sources" size={12} />
        <span>No source in this notebook matched the question.</span>
      </p>
    );
  return (
    <button type="button" className="grounding" onClick={onWhy} data-sealed={trace.grounded || undefined}>
      {trace.grounded ? (
        <span className="grounding__seal gilt-ink" aria-hidden="true">
          <Icon name="seal" size={13} />
        </span>
      ) : (
        <Icon name="sources" size={12} />
      )}
      <span>
        {trace.grounded
          ? 'Every statement cited'
          : cited.length
            ? 'Partly from sources'
            : 'Not from the sources'}
        {cited.length
          ? ` · ${cited.length} ${cited.length === 1 ? 'passage' : 'passages'} from ${sources.size} ${sources.size === 1 ? 'source' : 'sources'}`
          : ''}
      </span>
      <span className="grounding__why">Receipt</span>
    </button>
  );
}

/** The way out of a failed answer: where to fix it, and trying again. */
function ErrorActions({ m, threadId }: { m: MessageView; threadId: string }) {
  if (!m.parts || !m.parentId) return null;
  const toModels = /Settings → Models/.test(m.error?.hint ?? '');
  const flow = m.provenance?.flow;
  return (
    <div className="msg__error-actions">
      {m.error?.code === 'compute.node_stopped' ? <StartNodeButton /> : null}
      {toModels ? (
        <Link
          {...settingsAt('models', 'modelsList')}
          className={buttonClass({ variant: 'primary', size: 'sm' })}
        >
          Open Models
        </Link>
      ) : null}
      {flow?.flow_id ? (
        <Link to="/flows/$flowId" params={{ flowId: flow.flow_id }} className={buttonClass({ size: 'sm' })}>
          Open the flow
        </Link>
      ) : null}
      {m.error?.options?.map((o) => (
        <Button
          key={o.model_id}
          type="button"
          variant="primary"
          size="sm"
          title={o.price}
          onClick={() => void regenerate(threadId, m, o.model_id)}
        >
          Try with {o.name}
        </Button>
      ))}
      {m.error?.options?.length ? (
        <Button
          type="button"
          size="sm"
          onClick={() =>
            useModelGoneStore.getState().set(threadId, {
              modelId: m.modelId ?? '',
              suggested: m.error?.options?.[0]?.model_id ?? null,
              again: (model) => regenerate(threadId, m, model),
              words: {
                heading: 'Pick a model for this answer.',
                body: 'The model you chose could not answer. Pick another and it will be asked again.',
              },
            })
          }
        >
          Pick another model
        </Button>
      ) : null}
      <Button
        type="button"
        size="sm"
        onClick={() => void (flow ? regenerateRoute(threadId, m.id, 'again') : regenerate(threadId, m))}
      >
        Try again
      </Button>
    </div>
  );
}

/** The message carries its own seam line saying who answered and why (Parts.tsx). */
const saysWhoAnswered = (parts: MessageView['parts']) =>
  !!parts?.some((p) => p.type === 'seam' && p.kind === 'answered_by');

/**
 * Under an answer that stopped at the output limit: said once, quietly, with the
 * way on. Continue sends a short "continue" as your next message in the thread.
 */
function CutOff({ m, threadId }: { m: MessageView; threadId: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <p className="msg__cutoff mute">
      Cut off at the length limit.{' '}
      <Button
        type="button"
        variant="link"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void sendMessage({
            threadId,
            parentId: m.id,
            text: 'Continue from where you were cut off.',
            ...(m.modelId && { model: m.modelId }),
          }).finally(() => setBusy(false));
        }}
      >
        Continue
      </Button>
    </p>
  );
}

/** When it was said, as Settings → Reading → Times asks; nothing when hidden. */
function Stamp({ iso }: { iso: string }) {
  const mode = usePrefs((s) => s.prefs.reading.timestamps);
  const text = stamp(iso, mode);
  if (!text) return null;
  const full = new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <time className="msg__time" dateTime={iso} title={full} data-num>
      {text}
    </time>
  );
}

/** Where an answer's context came from, when that is not just this path. */
function ProvenanceMarks({ m }: { m: MessageView }) {
  const p = m.provenance;
  const merged = p?.merged_from;
  return (
    <>
      {p?.compaction ? (
        <span
          className="msg__mark"
          title={`Older messages were read as a summary: about ${(p.compaction.tokens_before - p.compaction.tokens_after).toLocaleString('en-GB')} tokens lighter.`}
        >
          <Icon name="zap" size={11} />
          {p.compaction.auto ? 'Compacted to fit' : 'Read a summary of earlier turns'}
        </span>
      ) : null}
      {merged ? (
        <span className="msg__mark" title="Copied into this thread by a merge.">
          <Icon name="merge" size={11} />
          {p?.synthesized
            ? 'Combined from two branches'
            : !Array.isArray(merged) && merged.side && merged.side !== 'shared'
              ? `From branch ${merged.side.toUpperCase()}`
              : 'From before the split'}
        </span>
      ) : null}
    </>
  );
}

/**
 * The cost line, without rounding a real cost down to "$0.000". Claude
 * Code bills the account it is signed into, so its answers say "Included
 * in your Claude plan" (or where an API sign-in bills), never a price that
 * reads like a bill (usage/planCost.ts).
 */
export function costText(
  usdCost: number,
  modelId?: string | null,
  claude?: { answer: boolean; billedTo: string | null },
): string {
  if (claude?.answer || isClaudeCodeModel(modelId))
    return claudeCodeCostWords(usdCost, claude?.billedTo ?? null);
  if (usdCost > 0 && usdCost < 0.001) return 'under $0.001';
  return usd(usdCost, usdCost < 0.1 ? 3 : 2);
}

/** Your message folds past this many lines (or characters), with Show all. */
export const USER_LINES = 12;
const USER_CHARS = 1600;

/**
 * Memoised: while one answer streams, the thread re-renders on every token,
 * and without this every finished message re-parsed its markdown each time.
 */
export const Message = memo(function Message({
  m,
  threadId,
  selected,
  onSelect,
  waiting = false,
  liveModelName,
  approvalId = null,
  approvals,
  showModel = true,
  seam = false,
  flash = false,
}: {
  /** MI1: the answering model changed here, so the header carries the seam (a hairline and two choices). */
  seam?: boolean;
  /** The address pointed at this message: a ring comes and goes once (styles/window.css). */
  flash?: boolean;
  /** Name the model above the answer: only when it changed from the answer before, or a fallback wrote it. */
  showModel?: boolean;
  /** Every approval this answer waits on, by tool call. */
  approvals?: Record<string, string> | undefined;
  m: MessageView;
  threadId: string;
  selected: boolean;
  /** Called with this message's id; stable, so finished messages skip re-rendering. */
  onSelect: (id: string) => void;
  /** Paused on an approval right now. */
  waiting?: boolean;
  /** The writing model's name from the run, before the model list knows it. */
  liveModelName?: string | null;
  /** The approval this message is paused on: the card in the thread answers it, and Review opens exactly it. */
  approvalId?: string | null;
}) {
  const model = modelById(m.modelId);
  const waitingCount = approvals ? Object.keys(approvals).length : 0;
  // Pending (queued, not started yet) reads as writing: it shows the dots and
  // Stop, never "paused until you decide", which is only for approvals.
  const streaming = m.status === 'streaming' || m.status === 'pending';
  // Right-click, the menu key and a long press: the message's one menu, built by its action bar.
  const menu = useObjectMenu(() => messageMenuFor(m.id));
  const answerInfo = useMemo(
    () => (m.role === 'assistant' ? { messageId: m.id, createdAt: m.createdAt, streaming } : null),
    [m.role, m.id, m.createdAt, streaming],
  );
  const unfinished = streaming;
  const name = model?.name ?? m.modelName ?? liveModelName ?? null;
  const sib = m.siblings;
  const demo = useUi((s) => s.demo);
  // Fetch a fact-check only for answers known to have one, or one starting now.
  const progress = useProgress(m.id);
  const checked = !demo && m.role === 'assistant' && (!!m.provenance?.factcheck || !!progress);
  const fc = useFactcheck(m.id, checked).data;
  const claims = fc?.status === 'done' ? fc.claims : undefined;
  const team = useLiveTeam(m.id);
  const flow = m.provenance?.flow;
  const hasText = (m.parts ?? []).some((p) => (p.type === 'text' && p.text) || p.type === 'tool_call');
  const showCost = usePrefs((s) => s.prefs.reading.cost);
  // The receipt's strip stands where the cost line was; it appears once the answer is done.
  const receipt = m.role === 'assistant' && !streaming ? receiptFacts(m) : null;
  // "When finished": the answer is held back until it is whole.
  const whole = usePrefs((s) => s.prefs.reading.streaming === 'whole');
  const writingHidden = streaming && whole && hasText;

  const [editing, setEditing] = useState(false);
  const article = useRef<HTMLElement>(null);
  // Highlight any words in this message (an answer, or your own) to fact-check just them (FC3).
  const hasWords = (m.parts ?? []).some((p) => p.type === 'text' && p.text);
  useHighlight(article, {
    messageId: m.id,
    threadId,
    enabled: !demo && !streaming && !editing && hasWords && !m.cc,
  });
  const cardOpen = useSelectionCheck((s) => s.card?.messageId === m.id);
  const barUp = useSelectionCheck((s) => s.toolbar?.messageId === m.id);
  // F checks the highlight. An answer's own F (check it all) is in MessageActions, which defers to a highlight.
  useBinding(
    'message.factcheck',
    () => {
      const h = useSelectionCheck.getState().toolbar;
      if (h?.messageId === m.id) useSelectionCheck.getState().openCard(h);
    },
    m.role === 'user' && barUp,
  );
  const [hovered, setHovered] = useState(false);
  const [draft, setDraft] = useState('');
  // A long paste (a log, a file) starts at a dozen lines, the rest one click away.
  const [showAll, setShowAll] = useState(false);
  const userText = m.role === 'user' ? partsText(m.parts) : '';
  // A pasted log in your message reads as the block it was, not as prose.
  const shownParts = useMemo(
    () => (m.role === 'user' && m.parts ? displayUserParts(m.parts) : m.parts),
    [m.role, m.parts],
  );
  const userLines = userText ? userText.split('\n').length : 0;
  const clampable = userLines > USER_LINES || userText.length > USER_CHARS;
  const clamped = clampable && !showAll;

  const go = (delta: number) => {
    const id = sib?.ids?.[sib.index - 1 + delta];
    if (id) void showVersion(threadId, id);
  };
  useBinding('sibling.prev', () => go(-1), selected && !!sib);
  useBinding('sibling.next', () => go(1), selected && !!sib);

  const startEdit = () => {
    setDraft(partsText(m.parts));
    setEditing(true);
  };

  const submitEdit = async () => {
    const text = draft.trim();
    if (!text || text === partsText(m.parts).trim()) return setEditing(false);
    if (await editMessage(threadId, m, text)) setEditing(false);
  };

  // An answer given in a card the model showed: the card above already shows what was sent.
  if (m.role === 'user' && surfaceAnswered(userText)) return null;
  return (
    <article
      ref={article}
      {...menu.bind}
      className="msg"
      data-role={m.role}
      data-selected={selected || undefined}
      data-flash={flash || undefined}
      data-status={m.status}
      aria-label={m.role === 'user' ? 'You' : (name ?? 'Assistant')}
      aria-busy={streaming || undefined}
      onFocus={() => onSelect(m.id)}
      onPointerDown={(e) => {
        onSelect(m.id);
        menu.bind.onPointerDown(e);
      }}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
    >
      {(m.role === 'assistant' && (showModel || !!m.fallback)) || sib ? (
        <header className="msg__head">
          {m.role === 'assistant' && name && (showModel || !!m.fallback) ? (
            <span
              className="msg-model"
              data-shape={familyShape(model?.family)}
              style={{ '--hue': hueVar(model?.hue ?? 'chalk') } as CSSProperties}
            >
              {name}
            </span>
          ) : null}
          {seam && m.modelId ? (
            <SeamActions threadId={threadId} modelId={m.modelId} handover={m.provenance?.handover ?? null} />
          ) : null}
          {sib ? (
            <span className="siblings" role="group" aria-label="Versions of this message">
              <IconButton
                type="button"
                size="xs"
                label="Previous version"
                disabled={sib.index <= 1 || !sib.ids}
                onClick={() => go(-1)}
              >
                <Icon name="chevronLeft" size={12} />
              </IconButton>
              <span data-num>
                {sib.index} / {sib.count}
              </span>
              <IconButton
                type="button"
                size="xs"
                label="Next version"
                disabled={sib.index >= sib.count || !sib.ids}
                onClick={() => go(1)}
              >
                <Icon name="chevronRight" size={12} />
              </IconButton>
            </span>
          ) : null}
        </header>
      ) : null}

      {m.role === 'assistant' && !demo && (m.provenance?.flow || team) ? (
        <Teamwork m={m} threadId={threadId} />
      ) : null}

      {m.role === 'assistant' && m.provenance?.retrieval && !streaming && m.status !== 'error' ? (
        <Grounding trace={m.provenance.retrieval} onWhy={() => useUi.getState().showReceipt(m.id)} />
      ) : null}

      {m.role === 'assistant' &&
      m.fallback &&
      !streaming &&
      !aliasAnswered(m.fallback.from, m.modelId) &&
      !saysWhoAnswered(m.parts) ? (
        <p
          className="msg__fallback"
          title="NVX Ancile switched models without interrupting you. Open the receipt for the details."
        >
          <Icon name="model" size={12} />
          <span>
            Answered by {modelName(m.modelId)} because {modelName(m.fallback.from)}{' '}
            {reasonWords(m.fallback.reason)}
          </span>
        </p>
      ) : null}

      {editing ? (
        <form
          className="msg__edit"
          onSubmit={(e) => {
            e.preventDefault();
            void submitEdit();
          }}
        >
          <label className="sr-only" htmlFor={`edit-${m.id}`}>
            Edit your message
          </label>
          <textarea
            id={`edit-${m.id}`}
            className="composer__input"
            value={draft}
            rows={Math.min(10, Math.max(2, draft.split('\n').length))}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void submitEdit();
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                setEditing(false);
              }
            }}
            // biome-ignore lint/a11y/noAutofocus: the person just asked to edit this message
            autoFocus
          />
          <p className="msg__edit-note mute">
            Sending starts a new version. The original stays one click away.
          </p>
          <div className="msg__edit-actions">
            <Button type="button" size="sm" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm">
              Send edit
            </Button>
          </div>
        </form>
      ) : null}

      <div
        className="msg__body"
        tabIndex={-1}
        hidden={editing}
        dir="auto"
        data-clamped={clamped || undefined}
      >
        {shownParts ? (
          <CiteProvider parts={shownParts} trace={m.provenance?.retrieval} messageId={m.id}>
            <ClaimsProvider messageId={m.id} claims={claims}>
              <AnswerContext.Provider value={answerInfo}>
                <Parts
                  parts={shownParts}
                  streaming={streaming}
                  waiting={waiting}
                  approvals={approvals}
                  claims={claims}
                  holdText={streaming && whole}
                  subagents={m.subagents}
                  messageId={m.id}
                  threadId={threadId}
                />
              </AnswerContext.Provider>
            </ClaimsProvider>
          </CiteProvider>
        ) : (
          m.blocks.map((b, i) => renderBlock(b, i, m.citations))
        )}
        {streaming && !waiting && (!hasText || writingHidden) ? (
          <p className="msg__thinking">
            <span className="dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            {writingHidden
              ? name
                ? `${name} is writing`
                : 'Writing'
              : name
                ? `${name} is thinking`
                : 'Thinking'}
          </p>
        ) : null}
      </div>
      {clampable && !editing ? (
        <Button
          type="button"
          variant="link"
          className="msg__more"
          aria-expanded={!clamped}
          onClick={() => setShowAll((x) => !x)}
        >
          <Icon name={clamped ? 'chevronDown' : 'chevronRight'} size={11} />
          {!clamped
            ? 'Show less'
            : userLines > USER_LINES
              ? `Show all ${userLines.toLocaleString('en-GB')} lines`
              : 'Show all'}
        </Button>
      ) : null}

      {m.role === 'assistant' && !streaming && !demo ? (
        <BeamMembers provenance={m.provenance} threadId={threadId} />
      ) : null}

      {unknownCount(m.provenance) > 0 ? (
        <UnknownMark count={unknownCount(m.provenance)} types={unknownKinds(m.provenance)} />
      ) : null}

      {streaming ? <WakingNotice messageId={m.id} /> : null}

      {waiting ? <InlineApproval approvalId={approvalId} count={waitingCount} /> : null}

      {streaming ? (
        <LiveFooter
          messageId={m.id}
          waiting={waiting}
          onStop={waiting ? undefined : () => void stopMessage(m.id, threadId)}
        />
      ) : null}

      {m.lab && !streaming ? (
        <LabChanges runId={m.lab.runId} undone={m.lab.undone} threadId={threadId} />
      ) : null}

      {m.role === 'assistant' && m.runId && !streaming && !demo ? (
        <RunUndoLazy runId={m.runId} threadId={threadId} button={!m.lab} />
      ) : null}

      {m.role === 'assistant' && !streaming && m.provenance?.images_not_shown?.length ? (
        <p className="msg__note mute">{m.provenance.images_not_shown.join(' ')}</p>
      ) : null}

      {m.role === 'assistant' && !streaming && m.provenance?.cut_off && m.status !== 'error' ? (
        <CutOff m={m} threadId={threadId} />
      ) : null}

      {m.role === 'assistant' && !streaming && m.provenance?.interrupted && m.status !== 'error' ? (
        <InterruptedNote
          at={m.provenance.interrupted.at}
          threadId={threadId}
          messageId={m.id}
          modelId={m.modelId}
        />
      ) : null}

      {m.role === 'assistant' && m.status === 'error' ? (
        <div className="msg__error" role="alert">
          <Icon name="warn" size={14} />
          <div>
            <p className="msg__error-title">{m.error?.title ?? 'This answer could not be finished'}</p>
            <p className="msg__error-hint">
              {m.error?.hint ?? 'Regenerate to try again, or pick another model.'}
            </p>
            <ErrorActions m={m} threadId={threadId} />
          </div>
        </div>
      ) : null}

      {m.role === 'assistant' &&
      !streaming &&
      (m.status === 'complete' || m.status === 'stopped' || m.status === undefined) ? (
        <footer
          className="msg__foot"
          data-alert={
            fc?.status === 'failed' || (fc?.status === 'done' && fc.counts.contradicted > 0) || undefined
          }
        >
          <Stamp iso={m.createdAt} />
          {m.status === 'stopped' ? (
            <span className="mute" data-text="meta">
              Stopped
            </span>
          ) : null}
          <ProvenanceMarks m={m} />
          {flow ? (
            <button
              type="button"
              className="msg__route"
              title={`Answered by the flow "${flow.name}", version ${flow.version}. Open the receipt for the route.`}
              onClick={() => useUi.getState().showReceipt(m.id)}
            >
              <Icon name="tree" size={11} />
              {flow.name} <span data-num>v{flow.version}</span>
            </button>
          ) : null}
          {checked ? <FactcheckChip messageId={m.id} factcheck={fc} progress={progress} /> : null}
          {!checked && m.confidence !== undefined ? (
            <span
              className="msg__conf"
              data-level={m.confidence >= 0.75 ? 'high' : m.confidence >= 0.5 ? 'mid' : 'low'}
            >
              <Icon name="factcheck" size={12} />
              <span data-num>{percent(m.confidence)}</span> grounded
            </span>
          ) : null}
          {receipt ? <ReceiptStrip messageId={m.id} facts={receipt} showCost={showCost} /> : null}
          {model && tierPayerWords(model) ? (
            // QU1: tier and payer are in the quiet line, which shows on hover and focus only; last, so they
            // take what room is left and never start a line of their own.
            <span className="msg__who mute" data-text="meta">
              {tierPayerWords(model)}
            </span>
          ) : null}
        </footer>
      ) : null}

      {m.role === 'assistant' && !streaming ? <Receipt m={m} threadId={threadId} /> : null}

      {m.role === 'user' && !editing ? (
        <footer className="msg__foot msg__foot--user">
          <Stamp iso={m.createdAt} />
        </footer>
      ) : null}

      {m.role === 'user' && !editing ? <SavedNote messageId={m.id} /> : null}
      {m.role === 'user' && m.provenance?.handoff_pack ? <PackSeam seed={m.provenance.handoff_pack} /> : null}
      {m.role === 'assistant' && !streaming ? <SteerNotes provenance={m.provenance} /> : null}

      {m.role === 'assistant' && (team || flow) ? (
        <MemoryTray
          runId={m.runId ?? null}
          startedAt={Date.parse(team?.startedAt ?? flow?.steps[0]?.started_at ?? m.createdAt) - 1_000}
          endedAt={streaming ? null : Date.parse(team?.startedAt ?? m.createdAt) + (team?.ms ?? 60_000)}
        />
      ) : null}

      <SelectionToolbar messageId={m.id} />
      {menu.node}
      {cardOpen ? <FactcheckCard messageId={m.id} /> : null}

      <MessageActions
        message={m}
        threadId={threadId}
        visible={(selected || hovered) && !unfinished && !editing}
        armed={selected && !unfinished && !editing}
        onEdit={startEdit}
      />
    </article>
  );
});
