/**
 * ------------------------------------------------------------------
 *  Title    |  The contract card
 *  Ref      |  UR3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What a feature declares, on one card: a chamfered slab,
 *           |  a hairline, one tint step, two columns of label and
 *           |  value. A field with nothing to say reads "None", never
 *           |  blank. Spec pages and the gallery draw it; so can a
 *           |  review.
 *  How      |  contractCard(contract) returns the card. The 13 fields
 *           |  come in the order of CONTRACT_FIELDS, and the tier is
 *           |  worked out (tierOf), never read from the contract. Names
 *           |  that are not in a registry yet are set in italics. Two
 *           |  columns fold to one when the card is narrow (container
 *           |  query, so a tile and a page agree).
 *  Note     |  Loaded by stories and spec pages only, never by the
 *           |  entry.
 * ------------------------------------------------------------------
 */

import { Slab } from '@nvx/aperture';
import {
  CONTRACT_FIELDS,
  type DesignContract,
  NONE,
  type SharedState,
  tierOf,
} from '@nvx/contracts/design-contract';
import type { ReactNode } from 'react';
import '../styles/contractCard.css';

const CLASS_WORDS = {
  safety: 'Safety',
  waiting: 'Waiting on you',
  live: 'Live work',
  value: 'Value',
  pride: 'Pride',
  other: 'Other',
} as const;

const INTENT_WORDS: Record<string, string> = {
  lift: 'Lift and settle',
  handoff: 'Hand off',
};

const DOOR_WORDS: Record<string, string> = {
  menu: 'menu',
  'quick-row': 'quick row',
  now: 'Now',
  keystone: 'Keystone',
  chip: 'a chip',
  key: 'a key',
  page: 'page',
  'quick-settings': 'Quick settings',
  'tile-back': "the tile's back",
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const words = (id: string) => id.replace(/-/g, ' ');
const size = ([w, h]: readonly [number, number]) => `${w} × ${h}`;

/** A list of names, with those a registry does not hold yet in italics. */
function Names({
  names,
  proposed,
}: {
  names: readonly string[] | typeof NONE;
  proposed?: readonly string[];
}) {
  if (names === NONE) return <>{NONE}</>;
  return (
    <>
      {names.map((n, i) => (
        <span key={n}>
          {proposed?.includes(n) ? <i>{n}</i> : n}
          {i < names.length - 1 ? ', ' : ''}
        </span>
      ))}
    </>
  );
}

function none(v: ReactNode): ReactNode {
  return v === undefined || v === null || v === '' ? NONE : v;
}

/** The value of each field, by its key. Every one returns something: "None" when the contract says so. */
function fieldValue(c: DesignContract, key: (typeof CONTRACT_FIELDS)[number]['key']): ReactNode {
  switch (key) {
    case 'intent':
      return `${cap(c.intent.intent)}, layer ${c.intent.layer}. ${c.intent.note}`;
    case 'sizes':
      return `Fine pointer: at least ${size(c.sizes.fine.min)}, ideal ${c.sizes.fine.ideal}. Touch: at least ${size(
        c.sizes.touch.min,
      )}, ideal ${c.sizes.touch.ideal}.`;
    case 'givesWay':
      return `Hides first to last: ${c.givesWay.order.join(', then ')}. Never hides: ${
        c.givesWay.never === NONE ? NONE : c.givesWay.never.join(', ')
      }.`;
    case 'states': {
      const shared = c.states.shared.map((s: SharedState) => words(s));
      const own = c.states.own === NONE ? [] : c.states.own.map(words);
      return [...shared, ...own].join(', ');
    }
    case 'signals':
      return (
        <>
          Emits{' '}
          <Names names={c.signals.emits} proposed={c.signals.proposed === NONE ? [] : c.signals.proposed} />.
          Uses{' '}
          <Names names={c.signals.uses} proposed={c.signals.proposed === NONE ? [] : c.signals.proposed} />.
        </>
      );
    case 'attention':
      return `${c.attention.class === NONE ? NONE : CLASS_WORDS[c.attention.class]}. ${c.attention.claims}`;
    case 'motion':
      return c.motion === NONE ? NONE : c.motion.map((m) => INTENT_WORDS[m] ?? cap(m)).join(', ');
    case 'actions':
      return c.actions === NONE
        ? NONE
        : c.actions.map((a, i) => (
            <span key={a.id}>
              {a.proposed ? <i>{a.id}</i> : a.id} ({a.where.map((d) => DOOR_WORDS[d] ?? d).join(', ')})
              {i < (c.actions === NONE ? 0 : c.actions.length) - 1 ? '; ' : ''}
            </span>
          ));
    case 'settings':
      return c.settings === NONE
        ? NONE
        : c.settings.map((s, i) => (
            <span key={s.row}>
              {s.proposed ? <i>{s.row}</i> : s.row} ({s.views.map((v) => DOOR_WORDS[v] ?? v).join(', ')})
              {i < (c.settings === NONE ? 0 : c.settings.length) - 1 ? '; ' : ''}
            </span>
          ));
    case 'privacy': {
      const tier = tierOf(c);
      return `${c.privacy.private} ${tier === 'pro' ? 'Pro.' : 'Free.'} ${
        c.privacy.proAdds === NONE ? 'Pro adds nothing here.' : `Pro adds: ${c.privacy.proAdds}`
      }`;
    }
    case 'devices':
      return `Tablet: ${c.devices.tablet} Touch: ${c.devices.touch} Pen: ${c.devices.pen}`;
    case 'material':
      return `At rest: ${c.material.rest} In motion: ${c.material.motion} Performance: ${c.material.performance}`;
    case 'gallery':
      return `${c.gallery.story}: ${c.gallery.widths.join(', ')} px wide, ${c.gallery.worlds
        .map(cap)
        .join(' and ')}, ${c.gallery.inputs.join(', ')} input.`;
  }
}

export function ContractCard({ contract }: { contract: DesignContract }) {
  return (
    <Slab cut="m" layer={2} className="contract-card" data-contract={contract.id}>
      <header className="contract-card__head">
        <h3 className="contract-card__title">Contract: {contract.name}</h3>
        <p className="contract-card__help">{contract.help}</p>
      </header>
      <dl className="contract-card__fields">
        {CONTRACT_FIELDS.map((f, i) => (
          <div key={f.key} className="contract-card__field" data-field={f.key}>
            <dt data-text="meta">
              <span data-num data-text="meta">
                {i + 1}
              </span>{' '}
              {f.label}
            </dt>
            <dd>{none(fieldValue(contract, f.key))}</dd>
          </div>
        ))}
      </dl>
    </Slab>
  );
}

/** The card for a contract, as the design contract draws it. */
export const contractCard = (contract: DesignContract): ReactNode => <ContractCard contract={contract} />;
