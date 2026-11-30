/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: the answer, in the bar
 *  Ref      |  K4a · item 1 · DESIGN §13.11
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Show one answer where the list was: the question, who
 *           |  is answering and where (a model on this computer, or
 *           |  not), the words as they arrive, the sources they cite,
 *           |  and what to do next: open it as a thread, or go back.
 *  How      |  Drawn from an AskState and nothing else, so each state
 *           |  (asking, streaming, done, a private notebook with no
 *           |  model of its own, an error) has a story. The answer is
 *           |  text: a [1] in it becomes a button that opens that
 *           |  source, and nothing in it is run or drawn as markup.
 *  Note     |  Quiet (QU1): the model line and the cost show only once
 *           |  there is an answer; the sources are one line each.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { KeystoneCitation } from '@nvx/contracts';
import { lazy, type ReactNode, type RefObject, Suspense, useEffect, useRef } from 'react';
import { Icon } from '../ui/Icon';
import { NoteMarkdown } from '../ui/LiteMarkdown';
import type { AskState } from './ask';
import { webUrl } from './citations';

// DI3c: loaded only when an answer carries a surface, so the bar's own chunk does not grow for it.
const SurfaceAnswer = lazy(() => import('./SurfaceAnswer').then((m) => ({ default: m.SurfaceAnswer })));
// GEN2: the wireframe while the model writes the surface, before it opens.
const BarBuilding = lazy(() => import('./BarBuilding').then((m) => ({ default: m.BarBuilding })));

const TIER_WORD = { tiny: 'tiny', fast: 'small', balanced: 'standard', best: 'frontier' } as const;

export interface AnswerViewProps {
  state: AskState;
  onBack: () => void;
  /** Keep the answer as a thread to follow up in. */
  onOpenThread: () => void;
  /** Open what an answer cited. */
  onOpenCitation: (c: KeystoneCitation) => void;
  /** "Open as a thread" is working. */
  opening?: boolean;
  /** Open Settings at the row that picks the search bar's model (SK1). */
  onChangeModel?: () => void;
}

/** The answer's words with each [n] that names a source drawn as a button that opens it. */
export function withCitations(
  text: string,
  citations: readonly KeystoneCitation[],
  open: (c: KeystoneCitation) => void,
  key = 'c',
): ReactNode[] {
  return text.split(/(\[\d{1,2}\])/g).map((part, i) => {
    const n = /^\[(\d{1,2})\]$/.exec(part)?.[1];
    const c = n ? citations.find((x) => x.n === Number(n)) : undefined;
    if (!c)
      // biome-ignore lint/suspicious/noArrayIndexKey: positional pieces of one string
      return <span key={`${key}.${i}`}>{part}</span>;
    return (
      <button
        // biome-ignore lint/suspicious/noArrayIndexKey: positional pieces of one string
        key={`${key}.${i}`}
        type="button"
        className="keystone__ask-ref hit-area"
        data-text="badge"
        aria-label={`Source ${c.n}: ${c.title}`}
        onClick={() => open(c)}
      >
        {c.n}
      </button>
    );
  });
}

/**
 * Tell the CSS which edges of the answer have more beyond them (`data-more`: above, below or both), so the cut edge
 * fades and the person can see it scrolls. Set on the element itself: scrolling re-renders nothing.
 */
function useScrollCue(scroller: RefObject<HTMLElement | null>, flow: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const update = () => {
      const above = el.scrollTop > 1;
      const below = el.scrollHeight - el.clientHeight - el.scrollTop > 1;
      if (above && below) el.dataset.more = 'both';
      else if (above) el.dataset.more = 'above';
      else if (below) el.dataset.more = 'below';
      else delete el.dataset.more;
    };
    update();
    el.addEventListener('scroll', update, { passive: true });
    // The words and the surfaces grow as they arrive, so the content's height is watched, not only the box's.
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    ro?.observe(el);
    if (flow.current) ro?.observe(flow.current);
    return () => {
      el.removeEventListener('scroll', update);
      ro?.disconnect();
    };
  }, [scroller, flow]);
}

export function AnswerView({
  state,
  onBack,
  onOpenThread,
  onOpenCitation,
  opening,
  onChangeModel,
}: AnswerViewProps) {
  const live = state.phase === 'asking' || state.phase === 'streaming';
  // The list's box is gone: keep the focus in the bar, on the answer's scroll region (so the arrow keys and Page Down
  // move it), where Tab reaches its buttons and Esc steps back.
  const body = useRef<HTMLDivElement>(null);
  const flow = useRef<HTMLDivElement>(null);
  useEffect(() => body.current?.focus({ preventScroll: true }), []);
  useScrollCue(body, flow);
  const who = state.model
    ? [state.model.name, TIER_WORD[state.model.tier], state.model.local ? 'on this computer' : null]
        .filter(Boolean)
        .join(' · ')
    : null;
  return (
    <section className="keystone__ask keystone__ask--scroll" aria-label="Answer" data-phase={state.phase}>
      <header className="keystone__ask-head">
        <button type="button" className="keystone__back" aria-label="Back to search" onClick={onBack}>
          <Icon name="chevronLeft" size={14} />
        </button>
        <span className="keystone__ask-q" dir="auto" title={state.question}>
          {state.question}
        </span>
      </header>

      {/* The head and the actions stay put; the answer between them scrolls, and its cut edge fades. */}
      <div ref={body} className="keystone__ask-body" tabIndex={-1} role="region" aria-label="Answer details">
        <div ref={flow} className="keystone__ask-flow">
          {state.phase === 'asking' ? (
            <p className="mute keystone__ask-note">Looking through your workspace…</p>
          ) : null}

          {/* What the model looked up, one quiet line each; a source on a line opens where it came from. */}
          {state.steps.length ? (
            <ul className="keystone__ask-steps" aria-label="What was looked up">
              {state.steps.map((s) => (
                <li key={s.id} data-state={s.state} aria-busy={s.state === 'running'}>
                  <span className="keystone__ask-step-mark" aria-hidden="true" />
                  <span className="mute" data-text="meta" dir="auto">
                    {s.label}
                    {s.state === 'running' ? '…' : ''}
                  </span>
                  {s.sources.length ? (
                    <span className="keystone__ask-step-sources" data-text="meta">
                      {s.sources.slice(0, 4).map((src, i) => {
                        const url = webUrl(src.url);
                        const cite =
                          src.n !== undefined ? state.citations.find((c) => c.n === src.n) : undefined;
                        return url ? (
                          <a
                            // biome-ignore lint/suspicious/noArrayIndexKey: a short fixed list of one step
                            key={i}
                            href={url}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={src.title}
                          >
                            {src.title}
                          </a>
                        ) : cite ? (
                          <button
                            // biome-ignore lint/suspicious/noArrayIndexKey: a short fixed list of one step
                            key={i}
                            type="button"
                            title={src.title}
                            onClick={() => onOpenCitation(cite)}
                          >
                            {src.title}
                          </button>
                        ) : (
                          // biome-ignore lint/suspicious/noArrayIndexKey: a short fixed list of one step
                          <span key={i}>{src.title}</span>
                        );
                      })}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}

          {/* DI3c: the surface comes first, in the box its kind reserves; the words arrive under it. */}
          {state.surface ? (
            <Suspense
              fallback={<div className="keystone__surface" data-box={state.surface.box} aria-busy="true" />}
            >
              <SurfaceAnswer item={state.surface} />
            </Suspense>
          ) : null}

          {/* K5: a lookup's second surface (the chart of the hours) sits under the first. */}
          {state.more.map((m) => (
            <Suspense
              key={m.surface.id}
              fallback={<div className="keystone__surface" data-box={m.box} aria-busy="true" />}
            >
              <SurfaceAnswer item={m} />
            </Suspense>
          ))}

          {/* GEN2: the model has begun writing a surface: the wireframe holds the box until it opens. */}
          {state.building && !state.surface ? (
            <Suspense fallback={null}>
              <BarBuilding kind={state.building.kind} />
            </Suspense>
          ) : null}

          {state.text ? (
            // 26 Nov: the answer is markdown (bold, lists, code); it showed its asterisks. Drawn as elements, never HTML.
            <div className="keystone__ask-text" dir="auto" aria-live="polite" aria-busy={live}>
              <NoteMarkdown
                text={state.text}
                headingClass="keystone__ask-h"
                leaf={(t, k) => withCitations(t, state.citations, onOpenCitation, k)}
              />
            </div>
          ) : null}

          {state.phase === 'error' && state.error ? (
            <div className="keystone__ask-error" role="alert">
              <p className="keystone__ask-error-title">{state.error.title}</p>
              <p className="mute">{state.error.hint}</p>
            </div>
          ) : null}

          {state.surface?.line ? (
            // Rung 1: no model answered, and the line says so. K5: a model's surface says where it came from.
            <p className="mute keystone__ask-who" data-text="meta">
              {state.surface.line}
              {state.private || state.surface.surface.private
                ? ' · private notebook, nothing left this computer'
                : ''}
            </p>
          ) : state.phase === 'done' || state.phase === 'streaming' ? (
            <p className="mute keystone__ask-who" data-text="meta" hidden={!who && !state.private}>
              {who}
              {state.private ? ' · private notebook' : ''}
              {state.read.notebook || state.read.thread || state.read.note
                ? ` · read ${[
                    state.read.notebook ? 'the notebook' : '',
                    state.read.thread ? 'the thread' : '',
                    state.read.note ? 'only this note' : '',
                  ]
                    .filter(Boolean)
                    .join(' and ')}`
                : ''}
              {who && onChangeModel && state.phase === 'done' ? (
                <>
                  {' · '}
                  <button type="button" className="keystone__ask-change" onClick={onChangeModel}>
                    Change model
                  </button>
                </>
              ) : null}
            </p>
          ) : null}

          {state.citations.length ? (
            <ol className="keystone__ask-sources" aria-label="Sources">
              {state.citations.map((c) => (
                <li key={c.n}>
                  <button type="button" className="keystone__ask-source" onClick={() => onOpenCitation(c)}>
                    <span className="keystone__ref-n" aria-hidden="true" data-text="badge">
                      {c.n}
                    </span>
                    <span className="ap-cmd__stack">
                      <span className="ap-cmd__label" dir="auto" title={c.title}>
                        {c.title}
                      </span>
                      <span className="mute keystone__answer-detail" dir="auto">
                        {c.snippet}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          ) : state.phase === 'done' && state.text && !state.steps.length ? (
            <p className="mute keystone__ask-note">
              No sources in your workspace matched, so this is not cited.
            </p>
          ) : null}
        </div>
      </div>

      <footer className="keystone__ask-actions">
        <Button variant="primary" disabled={state.phase !== 'done' || opening} onClick={onOpenThread}>
          Open as a thread
        </Button>
        <Button variant="quiet" onClick={onBack}>
          Back to search
        </Button>
      </footer>
    </section>
  );
}
