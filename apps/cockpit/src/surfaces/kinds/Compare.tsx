/**
 * ------------------------------------------------------------------
 *  Title    |  Surface kind: compare
 *  Ref      |  roadmap DI1, GU1 · spec DI3 §11 Part A (CMP1c)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Two to five things across shared attributes, where the
 *           |  differences are the point.
 *  How      |  A real table with a column header for each thing and a
 *           |  row header for each attribute. Where the numbers say
 *           |  which thing is ahead (compareLead.ts), the best cell of
 *           |  each such row is marked and the leading column wears a
 *           |  gold rule; a row where everything is the same is drawn
 *           |  quieter, so the eye finds what differs. A mark is a
 *           |  shape and a hidden word, never only a colour.
 *  Note     |  The wire shape is as it was: nothing is added to the
 *           |  spec, and nothing is claimed when it cannot be said.
 * ------------------------------------------------------------------
 */

import { Table, Tbody, Td, Th, Thead, Tr } from '@nvx/aperture';
import { useSurfaceValue } from '../processor';
import { leadOf } from './compareLead';
import type { KindProps } from './types';

interface Item {
  id: string;
  label: string;
  cells: string[];
}
interface Attr {
  id: string;
  label: string;
}

export function Compare({ p }: KindProps) {
  const root = p.root ?? { id: 'root', component: 'Compare' };
  const items = useSurfaceValue<Item[]>(p, '/items') ?? [];
  const attrs = useSurfaceValue<Attr[]>(p, '/attributes') ?? [];
  const title = p.resolve<string | undefined>(root.title);
  const note = p.resolve<string | undefined>(root.note);
  const { lead, best, wins, scored } = leadOf(items, attrs);
  return (
    <div className="sf-compare">
      <Table label={title ?? 'Comparison'} className="sf-table" columns={items.length + 1}>
        {title ? <caption className="sf__ask">{title}</caption> : null}
        <Thead>
          <Tr>
            <Td />
            {items.map((it, i) => (
              <Th
                key={it.id}
                scope="col"
                data-lead={i === lead || undefined}
                title={i === lead ? `Best in ${wins} of ${scored} rows that can be measured` : undefined}
              >
                {it.label}
                {i === lead ? (
                  <span className="sf-cmp__sr">
                    , ahead in {wins} of {scored} measurable rows
                  </span>
                ) : null}
              </Th>
            ))}
          </Tr>
        </Thead>
        <Tbody>
          {attrs.map((a, j) => {
            const row = items.map((it) => it.cells[j] ?? '');
            const same = row.length > 1 && row.every((c) => c.trim() === row[0]?.trim());
            return (
              <Tr key={a.id} data-row data-same={same || undefined}>
                <Th row>{a.label}</Th>
                {items.map((it, i) => (
                  <Td
                    key={it.id}
                    wrap
                    data-lead={i === lead || undefined}
                    data-best={best[j]?.includes(i) || undefined}
                  >
                    {it.cells[j]}
                    {best[j]?.includes(i) ? <span className="sf-cmp__sr"> (best in this row)</span> : null}
                  </Td>
                ))}
              </Tr>
            );
          })}
        </Tbody>
      </Table>
      {note ? <p className="sf__note">{note}</p> : null}
    </div>
  );
}
