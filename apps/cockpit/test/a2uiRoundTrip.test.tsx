// biome-ignore-all lint/suspicious/noExplicitAny: specs and messages are read as plain JSON
/**
 * XP7a item 5: the round trip. Each of our kinds is lowered to A2UI's basic catalogue, drawn back by the in-renderer,
 * answered there, and the answer equals the one our own kind gives for the same picks. That proves both halves: the
 * lowering says what the surface says, and the renderer draws and answers what any A2UI client would be sent.
 */
import {
  type A2uiMessage,
  answerFromAction,
  checkSurface,
  lowerSurface,
  SURFACE_CATALOG,
  type Surface,
  type SurfaceAnswer,
} from '@nvx/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { A2uiSurface, type SendAction } from '../src/surfaces/a2ui/A2uiSurface';
import { SurfaceHost } from '../src/surfaces/SurfaceHost';
import { useSurfaceStore } from '../src/surfaces/store';

afterEach(() => {
  cleanup();
  useSurfaceStore.setState({ flights: {} });
});

const ID = 'sf_0123456789abcdef';
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const ACTIONS = { has: () => true, destructive: () => false };

const make = (kind: 'choices' | 'form' | 'compare' | 'action', spec?: unknown): Surface => {
  const r = checkSurface(spec ? { kind, spec } : SURFACE_CATALOG[kind].example, {
    actions: ACTIONS,
    byPerson: true,
  });
  if (!r.ok) throw new Error(`should pass: ${JSON.stringify(r)}`);
  const waiting = kind === 'choices' || kind === 'form';
  return {
    id: ID,
    thread_id: 'thr_1',
    notebook_id: null,
    run_id: 'run_1',
    kind,
    spec: r.call.spec as never,
    catalog: 0,
    source: 'model',
    private: false,
    tainted: false,
    status: waiting ? 'waiting' : 'shown',
    wait: waiting,
    deadline: waiting ? '2026-11-24T05:00:00.000Z' : null,
    behind_gate: false,
    answer: null,
    created_at: '2026-11-24T00:00:00.000Z',
    answered_at: null,
  } as Surface;
};

/** Our own kind, answered by hand: what Core is sent. */
async function ours(s: Surface, act: () => void): Promise<SurfaceAnswer> {
  const sent: SurfaceAnswer[] = [];
  const send = vi.fn(async (_id: string, body: { answer?: SurfaceAnswer }) => {
    if (body.answer) sent.push(body.answer);
    return { ...s, status: 'answered' as const, answer: body.answer ?? null };
  });
  render(
    <QueryClientProvider client={client()}>
      <SurfaceHost surface={s} send={send as never} />
    </QueryClientProvider>,
  );
  act();
  await waitFor(() => expect(sent).toHaveLength(1));
  cleanup();
  return sent[0] as SurfaceAnswer;
}

/** The same surface, lowered, drawn by the renderer, answered there: the action event any A2UI client would be sent. */
async function lowered(s: Surface, act: () => void) {
  const messages = lowerSurface(s as never) as A2uiMessage[];
  const sent: { name: string; context: Record<string, unknown> }[] = [];
  const send: SendAction = vi.fn(async (_id, a) => {
    sent.push({ name: a.name, context: a.context });
    return { outcome: 'sent' as const, line: 'ok' };
  });
  const out = {
    ...s,
    kind: 'a2ui',
    source: 'outside',
    origin: { from: 'file', name: 'lowered.a2ui.json' },
    tainted: true,
    spec: { messages },
  } as unknown as Surface;
  render(
    <QueryClientProvider client={client()}>
      <A2uiSurface surface={out} send={send} />
    </QueryClientProvider>,
  );
  act();
  await waitFor(() => expect(sent).toHaveLength(1));
  cleanup();
  return answerFromAction(s.kind, s.spec, sent[0] as { name: string; context: Record<string, unknown> });
}

describe('lower, draw back, answer: the same answer as our own kind', () => {
  it('choices: one pick', async () => {
    const s = make('choices');
    const own = await ours(s, () => {
      fireEvent.click(screen.getByLabelText(/Fade/));
      fireEvent.click(screen.getByRole('button', { name: 'Send answer' }));
    });
    const back = await lowered(s, () => {
      fireEvent.click(screen.getByLabelText(/Fade/));
      fireEvent.click(screen.getByRole('button', { name: 'Send answer' }));
    });
    expect(own).toEqual({ picked: 'fade' });
    expect(back).toEqual(own);
  });

  it('choices: many picks, a free answer and the slider', async () => {
    const s = make('choices', {
      ask: 'Which parts should move?',
      options: [
        { id: 'a', label: 'The drawer' },
        { id: 'b', label: 'The menu' },
        { id: 'c', label: 'The toast' },
      ],
      pick: 'many',
      other: true,
      tune: { label: 'Speed', min: 100, max: 500, step: 100, value: 200, unit: 'ms' },
    });
    const drive = () => {
      fireEvent.click(screen.getByLabelText(/The drawer/));
      fireEvent.click(screen.getByLabelText(/The toast/));
      fireEvent.change(screen.getByLabelText('Something else'), { target: { value: 'the sheet' } });
      fireEvent.change(screen.getByLabelText(/Speed/), { target: { value: '300' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send answer' }));
    };
    const own = await ours(s, drive);
    const back = await lowered(s, drive);
    expect(own).toEqual({ picked: ['a', 'c'], other: 'the sheet', tune: 300 });
    expect(back).toEqual(own);
  });

  it('form: a name and a switch, and the button waits on the name as the field says', async () => {
    const s = make('form');
    const drive = () => {
      fireEvent.change(screen.getByLabelText(/Notebook name/), { target: { value: 'Pumps' } });
      fireEvent.click(screen.getByLabelText(/Keep a copy on disk/));
      fireEvent.click(screen.getByRole('button', { name: 'Create the notebook' }));
    };
    const own = await ours(s, drive);
    const back = await lowered(s, drive);
    expect(own).toEqual({ values: { name: 'Pumps', sync: false } });
    expect(back).toEqual(own);
  });

  it('form: a button on the lowered form is disabled while a required field is empty', () => {
    const s = make('form');
    const messages = lowerSurface(s as never) as A2uiMessage[];
    render(
      <QueryClientProvider client={client()}>
        <A2uiSurface
          surface={
            {
              ...s,
              kind: 'a2ui',
              source: 'outside',
              origin: { from: 'file', name: 'x' },
              tainted: true,
              spec: { messages },
            } as unknown as Surface
          }
        />
      </QueryClientProvider>,
    );
    expect(screen.getByRole('button', { name: 'Create the notebook' })).toBeDisabled();
  });

  it('form: every kind of field, one, many, a number, a date, long text', async () => {
    const s = make('form', {
      ask: 'Tell us about the run',
      fields: [
        { id: 'title', label: 'Title', type: 'text' },
        { id: 'notes', label: 'Notes', type: 'long' },
        { id: 'count', label: 'How many', type: 'number' },
        { id: 'day', label: 'Which day', type: 'date' },
        {
          id: 'size',
          label: 'Size',
          type: 'one',
          options: [
            { id: 's', label: 'Small' },
            { id: 'l', label: 'Large' },
          ],
        },
        {
          id: 'extras',
          label: 'Extras',
          type: 'many',
          options: [
            { id: 'x', label: 'Salt' },
            { id: 'y', label: 'Pepper' },
          ],
        },
      ],
      submit: 'Save the run',
    });
    const drive = (pickSize: () => void) => () => {
      fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Run 7' } });
      fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'Went fine' } });
      fireEvent.change(screen.getByLabelText('How many'), { target: { value: '3' } });
      fireEvent.change(screen.getByLabelText('Which day'), { target: { value: '2026-12-03' } });
      pickSize();
      fireEvent.click(screen.getByLabelText('Salt'));
      fireEvent.click(screen.getByLabelText('Pepper'));
      fireEvent.click(screen.getByRole('button', { name: 'Save the run' }));
    };
    // Our own form draws a one-of field as a select; the lowered one is a ChoicePicker of radios.
    const own = await ours(
      s,
      drive(() => fireEvent.change(screen.getByLabelText('Size'), { target: { value: 'l' } })),
    );
    const back = await lowered(
      s,
      drive(() => fireEvent.click(screen.getByLabelText('Large'))),
    );
    expect((own as Json).values).toMatchObject({ title: 'Run 7', count: 3, day: '2026-12-03', size: 'l' });
    expect(back).toEqual(own);
  });

  it('compare: every label and cell is drawn, and there is nothing to answer', () => {
    const s = make('compare');
    const messages = lowerSurface(s as never) as A2uiMessage[];
    render(
      <QueryClientProvider client={client()}>
        <A2uiSurface
          surface={
            {
              ...s,
              kind: 'a2ui',
              source: 'outside',
              origin: { from: 'file', name: 'x' },
              tainted: true,
              spec: { messages },
            } as unknown as Surface
          }
        />
      </QueryClientProvider>,
    );
    const text = document.body.textContent ?? '';
    for (const word of [
      'Two ways to store runs',
      'Postgres',
      'Files',
      'Can query',
      'Setup',
      'Slower to set up',
      'Nothing to set up',
    ])
      expect(text).toContain(word);
    expect(screen.queryByRole('button', { name: /Send|Save/ })).toBeNull();
  });

  it("action: each button carries the card's own action id, as our own card names it", async () => {
    const s = make('action');
    const first = (s.spec as Json).actions[0];
    const back = await lowered(s, () => fireEvent.click(screen.getByRole('button', { name: first.label })));
    expect(back).toEqual({ acted: first.id });
  });

  it('a reply for another kind, or a value of the wrong shape, is not an answer', () => {
    const s = make('choices');
    expect(answerFromAction('choices', s.spec, { name: 'act', context: { acted: 'x' } })).toBeNull();
    expect(
      answerFromAction('choices', s.spec, { name: 'answer', context: { picked: { evil: true } } }),
    ).toEqual({});
  });
});

type Json = any;
