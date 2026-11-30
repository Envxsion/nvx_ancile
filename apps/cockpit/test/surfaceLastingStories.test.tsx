/**
 * DI3f: the gallery's stories for the schedule and memory cards draw in the normal and the hard data sets, name each
 * state a person can meet, none of them fails its checks, and the ones that need a press (Edit, Try it once now) show
 * what that press shows. Layout bounds at three widths in both worlds are the gallery's own run, not this one.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import stories from '../src/surfaces/kinds/Lasting.stories';
import { hardOrNormal } from '../testbed/gallery/ctx';
import { isNa } from '../testbed/gallery/types';

afterEach(() => cleanup());

const ctx = (data: 'normal' | 'hard') =>
  hardOrNormal(data, { api: () => undefined, query: () => undefined, ago: () => '2026-11-24T00:00:00Z' });

const draw = (name: string, data: 'normal' | 'hard' = 'normal') => {
  const state = stories.states[name];
  if (!state || isNa(state)) throw new Error(`${name} is not a drawn state`);
  return render(<div>{state.render(ctx(data))}</div>);
};

describe('surfaces.lasting stories', () => {
  it('names the states a person can meet', () => {
    expect(Object.keys(stories.states)).toEqual(
      expect.arrayContaining([
        'schedule-ready',
        'schedule-model-and-notebook',
        'schedule-editing',
        'schedule-time-unreadable',
        'schedule-tried-once',
        'schedule-harm-check-not-sure',
        'schedule-created',
        'schedule-taken-back',
        'schedule-removed-elsewhere',
        'schedule-not-now',
        'schedule-after-outside-content',
        'memory-ready',
        'memory-editing',
        'memory-kept',
        'memory-already-kept',
        'memory-disagrees-with-a-kept-line',
        'memory-taken-back',
        'memory-not-now',
        'memory-learning-off',
        'memory-after-outside-content',
        'high-contrast',
        'loading',
        'error',
        'partial',
        'offline',
        'private',
      ]),
    );
  });

  for (const data of ['normal', 'hard'] as const)
    it(`draws every state in the ${data} data set inside the one frame, and none fails its checks`, async () => {
      for (const [name, state] of Object.entries(stories.states)) {
        if (isNa(state)) continue;
        const { container, unmount } = render(<div>{state.render(ctx(data))}</div>);
        expect(container.querySelector('figure.sf'), `${name} (${data})`).not.toBeNull();
        expect(
          container.querySelector('figure.sf[data-state="failed"]'),
          `${name} (${data}) failed`,
        ).toBeNull();
        unmount();
      }
    }, 60_000);

  it('Edit shows the words and the time to change', async () => {
    draw('schedule-editing');
    await waitFor(() => expect(screen.getByLabelText('When')).toBeInTheDocument());
    expect(screen.getByLabelText('What to run')).toBeInTheDocument();
  });

  it('Try it once now shows what a run would do and that nothing was made', async () => {
    draw('schedule-tried-once');
    expect(await screen.findByText(/Nothing was made\. This is what a run would do/)).toBeInTheDocument();
  });

  it('a card Core did not answer says so, and one still being read holds its place', async () => {
    draw('error');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    cleanup();
    const { container } = draw('loading');
    expect(container.querySelector('.sf__wait')).not.toBeNull();
  });

  it('shows the disagreement beside the kept line and the outside mark, and says where it was kept', async () => {
    draw('memory-disagrees-with-a-kept-line');
    expect(await screen.findByRole('group', { name: 'Two lines that disagree' })).toBeInTheDocument();
    cleanup();
    draw('memory-after-outside-content');
    expect(await screen.findByText(/Suggested after reading outside content/)).toBeInTheDocument();
    cleanup();
    draw('memory-kept');
    expect(await screen.findByText('Kept in every notebook.')).toBeInTheDocument();
  });
});
