// biome-ignore-all lint/suspicious/noExplicitAny: the simulated Core answers plain JSON
/**
 * DI3f: the schedule and memory cards, as the app mounts them: an answer's fenced block, read from Core by id, drawn
 * in the one fixed frame, with the real client over the API layer. Nothing is made or kept by drawing; each press goes
 * to Core once; the person's edits are what is sent; a refusal is said in Core's own words; what came after outside
 * content carries the mark; the model's words are only text; times are 12-hour.
 */
import type { LastingCard, MemoryCard, ScheduleCard, Surface } from '@nvx/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiCallError, api } from '../src/lib/api';
import { MD_COMPONENTS } from '../src/thread/Citations';
import { preloadLazyHosts } from '../src/ui/lazyHost';
import { Markdown } from '../src/ui/Markdown';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ID = 'sf_0123456789abcdef';
const ZONE = 'Australia/Melbourne';

const surface = (kind: 'schedule' | 'memory', over: Partial<Surface> = {}): Surface => ({
  id: ID,
  thread_id: 'thr_1',
  notebook_id: 'nb_1',
  run_id: 'run_1',
  kind,
  spec:
    kind === 'schedule'
      ? { request: 'Summarise what changed in my repos last week', when: 'every Monday at 9 am' }
      : { line: 'Uses pnpm, not npm', scope: 'everywhere' },
  catalog: 0,
  source: 'model',
  private: false,
  tainted: false,
  status: 'shown',
  wait: false,
  deadline: null,
  behind_gate: false,
  answer: null,
  created_at: '2026-11-24T00:00:00.000Z',
  answered_at: null,
  ...over,
});

const scheduleCard = (over: Partial<ScheduleCard> = {}): ScheduleCard => ({
  kind: 'schedule',
  state: 'ready',
  title: 'Weekly repo summary',
  request: 'Summarise what changed in my repos last week',
  when: {
    phrase: 'every Monday at 9 am',
    words: 'Every Monday at 9:00 am',
    zone: ZONE,
    next: ['2026-11-30T09:00:00+11:00', '2026-12-07T09:00:00+11:00', '2026-12-14T09:00:00+11:00'],
    problem: null,
  },
  cost: { usd: 0.0667, answers: 60, days: 30, model: null },
  notebook: { id: 'nb_1', title: 'Pumps' },
  model: null,
  automation: null,
  outside: false,
  private: false,
  ...over,
});

const memoryCard = (over: Partial<MemoryCard> = {}): MemoryCard => ({
  kind: 'memory',
  state: 'ready',
  line: 'Uses pnpm, not npm',
  why: 'You said so while setting up the repo.',
  target: 'every notebook',
  scope: 'everywhere',
  scope_note: null,
  conflict: null,
  kept: null,
  note: null,
  outside: false,
  private: false,
  ...over,
});

/** A small Core: the surface, the card as it stands, and what each press answers. */
function core(
  s: Surface,
  card: LastingCard,
  presses: Record<string, (body: any) => LastingCard | unknown> = {},
) {
  let now = card;
  const posts: { path: string; body: any }[] = [];
  vi.spyOn(api, 'get').mockImplementation((async (path: string) =>
    path.endsWith('/lasting') ? now : s) as never);
  vi.spyOn(api, 'post').mockImplementation((async (path: string, body: any) => {
    posts.push({ path, body });
    const key = path.replace(`/surfaces/${ID}/`, '');
    const out = presses[key]?.(body);
    if (out instanceof Error) throw out;
    if (out && (out as { kind?: unknown }).kind) now = out as LastingCard;
    return out;
  }) as never);
  return { posts, set: (c: LastingCard) => (now = c) };
}

async function mount() {
  await preloadLazyHosts();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Markdown components={MD_COMPONENTS} plugins="thread">
        {`Here you go.\n\n\`\`\`ancile-surface\n${ID}\n\`\`\``}
      </Markdown>
    </QueryClientProvider>,
  );
}

const refusal = (hint: string) =>
  new ApiCallError(403, {
    error: {
      code: 'surface.refused',
      title: "NVX Ancile's permissions don't allow that here.",
      hint,
      retryable: false,
      trace_id: 't',
      attempts: [],
      context: { service: 'core' },
    },
  } as never);

describe('the schedule card', () => {
  it('shows the next three runs in 12-hour time, what a run costs and the buttons, and makes nothing by being drawn', async () => {
    const c = core(surface('schedule'), scheduleCard());
    await mount();
    expect(await screen.findByText('Weekly repo summary')).toBeInTheDocument();
    expect(screen.getByText('Summarise what changed in my repos last week')).toBeInTheDocument();
    expect(screen.getByText('Every Monday at 9:00 am')).toBeInTheDocument();
    const times = within(screen.getByRole('list', { name: 'The next three runs' })).getAllByRole('listitem');
    expect(times.map((t) => t.textContent)).toEqual([
      'Mon 30 Nov, 9:00 am',
      'Mon 7 Dec, 9:00 am',
      'Mon 14 Dec, 9:00 am',
    ]);
    expect(
      screen.getByText(/About 6\.7 cents a run, from your last 30 days \(60 answers\)/),
    ).toBeInTheDocument();
    expect(screen.getByText('Notebook Pumps')).toBeInTheDocument();
    for (const name of ['Create', 'Edit', 'Try it once now', 'Not now'])
      expect(screen.getByRole('button', { name })).toBeEnabled();
    expect(screen.getByText('Proposed by the model')).toBeInTheDocument();
    expect(c.posts).toEqual([]);
  });

  it('Create goes to Core once, however many presses, then says it is made, links to it and offers Undo', async () => {
    let release: (c: ScheduleCard) => void = () => undefined;
    const done = scheduleCard({
      state: 'done',
      automation: {
        id: 'aut_1',
        title: 'Weekly repo summary',
        words: 'Every Monday at 9:00 am',
        next: '2026-11-30T09:00:00+11:00',
        href: '/settings/extensions#automations',
      },
    });
    const c = core(surface('schedule'), scheduleCard(), {
      'schedule/create': () => new Promise<ScheduleCard>((r) => (release = r)) as never,
      'schedule/undo': () => scheduleCard({ state: 'undone' }),
    });
    await mount();
    const create = await screen.findByRole('button', { name: 'Create' });
    fireEvent.click(create);
    fireEvent.click(create);
    fireEvent.click(create);
    expect(c.posts.filter((p) => p.path.endsWith('schedule/create'))).toHaveLength(1);
    release(done);
    expect(await screen.findByText(/^Created\./)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open in Automations' })).toHaveAttribute(
      'href',
      '/settings/extensions#automations',
    );
    expect(screen.getByText('Mon 30 Nov, 9:00 am')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Taken back. The automation was deleted.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create again' })).toBeEnabled();
  });

  it("works the runs out again, in Core, as the time is edited, and sends the person's words", async () => {
    const fri = scheduleCard({
      when: {
        phrase: 'every Friday at 4 pm',
        words: 'Every Friday at 4:00 pm',
        zone: ZONE,
        next: ['2026-11-27T16:00:00+11:00', '2026-12-04T16:00:00+11:00', '2026-12-11T16:00:00+11:00'],
        problem: null,
      },
    });
    const c = core(surface('schedule'), scheduleCard(), {
      'schedule/preview': () => fri,
      'schedule/create': () => scheduleCard({ ...fri, state: 'done' }),
    });
    await mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('When'), { target: { value: 'every Friday at 4 pm' } });
    expect(await screen.findByText('Fri 27 Nov, 4:00 pm')).toBeInTheDocument();
    expect(c.posts.find((p) => p.path.endsWith('schedule/preview'))?.body).toEqual({
      when: 'every Friday at 4 pm',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Done editing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(c.posts.some((p) => p.path.endsWith('schedule/create'))).toBe(true));
    expect(c.posts.find((p) => p.path.endsWith('schedule/create'))?.body).toEqual({
      when: 'every Friday at 4 pm',
    });
  });

  it('Try it once now says what a run would do and that nothing was made', async () => {
    core(surface('schedule'), scheduleCard(), {
      'schedule/try': () => ({
        would_run: true,
        changed_nothing: true,
        sample: null,
        steps: [
          { ok: true, text: 'Starts every Monday at 09:00.' },
          { ok: true, text: 'Would ask the default model, which can cost money. Test run does not.' },
        ],
      }),
    });
    await mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Try it once now' }));
    expect(await screen.findByText(/Nothing was made\. This is what a run would do/)).toBeInTheDocument();
    expect(screen.getByText('Starts every Monday at 09:00.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create' })).toBeEnabled();
  });

  it('says why Core refused, in its own words, and lets the person press again', async () => {
    let n = 0;
    core(surface('schedule'), scheduleCard(), {
      'schedule/create': () =>
        n++ === 0
          ? refusal('Change what this preset allows, then press again.')
          : scheduleCard({ state: 'done' }),
    });
    await mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Create' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Change what this preset allows, then press again.',
    );
    expect(screen.getByRole('button', { name: 'Create' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    expect(await screen.findByText(/^Created\./)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says what a free run costs without "About under"', async () => {
    core(surface('schedule'), scheduleCard({ cost: { usd: 0, answers: 3, days: 30, model: null } }));
    await mount();
    expect(
      await screen.findByText(/^Under 1 cent a run, from your last 30 days \(3 answers\)/),
    ).toBeInTheDocument();
  });

  it('when the harm check is not sure, says so and lets the person save it anyway, with their own words if they give them', async () => {
    const ask = new ApiCallError(409, {
      error: {
        code: 'safety.harm_intent_ask',
        title: 'NVX Ancile is still not sure about this automation',
        hint: 'Nothing could judge this. Save it anyway if it is what you mean, or change it.',
        retryable: false,
        trace_id: 't',
        attempts: [],
        context: { service: 'core', purpose_given: false, can_confirm: true },
      },
    } as never);
    let n = 0;
    const c = core(surface('schedule'), scheduleCard(), {
      'schedule/create': () => (n++ === 0 ? ask : scheduleCard({ state: 'done' })),
    });
    await mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Create' }));
    const why = await screen.findByRole('alert', { name: 'Why it was not made' });
    expect(why).toHaveTextContent('NVX Ancile is still not sure about this automation');
    expect(why).toHaveTextContent('Save it anyway if it is what you mean');
    fireEvent.change(screen.getByLabelText('Say what it is for'), {
      target: { value: 'A weekly summary for me' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save it anyway' }));
    expect(await screen.findByText(/^Created\./)).toBeInTheDocument();
    const sent = c.posts.filter((p) => p.path.endsWith('schedule/create'));
    expect(sent.map((p) => p.body)).toEqual([
      {},
      { safety: { confirmed: true, purpose: 'A weekly summary for me' } },
    ]);
  });

  it('when the harm check will not save it as written, asks what it is for and checks again with those words', async () => {
    const refuse = new ApiCallError(422, {
      error: {
        code: 'safety.harm_intent',
        title: 'NVX Ancile will not run this automation as written',
        hint: 'It reads as something else. If it is meant for something else, say what it is for.',
        retryable: false,
        trace_id: 't',
        attempts: [],
        context: { service: 'core', can_explain: true },
      },
    } as never);
    let n = 0;
    const c = core(surface('schedule'), scheduleCard(), {
      'schedule/create': () => (n++ === 0 ? refuse : scheduleCard({ state: 'done' })),
    });
    await mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Create' }));
    await screen.findByRole('alert', { name: 'Why it was not made' });
    expect(screen.queryByRole('button', { name: 'Save it anyway' })).toBeNull();
    const again = screen.getByRole('button', { name: 'Check again with my words' });
    expect(again).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Say what it is for'), {
      target: { value: 'A summary for my own repos' },
    });
    fireEvent.click(again);
    expect(await screen.findByText(/^Created\./)).toBeInTheDocument();
    expect(c.posts.filter((p) => p.path.endsWith('schedule/create')).at(-1)?.body).toEqual({
      safety: { purpose: 'A summary for my own repos' },
    });
  });

  it('cannot be created while an edited time cannot be read, and says what is wrong with it', async () => {
    const bad = scheduleCard({
      when: {
        phrase: 'whenever',
        words: null,
        zone: ZONE,
        next: [],
        problem: 'when: "whenever" is not a time NVX Ancile reads. Try "weekdays at 9".',
      },
    });
    core(surface('schedule'), scheduleCard(), { 'schedule/preview': () => bad });
    await mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('When'), { target: { value: 'whenever' } });
    expect(await screen.findByText(/is not a time NVX Ancile reads/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Try it once now' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Done editing' })).toBeEnabled();
  });

  it('Not now keeps the card there to press later', async () => {
    core(surface('schedule'), scheduleCard(), { decline: () => scheduleCard({ state: 'declined' }) });
    await mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));
    expect(await screen.findByText('Not now.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create' })).toBeEnabled();
  });

  it('carries the outside mark when the run that proposed it read outside content, and the private one says so', async () => {
    core(
      surface('schedule', { tainted: true, private: true }),
      scheduleCard({ outside: true, private: true }),
    );
    await mount();
    expect(await screen.findByText(/Suggested after reading outside content/)).toBeInTheDocument();
    expect(screen.getByText(/stays on this computer/)).toBeInTheDocument();
  });

  it('draws the model’s words as text, never as markup', async () => {
    core(
      surface('schedule'),
      scheduleCard({
        title: '<img src=x onerror=alert(1)> **bold**',
        request: '[click](http://evil.example)',
      }),
    );
    await mount();
    expect(await screen.findByText('<img src=x onerror=alert(1)> **bold**')).toBeInTheDocument();
    expect(document.querySelector('img')).toBeNull();
    expect(document.querySelector('a[href="http://evil.example"]')).toBeNull();
  });
});

describe('the memory card', () => {
  it('shows the line, where it applies and why, and keeps nothing by being drawn', async () => {
    const c = core(surface('memory'), memoryCard());
    await mount();
    expect(await screen.findByText('Remember this?')).toBeInTheDocument();
    expect(screen.getByText('Uses pnpm, not npm')).toBeInTheDocument();
    expect(screen.getByText('You said so while setting up the repo.')).toBeInTheDocument();
    expect(screen.getByText('Applies to every notebook.')).toBeInTheDocument();
    for (const name of ['Keep', 'Edit', 'Not now'])
      expect(screen.getByRole('button', { name })).toBeEnabled();
    expect(c.posts).toEqual([]);
  });

  it('Keep sends nothing but the line the person has, goes once, and says where it was kept, with Undo', async () => {
    const kept = memoryCard({
      state: 'done',
      line: 'Uses pnpm, not npm.',
      kept: { commit: 'abc1234', path: 'USER.md' },
    });
    const c = core(surface('memory'), memoryCard(), {
      'memory/keep': () => kept,
      'memory/undo': () => memoryCard({ state: 'undone' }),
    });
    await mount();
    const keep = await screen.findByRole('button', { name: 'Keep' });
    fireEvent.click(keep);
    fireEvent.click(keep);
    await screen.findByText('Kept in every notebook.');
    expect(c.posts.filter((p) => p.path.endsWith('memory/keep'))).toEqual([
      { path: `/surfaces/${ID}/memory/keep`, body: {} },
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Taken back. The memory file is as it was.')).toBeInTheDocument();
  });

  it('keeps the line as the person edited it before keeping', async () => {
    const c = core(surface('memory'), memoryCard(), {
      'memory/keep': () => memoryCard({ state: 'done', kept: { commit: 'abc1234', path: 'USER.md' } }),
    });
    await mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('The line to keep'), {
      target: { value: 'Prefers pnpm over npm' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    await waitFor(() => expect(c.posts).toHaveLength(1));
    expect(c.posts[0]?.body).toEqual({ line: 'Prefers pnpm over npm' });
  });

  it('will not keep an emptied line', async () => {
    core(surface('memory'), memoryCard());
    await mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('The line to keep'), { target: { value: '  ' } });
    expect(screen.getByRole('button', { name: 'Keep' })).toBeDisabled();
  });

  it('shows a line that disagrees beside the one kept, writes nothing, and asks which stays', async () => {
    const c = core(
      surface('memory'),
      memoryCard({
        state: 'conflict',
        line: 'Does not use British spelling.',
        conflict: { old: 'Uses British spelling.', new: 'Does not use British spelling.' },
      }),
      {
        'memory/choose': (b) =>
          b.keep === 'new'
            ? memoryCard({
                state: 'done',
                note: 'Replaced the line you had.',
                kept: { commit: 'abc1234', path: 'USER.md' },
              })
            : memoryCard({ state: 'declined', note: 'Kept the line you had.' }),
      },
    );
    await mount();
    const group = await screen.findByRole('group', { name: 'Two lines that disagree' });
    expect(within(group).getByText('Uses British spelling.')).toBeInTheDocument();
    expect(within(group).getByText('Does not use British spelling.')).toBeInTheDocument();
    expect(screen.getByText(/Nothing has been written\. Which stays\?/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Keep' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Keep the old line' }));
    expect(await screen.findByText('Kept the line you had.')).toBeInTheDocument();
    expect(c.posts).toEqual([{ path: `/surfaces/${ID}/memory/choose`, body: { keep: 'old' } }]);
  });

  it('says so when memory learning is off, and the person can press again', async () => {
    core(surface('memory'), memoryCard(), {
      'memory/keep': () =>
        memoryCard({
          note: 'Memory learning is off, so nothing was kept. Turn it on in Settings, Memory, then press Keep again.',
        }),
    });
    await mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Keep' }));
    expect(await screen.findByText(/Memory learning is off/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Keep' })).toBeEnabled();
  });

  it('carries the outside mark, and a private notebook says the line stays in it', async () => {
    core(
      surface('memory', { tainted: true, private: true }),
      memoryCard({
        outside: true,
        private: true,
        target: 'Pumps',
        scope: 'notebook',
        scope_note: 'This notebook keeps its data on this computer, so the line stays in it.',
      }),
    );
    await mount();
    expect(await screen.findByText(/Suggested after reading outside content/)).toBeInTheDocument();
    expect(
      screen.getByText(
        /Applies to Pumps\. This notebook keeps its data on this computer, so the line stays in it\./,
      ),
    ).toBeInTheDocument();
  });

  it('draws the model’s words as text, never as markup', async () => {
    core(surface('memory'), memoryCard({ line: '<script>alert(1)</script> **x**', why: '<b>because</b>' }));
    await mount();
    expect(await screen.findByText('<script>alert(1)</script> **x**')).toBeInTheDocument();
    expect(document.querySelector('script, b')).toBeNull();
  });

  it('says what went wrong when Core refuses', async () => {
    core(surface('memory'), memoryCard(), { 'memory/keep': () => refusal('That line looks like a secret.') });
    await mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Keep' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That line looks like a secret.');
  });
});
