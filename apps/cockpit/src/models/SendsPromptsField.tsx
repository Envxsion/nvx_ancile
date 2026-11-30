/**
 * ------------------------------------------------------------------
 *  Title    |  Where does this send prompts?
 *  Ref      |  docs/privacy.md (Custom endpoints) · SR4 · engines/local.ts in Core
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One question for a server you add: does it send prompts
 *           |  to a cloud service, or only to this computer or your own
 *           |  network? Private notebooks use only the second kind.
 *  How      |  Two radios under the address field; the answer is the
 *           |  model's `sends_prompts`. The default is the cloud: an
 *           |  address alone proves nothing, because a gateway on your
 *           |  network can pass prompts on to a cloud service. Core makes
 *           |  the decision; this only asks. One line of help sits behind
 *           |  a help mark, not on the page (QU1).
 * ------------------------------------------------------------------
 */

import { IconButton } from '@nvx/aperture';
import type { SendsPrompts } from '@nvx/contracts';
import { useId } from 'react';
import { Icon } from '../ui/Icon';
import { Tip } from '../ui/primitives';

export const SENDS_PROMPTS_HELP =
  "Private notebooks only use a server you say stays on this computer or your network. An address alone doesn't prove it: a gateway can pass prompts on to a cloud service.";

const CHOICES: { value: SendsPrompts; label: string }[] = [
  { value: 'cloud', label: 'A cloud service' },
  { value: 'this_network', label: 'Only this computer or my network' },
];

export function SendsPromptsField({
  value,
  onChange,
}: {
  value: SendsPrompts;
  onChange: (next: SendsPrompts) => void;
}) {
  const name = useId();
  return (
    <fieldset className="field sends-prompts">
      <legend className="sends-prompts__legend">
        Where does this send prompts?
        <Tip label={SENDS_PROMPTS_HELP} side="right">
          <IconButton type="button" size="sm" label="Why this matters" tip={false}>
            <Icon name="question" size={12} />
          </IconButton>
        </Tip>
      </legend>
      <div className="sends-prompts__opts">
        {CHOICES.map((c) => (
          <label key={c.value} className="sends-prompts__opt">
            <input
              type="radio"
              name={name}
              value={c.value}
              checked={value === c.value}
              onChange={() => onChange(c.value)}
            />
            <span>{c.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
