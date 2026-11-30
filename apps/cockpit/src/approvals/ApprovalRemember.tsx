/**
 * ------------------------------------------------------------------
 *  Title    |  Remember this (the approval card's saved-answer choices)
 *  Ref      |  DESIGN.md §5 (scopes) · QU1 (folded on the card)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  How wide a remembered answer is (the narrowest pattern
 *           |  is pre-selected and editable), how long it lasts, and
 *           |  what it would have allowed before it is saved.
 *  How      |  Drawn inside the card's "Remember this" fold. The
 *           |  choices live in the card (it answers with them), so
 *           |  they arrive as props. A pattern of my own has an (i)
 *           |  with worked examples and a live check against Core's
 *           |  own matcher.
 *  Note     |  Not drawn for a critical request (never remembered) or
 *           |  while its arguments are being changed (this call only).
 * ------------------------------------------------------------------
 */

import { IconButton, Input, Select } from '@nvx/aperture';
import type { GrantScope } from '@nvx/contracts';
import * as RadioGroup from '@radix-ui/react-radio-group';
import { type ReactNode, useId, useState } from 'react';
import type { PendingApproval } from '../lib/types';
import { Icon } from '../ui/Icon';
import { GrantReplay } from './GrantReplay';
import { describePattern, PATTERN_EXAMPLES, patternCovers } from './patterns';

export const SCOPES = [
  { id: 'once', label: 'Just this once', hint: 'Ask again next time' },
  { id: 'thread', label: 'In this thread', hint: 'Until the thread ends' },
  { id: 'notebook', label: 'In this notebook', hint: 'For every thread in this notebook' },
  { id: 'always', label: 'Always', hint: 'Everywhere, until you revoke it' },
] as const;
export type ScopeId = (typeof SCOPES)[number]['id'];

const EXPIRY = [
  { id: '0', label: 'No expiry' },
  { id: '3600', label: '1 hour' },
  { id: '86400', label: '1 day' },
  { id: '604800', label: '1 week' },
];

/** Worked examples for a pattern of your own; each one fills the field. */
function PatternHelp({ id, onPick }: { id: string; onPick: (pattern: string) => void }) {
  return (
    <section id={id} className="pattern-help" aria-label="How patterns work">
      <p className="pattern-help__lede">
        A pattern says which later requests this answer covers. Choose an example to fill the field, then
        adjust it. Core only saves a pattern that covers the request in front of you.
      </p>
      <ul className="pattern-help__list">
        {PATTERN_EXAMPLES.map((x) => (
          <li key={x.pattern}>
            <button type="button" className="pattern-help__ex" onClick={() => onPick(x.pattern)}>
              <span>{x.label}</span>
              <code data-num>{x.pattern}</code>
            </button>
            {x.note ? <span className="pattern-help__note">{x.note}</span> : null}
          </li>
        ))}
      </ul>
      <p className="pattern-help__more">
        <strong>Declining instead.</strong> Choose a pattern and a Remember scope, then press Decline and
        remember: matching requests are refused without asking, and a decline beats an approval of the same
        reach.
      </p>
      <p className="pattern-help__more">
        <strong>How long it lasts.</strong> Just this once remembers nothing. In this thread covers this
        thread only; in this notebook, every thread in it; Always, everywhere until you revoke it in Settings
        → Privacy and permissions. Expires ends it sooner. Critical actions are never remembered.
      </p>
    </section>
  );
}

export function ApprovalRemember({
  approval,
  others,
  scopes,
  notebookId,
  notebookTitle,
  pattern,
  setPattern,
  custom,
  setCustom,
  scope,
  setScope,
  ttl,
  setTtl,
  remembering,
  lead,
}: {
  approval: PendingApproval;
  others: PendingApproval[];
  scopes: readonly (typeof SCOPES)[number][];
  notebookId: string | null;
  notebookTitle: string | undefined;
  pattern: string;
  setPattern: (p: string) => void;
  custom: boolean;
  setCustom: (c: boolean) => void;
  scope: ScopeId;
  setScope: (s: ScopeId) => void;
  ttl: string;
  setTtl: (t: string) => void;
  remembering: boolean;
  /** What comes first in the fold (the "approve similar" choice, when Core offers one). */
  lead?: ReactNode;
}) {
  const [help, setHelp] = useState(false);
  const helpId = useId();
  const checkId = `${helpId}-check`;
  const covers = patternCovers(pattern, approval);
  return (
    <>
      {lead}
      <fieldset className="field">
        <legend>Which requests this covers</legend>
        <RadioGroup.Root
          className="choices"
          value={custom ? '__custom' : pattern}
          onValueChange={(v) => {
            if (v === '__custom') setCustom(true);
            else {
              setCustom(false);
              setPattern(v);
            }
          }}
        >
          {approval.suggestions.map((p, i) => (
            // biome-ignore lint/a11y/noLabelWithoutControl: the Radix radio inside is the control
            <label key={p} className="choice">
              <RadioGroup.Item value={p} className="ap-radio__dot">
                <RadioGroup.Indicator />
              </RadioGroup.Item>
              <span className="choice__text">
                <span>{describePattern(p, i, approval.resource)}</span>
                <span data-num className="mute choice__mono">
                  {p}
                </span>
              </span>
            </label>
          ))}
          <div className="choice-row">
            {/* biome-ignore lint/a11y/noLabelWithoutControl: the Radix radio inside is the control */}
            <label className="choice">
              <RadioGroup.Item value="__custom" className="ap-radio__dot">
                <RadioGroup.Indicator />
              </RadioGroup.Item>
              <span className="choice__text">
                <span>A pattern of my own</span>
              </span>
            </label>
            <IconButton
              type="button"
              size="sm"
              className="choice-row__info"
              label="How patterns work"
              aria-expanded={help}
              aria-controls={helpId}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setHelp((x) => !x);
              }}
            >
              <Icon name="info" size={14} />
            </IconButton>
          </div>
          {custom ? (
            <div className="pattern-field">
              <Input
                mono
                value={pattern}
                onChange={(e) => setPattern(e.target.value)}
                aria-label="Custom pattern"
                aria-describedby={checkId}
                spellCheck={false}
              />
              <p
                id={checkId}
                className="pattern-field__check"
                data-ok={covers || undefined}
                aria-live="polite"
              >
                <Icon name={covers ? 'check' : 'warn'} size={12} />
                <span>
                  This pattern matches the current request: {covers ? 'yes' : 'no'}
                  {covers && others.length
                    ? `. It also matches ${others.filter((o) => patternCovers(pattern, o)).length} of the ${others.length} others waiting.`
                    : ''}
                </span>
              </p>
            </div>
          ) : null}
        </RadioGroup.Root>
        {help ? (
          <PatternHelp
            id={helpId}
            onPick={(p) => {
              setCustom(true);
              setPattern(p);
            }}
          />
        ) : null}
      </fieldset>

      <div className="approval__row">
        <fieldset className="field" data-remember>
          <legend>How long</legend>
          <RadioGroup.Root
            className="ap-seg"
            value={scope}
            onValueChange={(v) => setScope(v as ScopeId)}
            aria-label="Remember this decision"
          >
            {scopes.map((s) => (
              <RadioGroup.Item
                key={s.id}
                value={s.id}
                className="ap-seg__opt"
                title={s.id === 'notebook' && notebookTitle ? `For every thread in ${notebookTitle}` : s.hint}
              >
                {s.label}
              </RadioGroup.Item>
            ))}
          </RadioGroup.Root>
        </fieldset>
        <label className="field field--inline">
          <span>Expires</span>
          <Select value={ttl} onChange={(e) => setTtl(e.target.value)} disabled={scope === 'once'}>
            {EXPIRY.map((x) => (
              <option key={x.id} value={x.id}>
                {x.label}
              </option>
            ))}
          </Select>
        </label>
      </div>
      {remembering ? (
        <GrantReplay
          action={approval.action}
          pattern={pattern}
          scope={scope as GrantScope}
          threadId={approval.threadId}
          notebookId={notebookId}
        />
      ) : null}
    </>
  );
}
