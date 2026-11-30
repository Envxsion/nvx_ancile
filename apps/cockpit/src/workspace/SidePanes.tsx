/**
 * ------------------------------------------------------------------
 *  Title    |  The side space's panes
 *  Ref      |  UX1a · DESIGN §13.13
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the panes beside the thread hold: the sources
 *           |  and citations of the answer in view, why it was
 *           |  answered that way, and the steps of its run. Each
 *           |  follows the answer you are reading as you scroll.
 *  How      |  A chunk of its own, loaded after the shell, with the
 *           |  other panes (PaneContent). A pane asks the thread to
 *           |  publish the answer in view (`watchAnswer`) while it is
 *           |  open; the answer comes from the thread's own messages,
 *           |  so nothing here fetches. The Why content is IL1a's:
 *           |  it registers through whySlot.ts.
 * ------------------------------------------------------------------
 */

import type { Part } from '@nvx/contracts';
import { type ReactNode, useEffect } from 'react';
import { modelName } from '../lib/format';
import type { MessageView } from '../lib/types';
import { useUi } from '../state/ui';
import { useAnswerInView, watchAnswer } from '../thread/answerInView';
import {
  describe,
  kindOf,
  oneLiner,
  stepIcon,
  stepState,
  type ToolCall,
  type ToolResult,
} from '../thread/ToolSteps';
import { addressWords, openWebPage, webAddress } from '../thread/webCite';
import { Icon } from '../ui/Icon';
import { useWhyContent } from './whySlot';

type Ref = Extract<Part, { type: 'citation_ref' }>;

function useFollow(): MessageView | null {
  useEffect(() => watchAnswer(), []);
  return useAnswerInView((s) => s.message);
}

function Frame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="ws-scroll" data-scrollable>
      <div className="side-pane">
        <p className="side-pane__title">{title}</p>
        {children}
      </div>
    </div>
  );
}

const Quiet = ({ children }: { children: ReactNode }) => <p className="side-pane__quiet">{children}</p>;

/** The citations an answer carries: its parts when it has them, else the ones the view built. */
export function citationsOf(m: MessageView): { marker: number; title: string; quote: string; ref?: Ref }[] {
  const seen = new Map<number, { marker: number; title: string; quote: string; ref?: Ref }>();
  for (const p of m.parts ?? [])
    if (p.type === 'citation_ref' && !seen.has(p.marker))
      seen.set(p.marker, { marker: p.marker, title: p.source_title ?? 'A source', quote: p.quote, ref: p });
  for (const c of m.citations ?? [])
    if (!seen.has(c.marker)) seen.set(c.marker, { marker: c.marker, title: c.title, quote: c.quote });
  return [...seen.values()].sort((a, b) => a.marker - b.marker);
}

export function CitedPane() {
  const m = useFollow();
  const openViewer = useUi((s) => s.openViewer);
  const list = m ? citationsOf(m) : [];
  return (
    <Frame title="Sources of this answer">
      {!m ? (
        <Quiet>Scroll to an answer and its sources show here.</Quiet>
      ) : list.length === 0 ? (
        <Quiet>This answer cites no sources.</Quiet>
      ) : (
        <ol className="side-pane__list">
          {list.map((c) => (
            <li key={c.marker}>
              <button
                type="button"
                className="side-pane__item"
                disabled={!c.ref}
                onClick={() =>
                  c.ref &&
                  (webAddress(c.ref)
                    ? // NW1: a page on the web opens the page.
                      openWebPage(webAddress(c.ref) as string)
                    : c.ref.note_id
                      ? // NK2b: a paragraph of a note opens the note at that paragraph.
                        useUi
                          .getState()
                          .openNote(c.ref.note_id, { paragraph: c.ref.paragraph ?? 1, quote: c.ref.quote })
                      : openViewer({
                          sourceId: c.ref.source_id,
                          start: c.ref.char_start,
                          end: c.ref.char_end,
                          marker: c.marker,
                        }))
                }
              >
                <span className="side-pane__mark" data-num data-text="meta">
                  {c.marker}
                </span>
                <span className="side-pane__text">
                  <span className="side-pane__name">{c.title}</span>
                  {c.quote ? (
                    <span className="side-pane__quote" data-text="meta">
                      {c.quote}
                    </span>
                  ) : webAddress(c.ref) ? (
                    <span className="side-pane__quote" data-text="meta">
                      {addressWords(webAddress(c.ref) as string)}
                    </span>
                  ) : null}
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </Frame>
  );
}

export function WhyPane({ threadId }: { threadId: string | null }) {
  const m = useFollow();
  const Content = useWhyContent((s) => s.Content);
  return (
    <Frame title="Why">
      {!m ? (
        <Quiet>Scroll to an answer and the reasons for it show here.</Quiet>
      ) : Content ? (
        <Content threadId={threadId} message={m} />
      ) : (
        <div className="side-pane__plain">
          <p>Answered by {modelName(m.modelId)}.</p>
          {m.fallback ? (
            <p>
              It took over from {modelName(m.fallback.from)}: {m.fallback.reason}
            </p>
          ) : null}
        </div>
      )}
    </Frame>
  );
}

export interface StepRow {
  id: string;
  line: string;
  state: ReturnType<typeof stepState>;
  icon: ReturnType<typeof stepIcon>;
}

/** The steps of one answer's run, in order, each as the one line the thread shows. */
export function stepsOf(m: MessageView): StepRow[] {
  const parts = m.parts ?? [];
  const results = new Map<string, ToolResult>();
  for (const p of parts) if (p.type === 'tool_result') results.set(p.call_id, p);
  return parts
    .filter((p): p is ToolCall => p.type === 'tool_call')
    .map((call) => {
      const result = results.get(call.call_id);
      const state = stepState(result, false);
      return {
        id: call.call_id,
        line: oneLiner(describe(call, result, state, null)),
        state,
        icon: stepIcon(kindOf(call.tool)),
      };
    });
}

const STATE_WORD = {
  running: 'Running',
  waiting: 'Waiting for you',
  ok: 'Done',
  failed: 'Failed',
  declined: 'Declined',
} as const;

export function StepsPane() {
  const m = useFollow();
  const rows = m ? stepsOf(m) : [];
  return (
    <Frame title="Steps of this run">
      {!m ? (
        <Quiet>Scroll to an answer and the steps behind it show here.</Quiet>
      ) : rows.length === 0 ? (
        <Quiet>This answer used no tools.</Quiet>
      ) : (
        <ol className="side-pane__list">
          {rows.map((r) => (
            <li key={r.id} className="side-pane__step" data-state={r.state}>
              <Icon name={r.icon} size={14} />
              <span className="side-pane__text">
                <span className="side-pane__name">{r.line}</span>
                <span className="side-pane__quote" data-text="meta">
                  {STATE_WORD[r.state]}
                </span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </Frame>
  );
}

/** One of the side space's panels, by kind. */
export function SidePane({ kind, threadId }: { kind: 'cited' | 'why' | 'steps'; threadId: string | null }) {
  if (kind === 'cited') return <CitedPane />;
  if (kind === 'why') return <WhyPane threadId={threadId} />;
  return <StepsPane />;
}
