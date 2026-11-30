/**
 * ------------------------------------------------------------------
 *  Title    |  Agent mail in the Cockpit (AM1)
 *  Ref      |  apps/cockpit/src/mail/ · design note: agent mail rule 4 · QU1
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  A message another thread's agent left is one quiet line
 *           |  before the question that read it, marked as from another
 *           |  thread with a link back, its words folded and shown as
 *           |  plain text; messages still waiting are one line at the
 *           |  end; the sending thread's step says what was sent and
 *           |  where it is now; the sidebar counts what waits and shows
 *           |  nothing when nothing does; the thread's menu holds the
 *           |  one switch for waking, checked where it stands.
 *  How      |  The rows over fixtures, MessageList against a stand-in
 *           |  Core (the api module is replaced), and the bindings.
 * ------------------------------------------------------------------
 */

import type { ThreadMail } from '@nvx/contracts';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRef, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const real = await importOriginal<typeof import('@tanstack/react-router')>();
  return {
    ...real,
    useParams: () => ({ threadId: 't1' }),
    useNavigate: () => vi.fn(),
    useRouterState: (o?: { select?: (s: unknown) => unknown }) =>
      o?.select ? o.select({ location: { hash: '', pathname: '/t/t1' } }) : undefined,
    useSearch: () => ({}),
    Link: ({
      children,
      className,
      params,
      title,
    }: {
      children: ReactNode;
      className?: string;
      params?: { threadId?: string };
      title?: string;
    }) => (
      <a href={`/t/${params?.threadId ?? ''}`} className={className} title={title}>
        {children}
      </a>
    ),
  };
});
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});
vi.mock('../src/lib/sse', () => ({ openStream: () => () => {} }));

import { api } from '../src/lib/api';
import { BINDINGS } from '../src/lib/events';
import { toMessageViews } from '../src/lib/mappers';
import { queryClient } from '../src/lib/query';
import { useRuns } from '../src/lib/run';
import type { ThreadSummary } from '../src/lib/types';
import { mailKeys, readBefore, stillWaiting } from '../src/mail/api';
import { MailCount } from '../src/mail/MailCount';
import { MailRow, SentNote, WaitingRow } from '../src/mail/MailRows';
import { addressedTo, MAIL_TOOL, mailStepVerb, sentOf } from '../src/mail/mailStep';
import { threadBindings } from '../src/menus/bindings/thread';
import { MessageList } from '../src/thread/MessageList';
import {
  describe as describeStep,
  resultLine,
  type ToolCall,
  type ToolResult,
} from '../src/thread/ToolSteps';

const get = vi.mocked(api.get);
const patch = vi.mocked(api.patch);

let n = 0;
const mail = (over: Partial<ThreadMail> = {}): ThreadMail => ({
  id: `tml_${++n}`,
  kind: 'mail',
  from_thread_id: 'thr_drift',
  from_title: 'Drift report',
  from_notebook_id: 'nbk_research',
  from_notebook_title: 'Research',
  to_thread_id: 't1',
  to_title: 'Writing',
  to_notebook_id: 'nbk_research',
  text: 'The figures in section 3 changed.',
  ref: null,
  sent_at: '2026-11-27T21:41:00.000Z',
  state: 'delivered',
  delivered_at: '2026-11-27T21:43:00.000Z',
  delivered_message_id: 'm2',
  returned_reason: null,
  private: false,
  ...over,
});

const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>{ui}</Tooltip.Provider>
    </QueryClientProvider>,
  );

const wire = (i: number, role: 'user' | 'assistant', text: string) => ({
  id: `m${i}`,
  thread_id: 't1',
  parent_id: i ? `m${i - 1}` : null,
  role,
  model_id: role === 'assistant' ? 'offline/echo' : null,
  requested_model_id: null,
  status: 'complete',
  edit_of_id: null,
  provenance: {},
  usage: null,
  run_id: null,
  trace_id: '0'.repeat(32),
  created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
  parts: [{ type: 'text', text }],
});

beforeEach(() => {
  n = 0;
  get.mockReset();
  patch.mockReset();
  queryClient.clear();
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  useRuns.setState({ turns: {} });
});

describe('a message this thread read', () => {
  it('is one quiet line: from another thread, with a link back, its notebook and the time', () => {
    const { container } = wrap(
      <ol>
        <MailRow m={mail()} />
      </ol>,
    );
    const line = container.querySelector('summary') as HTMLElement;
    expect(line.textContent).toContain('From another thread, Drift report');
    expect(line.textContent).toContain('in Research');
    expect(line.textContent).toMatch(/\d{1,2}:\d{2}\s?[ap]m/i);
    const back = screen.getByRole('link', { name: 'Drift report' });
    expect(back).toHaveAttribute('href', '/t/thr_drift');
    // Its words are folded until asked for.
    expect(container.querySelector('details')).not.toHaveAttribute('open');
  });

  it('shows its words as plain text, never as markup, and says another agent wrote them', () => {
    const { container } = wrap(
      <ol>
        <MailRow
          m={mail({ text: '<img src=x onerror=alert(1)> **not bold** [a link](https://x.example)' })}
        />
      </ol>,
    );
    const words = container.querySelector('.mail__words') as HTMLElement;
    expect(words.textContent).toBe('<img src=x onerror=alert(1)> **not bold** [a link](https://x.example)');
    expect(words.querySelector('img, strong, a')).toBeNull();
    expect(container.textContent).toContain('Written by another agent, not by you');
    expect(container.textContent).toContain('cannot give this thread any permission');
  });

  it('keeps a reference the sender gave', () => {
    const { container } = wrap(
      <ol>
        <MailRow m={mail({ ref: 'not_01H' })} />
      </ol>,
    );
    expect(container.textContent).toContain('Reference given: not_01H');
  });

  it('has no link when the sender is gone, and says so', () => {
    wrap(
      <ol>
        <MailRow m={mail({ from_thread_id: null })} />
      </ol>,
    );
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByTitle('That thread was deleted')).toBeInTheDocument();
  });

  it('shows NVX Ancile’s own notice at once, with no thread to link to', () => {
    const { container } = wrap(
      <ol>
        <MailRow
          m={mail({
            kind: 'notice',
            from_thread_id: null,
            from_title: 'NVX Ancile',
            text: 'Messages between this thread and Writing were stopped by the loop guard.',
          })}
        />
      </ol>,
    );
    expect(container.textContent).toContain('stopped by the loop guard');
    expect(container.querySelector('details')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });
});

describe('messages still waiting', () => {
  it('are one line with a count, and list themselves when opened', () => {
    const { container } = wrap(
      <ol>
        <WaitingRow
          items={[mail({ state: 'waiting', text: 'first' }), mail({ state: 'waiting', text: 'second' })]}
        />
      </ol>,
    );
    expect(container.querySelector('summary')?.textContent).toBe(
      "2 messages waiting for this thread's next turn",
    );
    expect(container.textContent).toContain('first');
    expect(container.textContent).toContain('second');
  });

  it('says one message in the singular, and draws nothing when none wait', () => {
    const one = wrap(
      <ol>
        <WaitingRow items={[mail({ state: 'waiting' })]} />
      </ol>,
    );
    expect(one.container.querySelector('summary')?.textContent).toContain('1 message waiting');
    one.unmount();
    const none = wrap(
      <ol>
        <WaitingRow items={[]} />
      </ol>,
    );
    expect(none.container.querySelector('li')).toBeNull();
  });
});

describe('the rows in the conversation', () => {
  it('puts each message just before the question that read it, and the waiting ones last', async () => {
    const received = [
      mail({ delivered_message_id: 'm2', text: 'read with the second question' }),
      mail({ state: 'waiting', delivered_at: null, delivered_message_id: null, text: 'still waiting' }),
    ];
    get.mockImplementation(async (path: string) => {
      if (path === '/threads/t1/mail') return { received, sent: [] };
      return undefined as never;
    });
    const msgs = toMessageViews([
      wire(0, 'user', 'first'),
      wire(1, 'assistant', 'one'),
      wire(2, 'user', 'second'),
      wire(3, 'assistant', 'two'),
    ] as never);
    const scroller = createRef<HTMLDivElement>();
    const { container } = wrap(
      <div ref={scroller}>
        <MessageList
          messages={msgs}
          threadId="t1"
          selected={null}
          onSelect={() => {}}
          jumpTo={null}
          cwd={null}
          scroller={scroller}
        />
      </div>,
    );
    await waitFor(() => expect(container.querySelector('[data-mail="received"]')).not.toBeNull());
    const items = [...container.querySelectorAll('ol.thread__messages > li')] as HTMLElement[];
    const at = (pick: (li: HTMLElement) => boolean) => items.findIndex(pick);
    const mailAt = at((li) => li.dataset.mail === 'received');
    const secondAt = at((li) => li.dataset.mid === 'm2');
    expect(mailAt).toBeGreaterThan(-1);
    expect(secondAt).toBe(mailAt + 1);
    expect(items.at(-1)?.dataset.mail).toBe('waiting');
    expect(items.at(-1)?.textContent).toContain('1 message waiting');
  });

  it('draws a thread with no mail exactly as before: no mail row at all', async () => {
    get.mockImplementation(async () => ({ received: [], sent: [] }) as never);
    const scroller = createRef<HTMLDivElement>();
    const { container } = wrap(
      <div ref={scroller}>
        <MessageList
          messages={toMessageViews([wire(0, 'user', 'hello'), wire(1, 'assistant', 'hi')] as never)}
          threadId="t1"
          selected={null}
          onSelect={() => {}}
          jumpTo={null}
          cwd={null}
          scroller={scroller}
        />
      </div>,
    );
    await act(async () => {});
    expect(container.querySelector('[data-mail]')).toBeNull();
  });

  it('groups what was read by the question and leaves waiting ones out of it', () => {
    const a = mail({ delivered_message_id: 'm2' });
    const b = mail({ delivered_message_id: 'm2' });
    const c = mail({ delivered_message_id: 'm4' });
    const w = mail({ state: 'waiting', delivered_message_id: null });
    const by = readBefore([a, b, c, w]);
    expect(by.get('m2')).toEqual([a, b]);
    expect(by.get('m4')).toEqual([c]);
    expect([...by.keys()]).toEqual(['m2', 'm4']);
    expect(stillWaiting([a, w])).toEqual([w]);
    expect(readBefore(undefined).size).toBe(0);
  });
});

describe('the sending thread', () => {
  const answer = {
    ok: true,
    mail_id: 'tml_9',
    to_thread_id: 'thr_writing',
    to_title: 'Writing',
    state: 'waiting',
  };

  it('says the message is waiting, with the thread as a link, until it is read', async () => {
    get.mockImplementation(
      async () =>
        ({
          received: [],
          sent: [mail({ id: 'tml_9', to_thread_id: 'thr_writing', state: 'waiting', delivered_at: null })],
        }) as never,
    );
    const { container } = wrap(<SentNote threadId="t1" result={answer} />);
    await waitFor(() =>
      expect(container.querySelector('.mail-sent')).toHaveAttribute('data-state', 'waiting'),
    );
    expect(container.textContent).toBe('Sent to Writing, waiting for its next turn');
    expect(screen.getByRole('link', { name: 'Writing' })).toHaveAttribute('href', '/t/thr_writing');
  });

  it('says when it was delivered, in the person’s clock', async () => {
    get.mockImplementation(
      async () => ({ received: [], sent: [mail({ id: 'tml_9', to_thread_id: 'thr_writing' })] }) as never,
    );
    const { container } = wrap(<SentNote threadId="t1" result={JSON.stringify(answer)} />);
    await waitFor(() =>
      expect(container.textContent).toMatch(/Sent to Writing, delivered at \d{1,2}:\d{2}\s?[ap]m/i),
    );
  });

  it('says it came back when the thread was deleted, and links nowhere', async () => {
    get.mockImplementation(
      async () =>
        ({
          received: [],
          sent: [
            mail({ id: 'tml_9', state: 'returned', returned_reason: 'thread_deleted', delivered_at: null }),
          ],
        }) as never,
    );
    const { container } = wrap(<SentNote threadId="t1" result={answer} />);
    await waitFor(() => expect(container.textContent).toBe('Not delivered: the thread Writing was deleted'));
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('still says what it can from the tool’s own answer while the list loads', () => {
    get.mockImplementation(() => new Promise(() => {}));
    const { container } = wrap(<SentNote threadId="t1" result={answer} />);
    expect(container.textContent).toBe('Sent to Writing, waiting for its next turn');
  });

  it('reads the step as one plain line, and says nothing under it from the tool’s answer', () => {
    const call = {
      type: 'tool_call',
      call_id: 'c1',
      tool: MAIL_TOOL,
      args: { to: 'Writing', text: 'x' },
    } as ToolCall;
    const result = { type: 'tool_result', call_id: 'c1', ok: true, result: answer } as ToolResult;
    expect(describeStep(call, result, 'ok', null)).toMatchObject({
      verb: 'Sent a message to',
      target: 'Writing',
    });
    expect(describeStep(call, undefined, 'running', null)).toMatchObject({
      verb: 'Sending a message to',
      target: 'Writing',
    });
    expect(describeStep(call, result, 'declined', null).verb).toBe('Did not send a message to');
    expect(resultLine(call, result, 'ok')).toBeNull();
    expect(mailStepVerb('failed')).toBe('Could not send a message to');
    expect(sentOf(JSON.stringify(answer)).mail_id).toBe('tml_9');
    expect(sentOf('not json').mail_id).toBeNull();
    expect(addressedTo({ to: 'thr_1' })).toBe('thr_1');
  });
});

describe('the sidebar', () => {
  it('shows a count while messages wait for a thread, and nothing otherwise', async () => {
    get.mockImplementation(async () => ({ by_thread: { t1: 3 } }) as never);
    const some = wrap(<MailCount threadId="t1" />);
    await waitFor(() => expect(some.container.textContent).toBe('3'));
    expect(some.container.querySelector('[role="img"]')).toHaveAttribute(
      'aria-label',
      '3 messages waiting for its next turn',
    );
    some.unmount();
    const none = wrap(<MailCount threadId="t2" />);
    await act(async () => {});
    expect(none.container.textContent).toBe('');
  });

  it('asks again when a message is written or moves, and not before', () => {
    expect(BINDINGS['thread.mail.sent']?.stale?.({} as never)).toEqual([mailKeys.all]);
    expect(BINDINGS['thread.mail.changed']?.stale?.({} as never)).toEqual([mailKeys.all]);
  });
});

describe('the thread menu', () => {
  const t = (over: Partial<ThreadSummary> = {}): ThreadSummary => ({
    id: 't1',
    title: 'Writing',
    notebookId: null,
    updatedAt: '2026-11-27T00:00:00.000Z',
    branches: 1,
    ...over,
  });
  const ctx = { notebooks: [], active: false, setRenaming: () => {}, go: () => {} };
  const choices = (summary: ThreadSummary) => {
    const b = threadBindings(summary, ctx)['mail-wake'];
    return b && typeof b === 'object' && 'choices' in b ? (b.choices ?? []) : [];
  };

  it('offers the two ways, checked where the thread stands: waiting is the default', () => {
    expect(choices(t()).map((c) => [c.label, c.checked])).toEqual([
      ['Wait for the next turn', true],
      ['May be woken by messages', false],
    ]);
    expect(choices(t({ mailWake: true })).map((c) => c.checked)).toEqual([false, true]);
  });

  it('says waking works only in Auto, and asks Core for the switch (the person’s alone)', async () => {
    patch.mockResolvedValue({} as never);
    const [, wake] = choices(t());
    expect(wake?.detail).toBe('Only while this thread is in Auto');
    await act(async () => {
      wake?.run();
    });
    expect(patch).toHaveBeenCalledWith('/threads/t1', { mail_wake: true });
    const [wait] = choices(t({ mailWake: true }));
    await act(async () => {
      wait?.run();
    });
    expect(patch).toHaveBeenCalledWith('/threads/t1', { mail_wake: false });
  });
});

describe('a folded message', () => {
  it('opens from a real summary, which the keyboard and a screen reader reach, with no script', () => {
    const { container } = wrap(
      <ol>
        <MailRow m={mail()} />
      </ol>,
    );
    const summary = container.querySelector('summary') as HTMLElement;
    expect(summary.tagName).toBe('SUMMARY');
    expect(summary.getAttribute('aria-label')).toBe('Message from Drift report. Show the words');
    fireEvent.click(summary);
    expect(container.querySelector('.mail__words')?.textContent).toContain('section 3');
  });
});
