/**
 * ------------------------------------------------------------------
 *  Title    |  Notes under a held row
 *  Ref      |  ST1 §4 (spec ST1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A choice with a sentence for each option says only the
 *           |  chosen one's, under the row, so the row stays quiet
 *           |  and the words are still there when they matter: what
 *           |  "Balanced" lets agents do, what "Learn when sure"
 *           |  means.
 *  How      |  Keyed by registry row id. Each reads the row's value
 *           |  through the same query the control uses, so the note
 *           |  and the choice cannot disagree.
 * ------------------------------------------------------------------
 */

import { Input } from '@nvx/aperture';
import type { CreditRouting } from '@nvx/contracts';
import type { PermissionPreset } from '@nvx/contracts/permissions';
import { useQuery } from '@tanstack/react-query';
import { type ComponentType, useId, useState } from 'react';
import { PRESET_WORDS } from '../../approvals/preset';
import { useCreditStatus } from '../../credentials/PlanCredit';
import { api } from '../../lib/api';
import { queryClient } from '../../lib/query';
import { useSectionSeen } from './context';
import { heldKey, useHeld } from './held';
import { RowNote } from './rows';

const CAPTURE_WORDS: Record<string, string> = {
  auto_confident: 'Keeps what it is confident about, with Undo, and asks about the rest.',
  propose_all: 'Every suggestion waits in the inbox for you.',
  off: 'Memory is only what you write yourself.',
};

function PresetNote() {
  const v = useHeld({ id: 'privacy.preset', held: true, default: 'balanced' }).value as PermissionPreset;
  const words = PRESET_WORDS[v];
  return words ? <RowNote>{words.line}</RowNote> : null;
}

function CaptureNote() {
  const v = useHeld({ id: 'knowledge.memoryLearns', held: true, default: 'auto_confident' }).value;
  const words = CAPTURE_WORDS[String(v)];
  return words ? <RowNote>{words}</RowNote> : null;
}

/**
 * Spend expiring credit first applies only while the plan's monthly credit is set up. Until then the row
 * says what it needs; once it is on, the days before renewal are asked here (they are part of the same goal).
 */
function CreditNote() {
  // A row in a folded section asks Core nothing until its section has been opened.
  const seen = useSectionSeen();
  const credit = useCreditStatus({ enabled: seen });
  const on = useHeld({ id: 'models.creditFirst', held: true, default: false }).value === true;
  const goal = useQuery(
    {
      queryKey: ['routing', 'credit-first'],
      queryFn: () => api.get<CreditRouting>('/routing/credit-first'),
      enabled: seen && credit.data?.enabled === true && on,
    },
    queryClient,
  );
  const daysId = useId();
  const [days, setDays] = useState<string | null>(null);
  if (!credit.data?.enabled)
    return (
      <RowNote>
        Uses the monthly credit that comes with your plan. Set it up in Accounts and keys first.
      </RowNote>
    );
  if (!on || !goal.data) return null;
  const shown = days ?? String(goal.data.last_days);
  const n = Number(shown);
  const valid = Number.isInteger(n) && n >= 1 && n <= 31;
  return (
    <div className="route-goal__days">
      <label htmlFor={daysId}>Start this many days before the credit renews</label>{' '}
      <Input
        id={daysId}
        size="sm"
        inputMode="numeric"
        value={shown}
        aria-invalid={!valid || undefined}
        onChange={(e) => setDays(e.target.value)}
        onBlur={() => {
          if (valid && goal.data && n !== goal.data.last_days)
            void api.put('/routing/credit-first', { ...goal.data, last_days: n }).then(() => {
              void queryClient.invalidateQueries({ queryKey: ['routing', 'credit-first'] });
              void queryClient.invalidateQueries({ queryKey: heldKey('models.creditFirst') });
            });
          setDays(null);
        }}
      />
    </div>
  );
}

export const ROW_NOTES: Readonly<Record<string, ComponentType>> = {
  'models.creditFirst': CreditNote,
  'privacy.preset': PresetNote,
  'knowledge.memoryLearns': CaptureNote,
};
