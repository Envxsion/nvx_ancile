/**
 * ------------------------------------------------------------------
 *  Title    |  The attention ledger
 *  Ref      |  UR2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A table of claim, class and what happened to it: how
 *           |  the arbiter's last 200 claims are shown to someone who
 *           |  wants to know why a view is quiet. Drawn in the gallery
 *           |  and, later, in a developer panel.
 *  How      |  Takes the ledger's entries and shows the latest one for
 *           |  each claim. Quiet: a hairline table, no colour.
 * ------------------------------------------------------------------
 */

import { Table, Tbody, Td, Th, Thead, Tr } from '@nvx/aperture';
import type { LedgerEntry } from './attention';
import '../styles/attentionLedger.css';

const CLASS_WORDS: Record<LedgerEntry['class'], string> = {
  safety: 'Safety',
  waiting: 'Waiting on you',
  live: 'Live work',
  value: 'Value',
  pride: 'Pride',
  other: 'Other',
};

/** The latest entry for each claim, in the order the claims first appeared. */
export function latestPerClaim(entries: readonly LedgerEntry[]): LedgerEntry[] {
  const latest = new Map<string, LedgerEntry>();
  for (const e of entries) latest.set(e.id, e);
  return [...latest.values()];
}

export function AttentionLedger({ entries }: { entries: readonly LedgerEntry[] }) {
  const rows = latestPerClaim(entries);
  return (
    <Table label="Attention ledger" className="attention-ledger">
      <caption className="attention-ledger__caption" data-text="meta">
        Attention budget for this view
      </caption>
      <Thead>
        <Tr>
          <Th data-text="meta">Claim</Th>
          <Th data-text="meta">Class</Th>
          <Th data-text="meta">What happened</Th>
        </Tr>
      </Thead>
      <Tbody>
        {rows.map((e) => (
          <Tr key={e.id} data-state={e.state}>
            <Th row wrap>
              {e.text}
            </Th>
            <Td wrap>
              {CLASS_WORDS[e.class]}
              {e.loweredFrom ? (
                <span className="mute"> (lowered from {CLASS_WORDS[e.loweredFrom]})</span>
              ) : null}
            </Td>
            <Td wrap>{e.what}</Td>
          </Tr>
        ))}
      </Tbody>
    </Table>
  );
}
