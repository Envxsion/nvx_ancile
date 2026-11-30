/**
 * ------------------------------------------------------------------
 *  Title    |  Bars, lists and tables: behaviour and sheets
 *  Ref      |  UO1d
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Each family answers the keyboard and the hand the way
 *           |  its contract says: a list moves with the arrows, Home
 *           |  and End and a typed letter, and its trailing actions are
 *           |  in the tab order without hover; a table sorts and
 *           |  selects by keyboard and says what it is waiting for or
 *           |  what failed; a bar moves what does not fit into a menu.
 *           |  The sheets use tokens only and key Reduced motion on
 *           |  Ancile's own setting.
 * ------------------------------------------------------------------
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  Bar,
  BarOverflow,
  BarSegment,
  fitCount,
  List,
  ListRow,
  nextRowIndex,
  Table,
  Tbody,
  Td,
  Th,
  Thead,
  Tr,
  typeaheadIndex,
} from '@nvx/aperture';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const APERTURE = join(__dirname, '..', '..', '..', 'packages', 'aperture', 'src');

describe('List', () => {
  const rows = (onSelect = vi.fn()) => (
    <List label="Notebooks" typeahead>
      <ListRow title="Alpha" onSelect={onSelect} actions={<button type="button">Rename Alpha</button>} />
      <ListRow title="Bravo" onSelect={onSelect} selected />
      <ListRow title="Brook" onSelect={onSelect} disabled />
      <ListRow title="Charlie" onSelect={onSelect} active />
    </List>
  );

  it('keeps one row in the tab order and moves with the arrows, Home and End', () => {
    render(rows());
    const main = screen
      .getAllByRole('button', { name: /Alpha|Bravo|Charlie/ })
      .filter((b) => b.hasAttribute('data-row-main'));
    // The active row (Charlie) is the one in the tab order.
    expect(main.filter((m) => m.tabIndex === 0)).toHaveLength(1);
    expect(main.find((m) => m.textContent === 'Charlie')?.tabIndex).toBe(0);
    main[0]?.focus();
    fireEvent.keyDown(main[0] as HTMLElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(main[1]);
    fireEvent.keyDown(main[1] as HTMLElement, { key: 'End' });
    expect(document.activeElement).toBe(main[2]); // Brook is disabled: Charlie is the last you can reach
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Home' });
    expect(document.activeElement).toBe(main[0]);
  });

  it('jumps to the next row that starts with a typed letter', () => {
    render(rows());
    const alpha = screen.getByRole('button', { name: 'Alpha' });
    alpha.focus();
    fireEvent.keyDown(alpha, { key: 'c' });
    expect(document.activeElement?.textContent).toBe('Charlie');
  });

  it('keeps trailing actions in the tab order without hover', () => {
    render(rows());
    const act = screen.getByRole('button', { name: 'Rename Alpha' });
    expect(act.tabIndex).toBe(0);
    expect(act.closest('.ap-row__actions')).not.toBeNull();
  });

  it('presses a row to choose it and marks the active one', () => {
    const pick = vi.fn();
    render(rows(pick));
    fireEvent.click(screen.getByRole('button', { name: 'Alpha' }));
    expect(pick).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Charlie' }).getAttribute('aria-current')).toBe('true');
  });

  it('says it is waiting, empty or failed', () => {
    const { rerender } = render(<List label="Runs" loading />);
    expect(screen.getByRole('list', { name: 'Runs' }).getAttribute('aria-busy')).toBe('true');
    rerender(<List label="Runs" empty="No runs yet." />);
    expect(screen.getByText('No runs yet.')).toBeTruthy();
    rerender(<List label="Runs" error="Could not load runs. Try again." />);
    expect(screen.getByText('Could not load runs. Try again.')).toBeTruthy();
  });

  it('has pure key and type-ahead rules', () => {
    expect(nextRowIndex('ArrowDown', 0, 3)).toBe(1);
    expect(nextRowIndex('ArrowDown', 2, 3)).toBe(2);
    expect(nextRowIndex('ArrowUp', 0, 3)).toBe(0);
    expect(nextRowIndex('Home', 2, 3)).toBe(0);
    expect(nextRowIndex('End', 0, 3)).toBe(2);
    expect(nextRowIndex('x', 0, 3)).toBeNull();
    expect(typeaheadIndex(['Alpha', 'Bravo', 'Brook'], 0, 'br')).toBe(1);
    expect(typeaheadIndex(['Alpha', 'Bravo', 'Brook'], 1, 'br')).toBe(2);
    expect(typeaheadIndex(['Alpha'], 0, 'z')).toBe(-1);
  });
});

describe('Table', () => {
  it('sorts from the header by keyboard and says which way', () => {
    const sort = vi.fn();
    render(
      <Table label="Prices" columns={2}>
        <Thead>
          <tr>
            <Th sort="asc" onSort={sort}>
              Model
            </Th>
            <Th num sort="none" onSort={sort}>
              Cost
            </Th>
          </tr>
        </Thead>
        <Tbody>
          <Tr>
            <Td>a</Td>
            <Td num>1.00</Td>
          </Tr>
        </Tbody>
      </Table>,
    );
    expect(screen.getByRole('columnheader', { name: /Model/ }).getAttribute('aria-sort')).toBe('ascending');
    expect(screen.getByRole('columnheader', { name: /Cost/ }).getAttribute('aria-sort')).toBe('none');
    const btn = screen.getByRole('button', { name: /Cost/ });
    btn.focus();
    fireEvent.click(btn);
    expect(sort).toHaveBeenCalled();
    expect(screen.getByText('1.00').className).toContain('ap-cell--num');
  });

  it('chooses a row with Space or Enter and marks the chosen one', () => {
    const pick = vi.fn();
    render(
      <Table label="Runs" columns={1}>
        <Tbody>
          <Tr onSelect={pick} selected>
            <Td>one</Td>
          </Tr>
        </Tbody>
      </Table>,
    );
    const row = screen.getByRole('row');
    expect(row.tabIndex).toBe(0);
    expect(row.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(row, { key: ' ' });
    fireEvent.keyDown(row, { key: 'Enter' });
    expect(pick).toHaveBeenCalledTimes(2);
  });

  it('keeps the header and says what it is waiting for, what failed, or that it is empty', () => {
    const head = (
      <Thead>
        <tr>
          <Th>Name</Th>
        </tr>
      </Thead>
    );
    const { rerender } = render(
      <Table label="T" columns={1} loading>
        {head}
      </Table>,
    );
    expect(screen.getByText('Name')).toBeTruthy();
    expect(document.querySelectorAll('.ap-tr--skeleton')).toHaveLength(3);
    rerender(
      <Table label="T" columns={1} error="Could not load. Try again.">
        {head}
      </Table>,
    );
    expect(screen.getByText('Could not load. Try again.')).toBeTruthy();
    expect(screen.getByText('Name')).toBeTruthy();
    rerender(
      <Table label="T" columns={1} isEmpty empty="Nothing here yet.">
        {head}
      </Table>,
    );
    expect(screen.getByText('Nothing here yet.')).toBeTruthy();
  });

  it('scrolls inside its own container and is reachable from the keyboard', () => {
    render(<Table label="Wide" columns={1} />);
    const region = screen.getByRole('region', { name: 'Wide' });
    expect(region.tabIndex).toBe(0);
    expect(region.className).toContain('ap-table-wrap');
  });
});

describe('Bar', () => {
  it('names the bar and gives a toolbar its role', () => {
    render(
      <Bar label="Sources" form="tool">
        <BarSegment>Add</BarSegment>
        <BarSegment static>3 sources</BarSegment>
      </Bar>,
    );
    expect(screen.getByRole('toolbar', { name: 'Sources' })).toBeTruthy();
    expect(screen.getByText('3 sources').tagName).toBe('SPAN');
  });

  it('works out how many segments fit', () => {
    expect(fitCount([50, 50, 50], 200, 2, 32)).toBe(3);
    // 3 do not fit in 120: two plus the More trigger do not either (50+2+50+2+32 = 136), so one.
    expect(fitCount([50, 50, 50], 120, 2, 32)).toBe(1);
    expect(fitCount([50, 50, 50], 150, 2, 32)).toBe(2);
    expect(fitCount([50, 50], 10, 2, 32)).toBe(0);
  });

  it('moves the last segments into a More menu and runs them from it', async () => {
    const onSelect = vi.fn();
    render(
      <Bar label="Status">
        <BarOverflow
          limit={1}
          items={[
            { id: 'a', label: 'Model', node: <BarSegment>Model</BarSegment>, onSelect: vi.fn() },
            { id: 'b', label: 'Usage', node: <BarSegment>Usage</BarSegment>, onSelect },
          ]}
        />
      </Bar>,
    );
    const more = screen.getByRole('button', { name: 'More' });
    fireEvent.pointerDown(more, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    fireEvent.keyDown(more, { key: 'Enter' });
    const item = await waitFor(() => screen.getByRole('menuitem', { name: 'Usage' }));
    fireEvent.click(item);
    expect(onSelect).toHaveBeenCalled();
  });
});

describe('the sheets', () => {
  const sheets = ['bar.css', 'list.css', 'table.css'].map((f) => [
    f,
    readFileSync(join(APERTURE, f), 'utf8'),
  ]);
  it('use tokens only: no literal colour, font size or radius', () => {
    for (const [f, css] of sheets) {
      const code = (css as string).replace(/\/\*[\s\S]*?\*\//g, '');
      expect(code, f as string).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(code, f as string).not.toMatch(/font-size:\s*[0-9.]+px/);
      expect(code, f as string).not.toMatch(/border-radius:\s*[0-9.]+px/);
    }
  });
  it('key Reduced motion on the resolved setting, never the OS query', () => {
    for (const [f, css] of sheets) {
      expect(css, f as string).not.toMatch(/prefers-reduced-motion/);
      expect(css, f as string).toContain(":root[data-motion='reduced']");
    }
  });
});

describe('UO1f additions', () => {
  it('draws a trail that is never quiet, a dense row and a custom body', () => {
    render(
      <List label="Rows" ownKeys>
        <ListRow dense title="a" trail="4 ms" actions={<button type="button">More</button>} />
        <ListRow dense title="b" body={<span data-testid="body">own</span>} onSelect={() => undefined} />
      </List>,
    );
    const rows = document.querySelectorAll('.ap-row');
    expect(rows[0]?.classList.contains('ap-row--dense')).toBe(true);
    expect(rows[0]?.querySelector('.ap-row__trail')?.textContent).toBe('4 ms');
    expect(screen.getByTestId('body').textContent).toBe('own');
    // ownKeys: the list leaves the tab stop and the keys to the screen that has its own.
    const main = document.querySelector<HTMLElement>('[data-row-main]');
    expect(main?.getAttribute('tabindex')).toBeNull();
  });

  it('staggers rows that arrive after the list is drawn, once each', () => {
    const { rerender } = render(
      <List label="Rows">
        <ListRow title="a" />
      </List>,
    );
    const first = document.querySelector<HTMLElement>('.ap-row');
    expect(first?.dataset.arrive).toBeTruthy();
    rerender(
      <List label="Rows">
        <ListRow title="a" />
        <ListRow title="b" />
      </List>,
    );
    const rows = document.querySelectorAll<HTMLElement>('.ap-row');
    expect(rows[1]?.dataset.arrive).toBeTruthy();
  });

  it('puts only the folded status segments in the More menu', async () => {
    render(
      <BarOverflow
        moreLabel="More status"
        limit={1}
        items={[
          { id: 'a', node: <span>Alpha</span>, label: 'Alpha item', onSelect: () => undefined },
          { id: 'b', node: <span>Beta</span>, label: 'Beta item', onSelect: () => undefined },
        ]}
      />,
    );
    const more = screen.getByRole('button', { name: 'More status' });
    fireEvent.pointerDown(more, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    fireEvent.keyDown(more, { key: 'Enter' });
    await waitFor(() => screen.getByRole('menuitem', { name: 'Beta item' }));
    expect(screen.queryByRole('menuitem', { name: 'Alpha item' })).toBeNull();
  });
});
