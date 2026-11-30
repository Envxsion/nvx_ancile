/**
 * Tools panel, tools on demand (MC4, TD1): it says whether tools are found
 * on demand, shows each connector as always on or found on demand, and sends
 * exactly what Core's contract asks for when a connector is pinned, its
 * description is edited or reset, or the cap is changed.
 */
import type { ToolDemandView } from '@nvx/contracts';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ToolsOnDemandView } from '../src/ops/ToolsOnDemand';

const view = (p: Partial<ToolDemandView> = {}): ToolDemandView => ({
  active: true,
  reason: 'over_count',
  cap: 30,
  budget_bytes: 24_000,
  max_loaded: 40,
  default_max_loaded: 40,
  default_cap: 30,
  default_budget_bytes: 24_000,
  connector_tools: 62,
  connector_bytes: 31_000,
  always_on_tools: 6,
  connectors: [
    {
      id: 'github',
      kind: 'mcp',
      tools: 40,
      line: 'create_issue, list_pulls, and 38 more',
      edited: false,
      pinned: false,
      mode: 'on_demand',
    },
    { id: 'docs', kind: 'mcp', tools: 22, line: 'The team wiki', edited: true, pinned: true, mode: 'always' },
  ],
  ...p,
});

const draw = (data: ToolDemandView, onSave = vi.fn()) => {
  render(<ToolsOnDemandView status="ready" data={data} onSave={onSave} onRetry={() => undefined} />);
  return onSave;
};

describe('tools on demand', () => {
  it('says it is on, and shows each connector as always on or found on demand', () => {
    draw(view());
    expect(screen.getByRole('status').textContent).toContain('Found on demand now');
    expect(screen.getByText(/40 tools · Found on demand/)).toBeTruthy();
    expect(screen.getByText(/22 tools · Always on/)).toBeTruthy();
  });

  it('says it is off below the cap, and says so plainly when nothing is connected', () => {
    draw(view({ active: false, reason: null, connector_tools: 12, connectors: [] }));
    expect(screen.getByRole('status').textContent).toBe(
      'Off for now. All 12 connector tools go with every request.',
    );
  });

  it('says there is nothing connected yet', () => {
    draw(view({ active: false, reason: null, connector_tools: 0, connectors: [] }));
    expect(screen.getByRole('status').textContent).toContain('No connected tools yet');
  });

  it('pins a connector and unpins another, keeping the rest of the pins', () => {
    const onSave = draw(view());
    fireEvent.click(screen.getByRole('switch', { name: 'Keep github always on' }));
    expect(onSave).toHaveBeenCalledWith({ pinned: ['docs', 'github'] });
    fireEvent.click(screen.getByRole('switch', { name: 'Keep docs always on' }));
    expect(onSave).toHaveBeenLastCalledWith({ pinned: [] });
  });

  it('saves an edited description, and puts the made one back on request', () => {
    const onSave = draw(view());
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit description' })[0] as HTMLElement);
    const box = screen.getByLabelText('Description of github for the assistant');
    fireEvent.change(box, { target: { value: 'Issues and pull requests' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onSave).toHaveBeenCalledWith({ index: { github: 'Issues and pull requests' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use the made one' }));
    expect(onSave).toHaveBeenLastCalledWith({ index: { docs: null } });
  });

  it('leaves the description alone when editing is cancelled', () => {
    const onSave = draw(view());
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit description' })[0] as HTMLElement);
    const box = screen.getByLabelText('Description of github for the assistant');
    fireEvent.change(box, { target: { value: 'Something else' } });
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(onSave).not.toHaveBeenCalled();
  });

  it('saves the cap when the field is left, refuses a number out of range, and goes back to the default', () => {
    const onSave = draw(view({ cap: 45 }));
    const cap = screen.getByLabelText('Find tools on demand above') as HTMLInputElement;
    fireEvent.change(cap, { target: { value: '60' } });
    fireEvent.blur(cap);
    expect(onSave).toHaveBeenCalledWith({ cap: 60 });
    fireEvent.change(cap, { target: { value: '0' } });
    fireEvent.blur(cap);
    expect(onSave).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Back to 30' }));
    expect(onSave).toHaveBeenLastCalledWith({ cap: 30 });
  });

  it('shows a loading state and a failed read', () => {
    const { rerender } = render(
      <ToolsOnDemandView status="pending" onSave={vi.fn()} onRetry={() => undefined} />,
    );
    expect(screen.getByLabelText('Loading tool settings')).toBeTruthy();
    rerender(
      <ToolsOnDemandView
        status="error"
        error={new Error('offline')}
        onSave={vi.fn()}
        onRetry={() => undefined}
      />,
    );
    expect(screen.getByRole('button', { name: /try again|retry/i })).toBeTruthy();
  });
});
