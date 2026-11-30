/**
 * The composer's track (25 Nov). A thread could stack a dozen notices above the message box, each pushing it
 * further down. Now what only informs is a pill in one floating row, and only what stops the next turn stands
 * above the box, one at a time. These tests hold the rules (which is which, the order, the overflow, what a
 * screen reader hears) and the screen (the box does not move, every notice is still reachable).
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ComposerTrack, SETTLE_MS, TrackBlocker } from '../src/thread/ComposerTrack';
import { arrange, arrivals, arrivalWords, MAX_PILLS, RANK, type TrackNotice } from '../src/thread/track';
import { createTrackStore, TrackItem, TrackProvider } from '../src/thread/trackStore';

const note = (id: string, over: Partial<TrackNotice> = {}): TrackNotice => ({
  id,
  tier: 'pill',
  rank: 100,
  icon: 'clock',
  label: id,
  tone: 'calm',
  body: <p>{`${id} in full`}</p>,
  ...over,
});
const ids = (xs: TrackNotice[]) => xs.map((n) => n.id);

describe('arrange: which notice stands where', () => {
  it('puts the most urgent blocker above the box, alone', () => {
    const r = arrange([
      note('busy', { tier: 'blocker', rank: RANK.busy }),
      note('gone', { tier: 'blocker', rank: RANK.modelGone }),
      note('queued', { rank: RANK.queued }),
    ]);
    expect(r.inline?.id).toBe('gone');
  });

  it('keeps every other blocker as the first pill, never calmer than a warning', () => {
    const r = arrange([
      note('gone', { tier: 'blocker', rank: RANK.modelGone, tone: 'fail' }),
      note('busy', { tier: 'blocker', rank: RANK.busy, tone: 'calm' }),
      note('queued', { rank: RANK.queued }),
    ]);
    expect(ids(r.pills)).toEqual(['busy', 'queued']);
    expect(r.pills[0]?.tone).toBe('warn');
    // A failure stays a failure when it has to wait.
    const f = arrange([
      note('a', { tier: 'blocker', rank: 1 }),
      note('b', { tier: 'blocker', rank: 2, tone: 'fail' }),
    ]);
    expect(f.pills[0]?.tone).toBe('fail');
  });

  it('puts nothing inline when nothing blocks, and orders pills by rank then id', () => {
    const r = arrange([note('b', { rank: 5 }), note('c', { rank: 5 }), note('a', { rank: 9 })]);
    expect(r.inline).toBeNull();
    expect(ids(r.pills)).toEqual(['b', 'c', 'a']);
  });

  it('counts the pills past the limit behind one chip and drops none', () => {
    const many = Array.from({ length: MAX_PILLS + 3 }, (_, i) => note(`p${i}`, { rank: i }));
    const r = arrange(many);
    expect(r.pills).toHaveLength(MAX_PILLS);
    expect(r.more).toHaveLength(3);
    expect(ids([...r.pills, ...r.more])).toEqual(ids(many));
  });

  it('is the same wherever the notices were registered from', () => {
    const a = note('a', { rank: 2 });
    const b = note('b', { rank: 1 });
    expect(ids(arrange([a, b]).pills)).toEqual(ids(arrange([b, a]).pills));
  });

  it('ranks are all different, so no two notices tie by accident', () => {
    const values = Object.values(RANK);
    expect(new Set(values).size).toBe(values.length);
  });
});

describe('arrivals: what a screen reader is told', () => {
  it('names what is new, once, and leaves out what was already told', () => {
    const first = arrivals(new Set(), [note('a'), note('b')]);
    expect(ids(first.fresh)).toEqual(['a', 'b']);
    const again = arrivals(first.seen, [note('a'), note('b')]);
    expect(again.fresh).toHaveLength(0);
    const third = arrivals(again.seen, [note('a'), note('b'), note('c', { label: 'Queued' })]);
    expect(arrivalWords(third.fresh)).toBe('Queued');
  });

  it('forgets what went away, so it is news when it comes back', () => {
    const one = arrivals(new Set(), [note('a')]);
    const gone = arrivals(one.seen, []);
    expect(gone.seen.size).toBe(0);
    expect(ids(arrivals(gone.seen, [note('a')]).fresh)).toEqual(['a']);
  });

  it('leaves out the blocker above the box, which is a live region of its own', () => {
    const r = arrivals(new Set(), [note('gone', { tier: 'blocker', rank: 1 }), note('q')]);
    expect(ids(r.fresh)).toEqual(['q']);
  });

  it('puts a count in the words when there are several of a kind', () => {
    expect(arrivalWords([note('q', { label: 'Messages queued', count: 3 })])).toBe('Messages queued (3)');
  });
});

/** A thread's worth of notices mounted as sources, with the track and the blocker slot beside them. */
function Thread({
  items,
  extra = null,
}: {
  items: Record<string, Omit<TrackNotice, 'id'> | null>;
  extra?: React.ReactNode;
}) {
  return (
    <>
      {Object.entries(items).map(([id, n]) => (
        <TrackItem key={id} id={id} n={n} />
      ))}
      <ComposerTrack />
      <div data-testid="column">
        <TrackBlocker />
        <textarea aria-label="Message" />
        {extra}
      </div>
    </>
  );
}
const mount = (items: Record<string, Omit<TrackNotice, 'id'> | null>) => {
  const store = createTrackStore();
  const view = (it: typeof items) => (
    <TrackProvider store={store}>
      <Thread items={it} />
    </TrackProvider>
  );
  const r = render(view(items));
  return { ...r, update: (it: typeof items) => r.rerender(view(it)), store };
};
const strip = ({ id: _id, ...rest }: TrackNotice) => rest;

describe('the track on screen', () => {
  it('draws a notice that only informs as a pill, and opens its whole notice on press', () => {
    mount({
      cost: strip(
        note('cost', {
          label: 'Re-reads 84k tokens',
          body: <button type="button">Hide for this model</button>,
        }),
      ),
    });
    const pill = screen.getByRole('button', { name: /Re-reads 84k tokens/ });
    expect(screen.queryByRole('button', { name: 'Hide for this model' })).toBeNull();
    fireEvent.click(pill);
    expect(screen.getByRole('button', { name: 'Hide for this model' })).toBeInTheDocument();
  });

  it('puts a blocker above the box and not in the row', () => {
    mount({
      gone: strip(
        note('gone', { tier: 'blocker', rank: RANK.modelGone, body: <p role="alert">Model is gone</p> }),
      ),
      cost: strip(note('cost', { label: 'Re-reads 84k tokens' })),
    });
    const column = screen.getByTestId('column');
    expect(within(column).getByRole('alert')).toHaveTextContent('Model is gone');
    // The row holds the pill and not the blocker.
    expect(screen.queryByRole('button', { name: /Model is gone/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Re-reads 84k tokens/ })).toBeInTheDocument();
  });

  it('moves the next blocker above the box when the first is dealt with, and loses none', () => {
    const items = {
      gone: strip(note('gone', { tier: 'blocker', rank: 1, label: 'Model gone', body: <p>gone body</p> })),
      busy: strip(note('busy', { tier: 'blocker', rank: 2, label: 'Window busy', body: <p>busy body</p> })),
    };
    const { update } = mount(items);
    const column = screen.getByTestId('column');
    expect(within(column).getByText('gone body')).toBeInTheDocument();
    // The second waits as a pill, still one press from its words.
    fireEvent.click(screen.getByRole('button', { name: /Window busy/ }));
    expect(screen.getByText('busy body')).toBeInTheDocument();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

    update({ gone: null, busy: items.busy });
    expect(within(screen.getByTestId('column')).getByText('busy body')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Window busy/ })).toBeNull();
  });

  it('shows a count chip when pills overflow, and every notice is behind it', () => {
    const items: Record<string, Omit<TrackNotice, 'id'>> = {};
    for (let i = 0; i < MAX_PILLS + 2; i++)
      items[`p${i}`] = strip(note(`p${i}`, { rank: i, label: `Pill ${i}`, body: <p>{`body ${i}`}</p> }));
    mount(items);
    expect(screen.getAllByRole('button', { name: /Show details/ })).toHaveLength(MAX_PILLS);
    const chip = screen.getByRole('button', { name: '2 more notices. Show them' });
    expect(chip).toHaveTextContent('+2');
    fireEvent.click(chip);
    expect(screen.getByText(`body ${MAX_PILLS}`)).toBeInTheDocument();
    expect(screen.getByText(`body ${MAX_PILLS + 1}`)).toBeInTheDocument();
  });

  it('does not move the message box when notices come and go', () => {
    // Nothing the track does changes what the column holds: the pill row is outside it.
    const { update } = mount({});
    const before = screen.getByTestId('column').innerHTML;
    update({
      a: strip(note('a')),
      b: strip(note('b')),
      c: strip(note('c', { rank: 1 })),
      d: strip(note('d', { rank: 2 })),
    });
    expect(screen.getByTestId('column').innerHTML).toBe(before);
    update({});
    expect(screen.getByTestId('column').innerHTML).toBe(before);
  });

  it('draws nothing for a notice that has nothing to say', () => {
    mount({ a: null });
    expect(screen.queryByRole('group')).toBeNull();
  });

  it('shows a count on a pill that stands for several things', () => {
    mount({ q: strip(note('q', { label: 'Messages queued', count: 3 })) });
    expect(screen.getByRole('button', { name: /Messages queued/ })).toHaveTextContent('3');
  });

  it('can be reached with the keyboard and names itself', () => {
    mount({ q: strip(note('q', { label: 'Message queued' })) });
    expect(screen.getByRole('group', { name: 'Notices for this thread' })).toBeInTheDocument();
    const pill = screen.getByRole('button', { name: 'Message queued. Show details' });
    pill.focus();
    expect(pill).toHaveFocus();
    // A pill is a native button: Enter and Space open it with no key handling of ours.
    expect(pill.tagName).toBe('BUTTON');
  });
});

describe('what a screen reader hears from the track', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-25T10:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  const live = () => document.querySelector('[role="status"][aria-live="polite"]') as HTMLElement;

  it('is silent for what was there when the thread opened', () => {
    mount({ q: strip(note('q', { label: 'Message queued' })) });
    expect(live()).toHaveTextContent('');
  });

  it('says what arrives afterwards, once, and not again on a redraw', () => {
    const q = strip(note('q', { label: 'Message queued' }));
    const { update } = mount({ q });
    act(() => {
      vi.setSystemTime(Date.now() + SETTLE_MS + 50);
    });
    update({ q, w: strip(note('w', { label: 'Node is asleep', rank: 200 })) });
    expect(live()).toHaveTextContent('Node is asleep');
    // The same notices redrawn, even with new words inside: nothing more is said.
    update({ q, w: strip(note('w', { label: 'Node is asleep', rank: 200, body: <p>changed</p> })) });
    expect(live()).toHaveTextContent('Node is asleep');
    expect(live().textContent).not.toMatch(/Message queued/);
  });

  it('clears the line when what it said is gone', () => {
    const q = strip(note('q', { label: 'Message queued' }));
    const { update } = mount({});
    act(() => {
      vi.setSystemTime(Date.now() + SETTLE_MS + 50);
    });
    update({ q });
    expect(live()).toHaveTextContent('Message queued');
    update({});
    expect(live()).toHaveTextContent('');
  });
});

describe('a notice outside a track', () => {
  it('draws its own words where it stands, as it did before the track', () => {
    render(<TrackItem id="x" n={strip(note('x', { body: <p>drawn in place</p> }))} />);
    expect(screen.getByText('drawn in place')).toBeInTheDocument();
  });
});
