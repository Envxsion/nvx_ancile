/**
 * M6: the "Used:" line of an answer's receipt after a person has changed memory. An edited entry
 * shows as it reads now with a quiet marker; a removed one is named without its words.
 */
import type { ExplainMemoryUsed } from '@nvx/contracts';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, title }: { children: ReactNode; title?: string }) => (
    <a href="#link" title={title}>
      {children}
    </a>
  ),
}));

import { MemoryUsed } from '../src/receipt/Sections';

const used = (over: Partial<ExplainMemoryUsed>): ExplainMemoryUsed => ({
  path: 'USER.md',
  key: 'k1',
  text: 'Prefers tabs.',
  commit: 'abc1234def',
  state: 'present',
  ...over,
});

describe('the Used: line', () => {
  it('marks an entry edited since the answer, and says nothing about one left alone', () => {
    render(
      <MemoryUsed
        used={[
          used({ state: 'edited', text: 'Prefers tabs in Go.' }),
          used({ key: 'k2', text: 'Keeps answers short.' }),
        ]}
      />,
    );
    expect(screen.getAllByRole('img', { name: 'Edited since this answer' })).toHaveLength(1);
    expect(screen.getByText('Prefers tabs in Go').closest('span')).toContainElement(
      screen.getByRole('img', { name: 'Edited since this answer' }),
    );
  });

  it('names a removed entry without its words, and does not link to it', () => {
    render(<MemoryUsed used={[used({ state: 'removed', text: '', key: 'gone' })]} />);
    expect(screen.getByText('An entry you removed since')).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
  });
});
