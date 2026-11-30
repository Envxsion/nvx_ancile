/**
 * ------------------------------------------------------------------
 *  Title    |  CC5: the seam notes for a handoff pack
 *  Ref      |  handoff/PackSeam.tsx · thread/ModelSeam.tsx
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A thread started from a pack says so in one quiet line
 *           |  in the person's own 12-hour clock, and says when the
 *           |  repository had moved on. An engine that took over from
 *           |  a pack says which one at the seam, and on hover that a
 *           |  handoff stood in the summary's place.
 *  How      |  The real components over a mocked Core client.
 * ------------------------------------------------------------------
 */

import type { EngineHandover } from '@nvx/contracts';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return {
    ...real,
    api: { get: vi.fn(async () => []), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() },
  };
});

import { PackSeam } from '../src/handoff/PackSeam';
import { queryClient } from '../src/lib/query';
import { handoverWords, SeamActions } from '../src/thread/ModelSeam';

const handover = (over: Partial<EngineHandover> = {}): EngineHandover => ({
  from: 'openai/gpt-5',
  from_name: 'GPT-5',
  turns: 2,
  sources: 1,
  summary: 'pack',
  asks_again: true,
  ...over,
});

describe('the seam of a pack', () => {
  // The seam says only the time for a handoff written today, and adds the day after that (whenLabel), so the
  // clock is held ten minutes after the pack was written: these tests broke three days after they were written.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-22T14:20:00.000Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('says a thread started from a handoff, with the time in 12-hour form', () => {
    render(<PackSeam seed={{ pack_id: 'hop_1', written_at: '2026-11-22T14:10:00.000Z', stale: 'fresh' }} />);
    expect(screen.getByText(/^Continued from a handoff written at \d{1,2}:\d{2} (am|pm)$/)).toBeTruthy();
    expect(screen.queryByText(/moved on/)).toBeNull();
  });

  it('adds that the repository had moved on when it was loaded', () => {
    render(
      <PackSeam seed={{ pack_id: 'hop_1', written_at: '2026-11-22T14:10:00.000Z', stale: 'moved_on' }} />,
    );
    expect(screen.getByText(/had moved on when it was loaded/)).toBeTruthy();
  });

  it('names the pack at the seam where an engine took over, and says what stood in the summary’s place', () => {
    render(
      <QueryClientProvider client={queryClient}>
        <Tooltip.Provider>
          <SeamActions
            threadId="thr_1"
            modelId="acp/opencode"
            handover={handover({ pack: { id: 'hop_1', written_at: '2026-11-22T14:10:00.000Z' } })}
          />
        </Tooltip.Provider>
      </QueryClientProvider>,
    );
    const note = screen.getByText(/Took over from GPT-5/);
    expect(note.textContent).toMatch(
      /Took over from GPT-5 · Continued from a handoff written at \d{1,2}:\d{2} (am|pm)/,
    );
    expect(note.getAttribute('title')).toMatch(/a handoff written from this thread/);
  });

  it('is the old line when no pack was used', () => {
    expect(handoverWords(handover({ summary: 'paragraph' }))).toBe(
      'Handed the last 2 turns, 1 source by title and a summary. Anything it asks is asked again.',
    );
  });
});
