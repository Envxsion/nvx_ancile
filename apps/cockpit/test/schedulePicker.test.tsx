/**
 * The one schedule picker, Coming up, and the Output setting (SD1, AU1): what a person sees and can do,
 * with a fixed clock and fixed zones so the words read the same on every computer.
 */
import type { AutomationOutput, ComingUp } from '@nvx/contracts';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { OutputSetting } from '../src/ops/OutputSetting';
import { ComingUpList } from '../src/schedule/ComingUp';
import { cronFromDraft, DEFAULT_DRAFT, draftFromCron, type ScheduleDraft } from '../src/schedule/draft';
import { SchedulePicker } from '../src/schedule/SchedulePicker';

const NOW = new Date('2026-10-08T00:30:00Z'); // 11:30 in Melbourne

function Harness({
  start = '0 9 * * *',
  zone = 'Australia/Melbourne',
  here = 'Australia/Melbourne',
  modes,
  seen,
}: {
  start?: string;
  zone?: string;
  here?: string;
  modes?: ScheduleDraft['mode'][];
  seen: string[];
}) {
  const [d, setD] = useState(draftFromCron(start));
  return (
    <SchedulePicker
      value={d}
      zone={zone}
      here={here}
      now={NOW}
      locale="en-GB"
      {...(modes && { modes })}
      onChange={(next) => {
        setD(next);
        seen.push(cronFromDraft(next));
      }}
    />
  );
}

const words = () => screen.getByRole('textbox', { name: 'Or say it in words' });

describe('the schedule picker in words', () => {
  it('fills the same fields from "weekdays at 9", and says how it read it', () => {
    const seen: string[] = [];
    render(<Harness seen={seen} />);
    fireEvent.change(words(), { target: { value: 'weekdays at 9' } });
    expect(seen.at(-1)).toBe('0 9 * * 1,2,3,4,5');
    expect(screen.getByRole('radio', { name: 'Weekly' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText('Reads as: Every weekday at 09:00.')).toBeInTheDocument();
  });

  it('says what to write when it cannot read a phrase, and changes nothing', () => {
    const seen: string[] = [];
    render(<Harness seen={seen} />);
    fireEvent.change(words(), { target: { value: 'every 2 minutes' } });
    expect(screen.getByText('Leave at least 5 minutes between runs.')).toBeInTheDocument();
    expect(words()).toHaveAttribute('aria-invalid', 'true');
    expect(seen).toEqual([]);
    fireEvent.change(words(), { target: { value: 'weekdays' } });
    expect(screen.getByText(/Add a time/)).toBeInTheDocument();
  });

  it('opens Custom with the schedule word for word when the picker was narrowed', () => {
    const seen: string[] = [];
    render(<Harness seen={seen} modes={['daily', 'weekly']} />);
    expect(screen.queryByRole('radio', { name: 'Minutes' })).toBeNull();
    fireEvent.change(words(), { target: { value: 'first monday of the month at 9' } });
    expect(seen.at(-1)).toBe('0 9 * * 1#1');
    expect(screen.getByRole('radio', { name: 'Custom' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('textbox', { name: 'Cron schedule' })).toHaveValue('0 9 * * 1#1');
    expect(screen.getByText('Reads as: On the first Monday of every month at 09:00.')).toBeInTheDocument();
  });

  it('clears the words when the fields are used instead', () => {
    const seen: string[] = [];
    render(<Harness seen={seen} start="0 9 * * 1" />);
    fireEvent.change(words(), { target: { value: 'daily at 7' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Daily' }));
    expect(words()).toHaveValue('');
  });
});

describe('the next runs and the zone', () => {
  it('shows the next run, five behind a disclosure, and the zone it is read in', () => {
    render(<Harness seen={[]} start="0 9 * * 1-5" />);
    // Thursday 8 October, 11:30 in Melbourne: the next weekday 09:00 is Friday.
    expect(screen.getByText(/Next:/).textContent).toContain('Fri 9 Oct');
    fireEvent.click(screen.getByRole('button', { name: 'Next 5 runs' }));
    const list = screen.getAllByRole('listitem');
    expect(list).toHaveLength(5);
    expect(list[0]?.textContent).toContain('Fri 9 Oct');
    expect(list[1]?.textContent).toContain('Mon 12 Oct');
    expect(screen.getByText('Read in Australia/Melbourne (UTC+11).')).toBeInTheDocument();
  });

  it('names both zones, and each run in your own time, when they differ', () => {
    render(<Harness seen={[]} start="0 9 * * 1-5" zone="America/New_York" here="Australia/Melbourne" />);
    expect(screen.getByText(/Read in America\/New York \(UTC-4\)\./)).toBeInTheDocument();
    expect(screen.getByText(/This computer is in Australia\/Melbourne \(UTC\+11\)\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next 5 runs' }));
    const first = screen.getAllByRole('listitem')[0];
    // 09:00 in New York is midnight the next day in Melbourne.
    expect(first?.textContent).toContain('09:00');
    expect(first?.textContent).toContain('for you');
  });

  it('shows no runs for a schedule that cannot be used, and says why', () => {
    render(<Harness seen={[]} start="* * * * *" />);
    expect(screen.queryByText(/Next:/)).toBeNull();
    expect(screen.getByText('Leave at least 5 minutes between runs.')).toBeInTheDocument();
    expect(DEFAULT_DRAFT.mode).toBe('daily');
  });
});

const data = (over: Partial<ComingUp> = {}): ComingUp => ({
  zone: 'Australia/Melbourne',
  from: NOW.toISOString(),
  until: new Date(NOW.getTime() + 86_400_000).toISOString(),
  items: [
    {
      id: 'memory_backup',
      source: 'backup',
      title: 'Back up memory',
      words: 'Every hour',
      at: '2026-10-08T01:00:00.000Z',
      later: ['2026-10-08T02:00:00.000Z'],
      count: 24,
      zone: 'Australia/Melbourne',
      href: '/admin/automations',
      note: null,
    },
    {
      id: 'rul_1',
      source: 'node_schedule',
      title: 'Stop all nodes',
      words: 'Every day at 19:00',
      at: '2026-10-08T23:00:00.000Z',
      later: [],
      count: 1,
      zone: 'America/New_York',
      href: '/compute',
      note: null,
    },
  ],
  unknown: [],
  ...over,
});

describe('Coming up', () => {
  it('lists every scheduler with its first run, how many more, and another zone when it differs', () => {
    render(<ComingUpList data={data()} locale="en-GB" />);
    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(within(rows[0] as HTMLElement).getByText('Back up memory')).toBeInTheDocument();
    expect(rows[0]?.textContent).toContain('Backup · Every hour · 23 more');
    expect(rows[1]?.textContent).toContain('Node schedule · Every day at 19:00 · New York time');
    expect(screen.getByRole('heading', { name: /Coming up/ })).toBeInTheDocument();
  });

  it('says so when nothing is scheduled', () => {
    render(<ComingUpList data={data({ items: [] })} />);
    expect(screen.getByText('Nothing is scheduled in the next 24 hours.')).toBeInTheDocument();
  });

  it('marks node schedules unknown when the Controller could not be asked, and still lists the rest', () => {
    render(
      <ComingUpList
        data={data({
          unknown: [
            {
              source: 'node_schedule',
              reason: 'The Controller is not answering, so node schedules are not shown. Everything else is.',
            },
          ],
        })}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Node schedules: unknown.');
    expect(screen.getByText('Back up memory')).toBeInTheDocument();
  });
});

describe('the Output setting', () => {
  function Out({ start }: { start: AutomationOutput }) {
    const [o, setO] = useState<AutomationOutput>(start);
    const [only, setOnly] = useState(false);
    return (
      <>
        <OutputSetting
          output={o}
          onOutput={setO}
          onlyIfChanged={only}
          onOnlyIfChanged={setOnly}
          notebooks={[
            { id: 'nbk_1', title: 'Pumps' },
            { id: 'nbk_2', title: 'Clients' },
          ]}
        />
        <output data-testid="state">{JSON.stringify({ o, only })}</output>
      </>
    );
  }

  it('picks where the answer goes, and says what a deleted target does', () => {
    render(<Out start={{ kind: 'new_thread' }} />);
    expect(screen.getByText(/Each run opens its own thread/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'One thread' }));
    expect(screen.getByText(/the next run starts a new one and says so/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'A note' }));
    expect(screen.getByRole('combobox')).toHaveValue('nbk_1');
    expect(screen.getByText(/a private notebook keeps its limits/)).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'nbk_2' } });
    expect(screen.getByTestId('state').textContent).toContain('"notebook_id":"nbk_2"');
  });

  it('switches "Only tell me if it changed"', () => {
    render(<Out start={{ kind: 'new_thread' }} />);
    fireEvent.click(screen.getByRole('switch', { name: 'Only tell me if it changed' }));
    expect(screen.getByTestId('state').textContent).toContain('"only":true');
  });
});
