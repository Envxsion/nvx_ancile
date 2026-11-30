/**
 * S1 and S2 in the Cockpit: the setting that says how the model reads a notebook's sources (Automatic follows
 * the model; a choice is saved on the notebook at once), the warning that appears only when a source marked
 * "Always include" did not fit, and the source menu's switch, which says what it will do now.
 */
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { setAlwaysInclude, setSourcesMode } from '../src/lib/sourcesReading';
import { sourceTarget } from '../src/menus/bindings/source';
import { ReadingControl, WarningLine } from '../src/sources/ReadingRow';
import { useNotify } from '../src/state/notify';

const patch = vi.mocked(api.patch);
const put = vi.mocked(api.put);

const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>{ui}</Tooltip.Provider>
    </QueryClientProvider>,
  );

afterEach(() => {
  vi.clearAllMocks();
  useNotify.setState({ toasts: [], history: [] } as never);
});

describe('How the model reads sources', () => {
  it('offers Automatic and the three ways, and shows the one chosen', () => {
    wrap(<ReadingControl id="n1" mode="look" onChange={() => undefined} />);
    const select = screen.getByLabelText("How the model reads this notebook's sources") as HTMLSelectElement;
    expect([...select.options].map((o) => o.text)).toEqual([
      'Automatic',
      'Read up front',
      'Let the model look',
      'Both',
    ]);
    expect(select.value).toBe('look');
  });

  it('reports a choice, and Automatic as none', () => {
    const onChange = vi.fn();
    wrap(<ReadingControl id="n1" mode={null} onChange={onChange} />);
    const select = screen.getByLabelText("How the model reads this notebook's sources");
    fireEvent.change(select, { target: { value: 'both' } });
    expect(onChange).toHaveBeenLastCalledWith('both');
    fireEvent.change(select, { target: { value: '' } });
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it('is saved on the notebook, and a refusal is said in plain words', async () => {
    patch.mockResolvedValueOnce({});
    expect(await setSourcesMode('nbk_1', 'look')).toBe(true);
    expect(patch).toHaveBeenCalledWith('/notebooks/nbk_1', { sources_mode: 'look' });
    patch.mockRejectedValueOnce(new Error('down'));
    expect(await setSourcesMode('nbk_1', null)).toBe(false);
  });
});

describe('Always include', () => {
  it('shows a warning only when something did not fit', () => {
    const { rerender } = wrap(<WarningLine warning={null} />);
    expect(screen.queryByTestId('always-include-warning')).toBeNull();
    rerender(
      <QueryClientProvider client={queryClient}>
        <WarningLine warning={'"Glossary" does not fit in the 12,000 tokens that Always include may use.'} />
      </QueryClientProvider>,
    );
    expect(screen.getByTestId('always-include-warning').textContent).toContain('"Glossary" does not fit');
  });

  it('marks a source, and says so when the source did not fit', async () => {
    put.mockResolvedValueOnce({
      budget_tokens: 12_000,
      used_tokens: 11_000,
      items: [{ source_id: 'src_9', title: 'Glossary', marked_at: 'x', tokens: 4_000, state: 'left_out' }],
      warning: '"Glossary" does not fit.',
    });
    expect(await setAlwaysInclude('nbk_1', 'src_9', true)).toBe(true);
    expect(put).toHaveBeenCalledWith('/notebooks/nbk_1/sources/src_9/always-include', { on: true });
    await waitFor(() =>
      expect(useNotify.getState().history.some((n) => /does not fit/.test(n.title))).toBe(true),
    );
  });

  it('is a switch in the source menu that names what it will do', () => {
    const source = { id: 'src_9', title: 'Glossary', kind: 'file', status: 'ready', tags: [] } as never;
    const ctx = { notebookId: 'nbk_1', rename: () => undefined, editDetails: () => undefined };
    const off = sourceTarget(source, ctx);
    const on = sourceTarget(source, { ...ctx, always: true });
    expect(off.facts).not.toContain('alwaysIncluded');
    expect(on.facts).toContain('alwaysIncluded');
    const toggle = vi.fn();
    const run = sourceTarget(source, { ...ctx, toggleAlways: toggle }).bindings['always-include'] as unknown;
    (typeof run === 'function' ? run : (run as { run: () => void }).run)();
    expect(toggle).toHaveBeenCalledOnce();
  });
});
