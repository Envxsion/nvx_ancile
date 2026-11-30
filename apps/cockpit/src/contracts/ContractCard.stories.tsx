/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the contract card
 *  Ref      |  UR3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The card for each contract there is (the fact-check
 *           |  verdict, the approval card, the composer, the
 *           |  terminal), and the test drawn as a failure beside the
 *           |  same cell once it is drawn.
 *  How      |  Each card is drawn from its contract by contractCard();
 *           |  under it, what the gallery says of that contract's
 *           |  story (every declared state drawn, or what is not).
 *           |  The failing cell is the real answer of checkContract on
 *           |  the planted contract.
 * ------------------------------------------------------------------
 */

import { type ContractStatus, checkContract } from '../../testbed/gallery/contracts';
import { defineStories, na } from '../../testbed/gallery/define';
import { approvalCard } from './approvalCard';
import { contractCard } from './ContractCard';
import { composer } from './composer';
import { factcheckVerdict } from './factcheckVerdict';
import { GapCell } from './GapCell';
import { drawnStory, plantedContract, plantedStory } from './planted';
import { terminal } from './terminal';

const card = (c: Parameters<typeof contractCard>[0]) => () => (
  <div style={{ padding: 8, maxWidth: '100%', height: '100%', overflow: 'auto' }}>{contractCard(c)}</div>
);

const firstGap = (s: ContractStatus): string => (s.status === 'failed' ? (s.missing[0] ?? 'rest') : 'rest');

export default defineStories({
  id: 'contracts.card',
  title: 'Contract card',
  minTile: [320, 480],
  maturity: 'draft',
  meta: { layer: 2, intent: 'inspect', attention: 'none' },
  states: {
    loading: na('A card is drawn from data already in the file; nothing loads.'),
    empty: na('Every field is required, and "None" is written; there is no empty card.'),
    error: na('A contract that is not complete does not load: defineContract throws, naming the field.'),
    partial: na('A card is whole or does not exist.'),
    cancelled: na('Nothing here can be stopped.'),
    offline: na('A card never asks Core.'),
    private: na('A card holds no content.'),
    noKey: na('No provider is involved.'),
    overBudget: na('No spend is involved.'),
    modelUnavailable: na('No model is involved.'),

    factcheckVerdict: card(factcheckVerdict),
    approvalCard: card(approvalCard),
    composer: card(composer),
    terminal: card(terminal),
    theTest: () => {
      const missing = checkContract(plantedContract, plantedStory);
      const fixed = checkContract(plantedContract, drawnStory);
      return (
        <div style={{ padding: 8, display: 'grid', gap: 8, gridTemplateColumns: 'minmax(0, 1fr)' }}>
          <GapCell state={firstGap(missing)} drawn={false} />
          <GapCell state={firstGap(missing)} drawn={fixed.status === 'ok'} />
        </div>
      );
    },
  },
});
