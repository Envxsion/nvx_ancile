/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the tables family
 *  Ref      |  UO1d · contracts/barsListsTables.ts (aperture.tables)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A table in every state the contract declares: rest,
 *           |  hover, press, focus, selected, disabled, loading, empty,
 *           |  error, hard text, a sorted column and a table wider than
 *           |  its box, which scrolls inside itself.
 *  How      |  Live tables; hover, press and focus come from the real input.
 * ------------------------------------------------------------------
 */

import { Table, Tbody, Td, Th, Thead, Tr } from '@nvx/aperture';
import { useState } from 'react';
import { defineStories } from '../../testbed/gallery/define';
import type { Step, StoryCtx } from '../../testbed/gallery/types';
import { tables as contract } from '../contracts/barsListsTables';
import { Board, dataStatesNa, Group } from './familyBoard';

type Mode = 'rest' | 'selected' | 'disabled' | 'hard' | 'loading' | 'empty' | 'error' | 'sorted' | 'overflow';

function TablesBoard({ c, mode }: { c: StoryCtx; mode: Mode }) {
  const [dir, setDir] = useState<'asc' | 'desc'>('asc');
  const sorted = mode === 'sorted';
  const none = () => undefined;
  const rows = [
    { name: mode === 'hard' ? c.str.title : 'Haiku', input: 1.0, output: 5.0 },
    { name: 'Sonnet', input: 3.0, output: 15.0 },
    { name: 'Opus', input: 15.0, output: 75.0 },
  ];
  rows.sort((a, b) => (dir === 'asc' ? a.input - b.input : b.input - a.input));
  const head = (
    <Thead>
      <tr>
        <Th sort={sorted ? 'none' : undefined} onSort={none}>
          Model
        </Th>
        <Th num sort={sorted ? dir : undefined} onSort={() => setDir(dir === 'asc' ? 'desc' : 'asc')}>
          Input per million
        </Th>
        <Th num>Output per million</Th>
        {mode === 'overflow' ? <Th>Notes that make this table wider than the box it sits in</Th> : null}
      </tr>
    </Thead>
  );
  return (
    <Board label="Tables">
      <Group title="Prices" column>
        <div style={{ minWidth: 0, width: '100%' }} data-demo="table">
          <Table
            label="Prices"
            columns={3}
            loading={mode === 'loading'}
            error={
              mode === 'error' ? 'Could not load prices. Check your connection, then try again.' : undefined
            }
            isEmpty={mode === 'empty'}
            empty="No prices yet. Add a key to see what each model costs."
          >
            {head}
            {mode === 'empty' ? null : (
              <Tbody>
                {rows.map((r, i) => (
                  <Tr
                    key={r.name}
                    onSelect={none}
                    selected={mode === 'selected' && i === 1}
                    disabled={mode === 'disabled' && i === 2}
                  >
                    <Td wrap>{r.name}</Td>
                    <Td num>{r.input.toFixed(2)}</Td>
                    <Td num>{r.output.toFixed(2)}</Td>
                    {mode === 'overflow' ? (
                      <Td>{'A long note about this row that keeps going. '.repeat(3)}</Td>
                    ) : null}
                  </Tr>
                ))}
              </Tbody>
            )}
          </Table>
        </div>
      </Group>
    </Board>
  );
}

const state = (mode: Mode, play?: Step[]) => ({
  render: (c: StoryCtx) => <TablesBoard c={c} mode={mode} />,
  ...(play ? { play } : {}),
});
const row = '[data-demo="table"] tbody tr:nth-child(1)';

export default defineStories({
  id: 'aperture.tables',
  title: 'Tables',
  minTile: [240, 240],
  maturity: 'draft',
  contract,
  meta: { layer: 2, intent: 'read', attention: 'none', loaded: 'rest' },
  states: {
    ...dataStatesNa,
    rest: state('rest'),
    hover: state('rest', [{ do: 'hover', target: row }]),
    press: state('rest', [{ do: 'hold', target: row }]),
    focus: state('rest', [{ do: 'focus', target: row }]),
    selected: state('selected'),
    disabled: state('disabled'),
    loading: state('loading'),
    empty: state('empty'),
    error: state('error'),
    hardText: state('hard'),
    sorted: state('sorted'),
    overflow: state('overflow'),
  },
});
