/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: the answer in place, as a hook
 *  Ref      |  K4a · item 1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Hold the one answer the bar is showing: the question,
 *           |  the scope chips the person confirmed, what has streamed
 *           |  in, and what "Open as a thread" does with it.
 *  How      |  `start` clears the last answer, sends the chips as they
 *           |  stand and feeds each event to `reduce`. `reset` stops a
 *           |  stream that is still going. A chip is off until the
 *           |  person turns it on, and off again whenever the bar
 *           |  opens: reading asks first, every time.
 *  Note     |  Only a Core answer is asked for here; the sample data of
 *           |  the demo has no Core, so `start` says so instead.
 * ------------------------------------------------------------------
 */

import type { KeystoneRead, KeystoneToThreadReply, Note } from '@nvx/contracts';
import { addressOf } from '@nvx/contracts/settings-registry';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { api } from '../lib/api';
import { keys } from '../lib/data';
import { queryClient } from '../lib/query';
import { settingsAt } from '../lib/settingsAt';
import { notify } from '../state/notify';
import { useUi } from '../state/ui';
import type { AnswerViewProps } from './AnswerView';
import { type AskState, begin, IDLE, reduce, streamAnswer } from './ask';
import { askItems } from './askRows';
import { openCitation } from './citations';
import { guidePassages, pushGuide } from './guideBrief';
import type { Go } from './types';
import { useViewDecls, viewRow } from './viewMatch';

export interface AskContext {
  /** The notebook in view. */
  notebookId: string | null;
  /** The thread in view. */
  threadId: string | null | undefined;
  /** The bar is open: when it closes the chips go off and a stream stops. */
  open: boolean;
  /** Sample data: nothing real to ask. */
  demo: boolean;
}

type Action =
  | { kind: 'reset' }
  | { kind: 'begin'; question: string }
  | { kind: 'event'; e: Parameters<typeof reduce>[1] };

function step(s: AskState, a: Action): AskState {
  if (a.kind === 'reset') return IDLE;
  if (a.kind === 'begin') return begin(a.question);
  return reduce(s, a.e);
}

export const NO_CHIPS: KeystoneRead = { notebook: false, thread: false, note: false };

export function useAsk(ctx: AskContext) {
  const [state, dispatch] = useReducer(step, IDLE);
  const [chips, setChips] = useState<KeystoneRead>(NO_CHIPS);
  const abort = useRef<AbortController | null>(null);

  const stop = useCallback(() => {
    abort.current?.abort();
    abort.current = null;
  }, []);

  const reset = useCallback(() => {
    stop();
    dispatch({ kind: 'reset' });
  }, [stop]);

  // Closing the bar stops a stream and turns the chips off: the next question asks again.
  useEffect(() => {
    if (!ctx.open) {
      stop();
      dispatch({ kind: 'reset' });
      setChips(NO_CHIPS);
    }
  }, [ctx.open, stop]);
  useEffect(() => stop, [stop]);
  // The guide lives here: give Core a copy once a page load, so a model (the bar's or a thread's) can search it.
  useEffect(() => {
    if (ctx.open && !ctx.demo) void pushGuide();
  }, [ctx.open, ctx.demo]);

  const start = useCallback(
    async (question: string, note?: { id: string }, view?: boolean) => {
      stop();
      const q = question.trim();
      dispatch({ kind: 'begin', question: q });
      if (ctx.demo) {
        dispatch({
          kind: 'event',
          e: {
            type: 'error',
            error: {
              code: 'keystone.demo',
              title: 'Answers need NVX Ancile running',
              hint: 'This is sample data. Connect to your own NVX Ancile to ask a question.',
            },
          },
        });
        return;
      }
      const ctl = new AbortController();
      abort.current = ctl;
      // NK2b: "Ask about this note" reads that note and nothing else; the switches do not apply to it.
      // DI3c: a row that draws Ancile's own data promised no model and no reading, whatever the switches say.
      const read: KeystoneRead = note
        ? { notebook: false, thread: false, note: true }
        : view
          ? { notebook: false, thread: false }
          : {
              notebook: chips.notebook && !!ctx.notebookId,
              thread: chips.thread && !!ctx.threadId,
            };
      // K5: a question the guide answers goes with its passages, so the one cheap call answers from them and cites them.
      const guide = note || view ? [] : await guidePassages(q);
      if (ctl.signal.aborted) return;
      for await (const e of streamAnswer(
        {
          question: q,
          ...(guide.length ? { guide } : {}),
          ...(ctx.notebookId ? { notebook_id: ctx.notebookId } : {}),
          ...(ctx.threadId ? { thread_id: ctx.threadId } : {}),
          ...(note ? { note_id: note.id } : {}),
          read,
          // The free preview row asked for no model: Core draws the view the words name. Enter on Answer never sets it.
          ...(view ? { preview: true } : {}),
        },
        ctl.signal,
      ))
        if (!ctl.signal.aborted) dispatch({ kind: 'event', e });
    },
    [chips, ctx.demo, ctx.notebookId, ctx.threadId, stop],
  );

  /** Carry the question and answer into a new thread, and say which. */
  const toThread = useCallback(async (): Promise<string | null> => {
    if (state.phase !== 'done') return null;
    const r = await api.post<KeystoneToThreadReply>('/keystone/answer/thread', {
      question: state.question,
      // A view drew this and no words came: the line that says where it came from is the answer's first words.
      answer: state.text.trim() || state.surface?.line || 'Shown as a surface.',
      ...(ctx.notebookId ? { notebook_id: ctx.notebookId } : {}),
      ...(state.model ? { model_id: state.model.id } : {}),
      citations: state.citations,
      // The surface goes with it: Core gives the new thread a copy, with the pick made here.
      ...(state.surface ? { surface_id: state.surface.surface.id } : {}),
      // What the model looked up and every card it drew travel too (Core keeps them for the thread to follow up on).
      ...(state.answerId ? { answer_id: state.answerId } : {}),
    });
    return r.thread_id;
  }, [state, ctx.notebookId]);

  /** "Open as a thread": make it, then go there; or say what went wrong and keep the answer. */
  const openThread = useCallback(
    async (go: (threadId: string) => void) => {
      try {
        const id = await toThread();
        if (id) go(id);
      } catch {
        notify({
          level: 'error',
          title: 'The thread could not be made',
          body: 'The answer is still here. Try again, or copy it first.',
        });
      }
    },
    [toThread],
  );

  const setChip = (which: keyof KeystoneRead, on: boolean) => setChips((c) => ({ ...c, [which]: on }));
  // DI3c: the views Core can draw with no model, read while the bar is open (none with sample data).
  const views = useViewDecls();

  return {
    state,
    active: state.phase !== 'idle',
    reset,
    /** The rows that offer an answer to what is typed, with the switches for what may be read. */
    rows: (query: string, here: { notebook: string | null; thread: string | null; privateHere: boolean }) => {
      // NK2b: a note open in the Notes panel can be asked about. Looked up when the rows are drawn.
      const open = useUi.getState().noteOpen;
      const note = open
        ? queryClient.getQueryData<Note[]>(keys.notes(ctx.notebookId ?? ''))?.find((n) => n.id === open)
        : undefined;
      // A free preview, when the words certainly name one of Ancile's own views or a lookup: a row below Answer, never
      // a gate. Enter on Answer asks the model, which has the same lookups as tools and finds the ones this missed.
      const draw = viewRow(query, views, (q) => void start(q, undefined, true));
      return [
        ...askItems({
          query,
          chips,
          setChip,
          start: (q) => void start(q),
          note: note ? { id: note.id, title: note.title || 'Untitled note' } : null,
          startNote: (q, n) => void start(q, n),
          ...here,
        }),
        ...(draw ? [draw] : []),
      ];
    },
    /** What the answer view needs, given how the bar closes and goes somewhere. */
    viewProps: (close: () => void, go: (g: Go) => unknown): AnswerViewProps => ({
      state,
      onBack: reset,
      onOpenThread: () =>
        void openThread((id) => {
          close();
          void go({ to: '/t/$threadId', params: { threadId: id } });
        }),
      onOpenCitation: (c) => {
        close();
        openCitation(c, (g) => void go(g));
      },
      onChangeModel: () => {
        close();
        void go(settingsAt('models', addressOf({ id: 'models.job.search' })));
      },
    }),
  };
}

export type Ask = ReturnType<typeof useAsk>;
