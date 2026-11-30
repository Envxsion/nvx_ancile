/**
 * ------------------------------------------------------------------
 *  Title    |  Setup's last choice: Essentials or Everything
 *  Ref      |  SK1 (ST2) · spec RF1b §2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Ask once, at the end of setup, how much of Settings
 *           |  to show. Essentials shows each group's few essential
 *           |  settings; Everything shows all three levels.
 *  How      |  A controlled radio group. The value is saved when
 *           |  setup finishes, into the one preference Settings also
 *           |  edits (layout.settingsLevel, row computer.settingsLevel),
 *           |  so the two always agree. Search and Keystone find every
 *           |  setting either way.
 *  Note     |  Plain words: what each choice shows.
 * ------------------------------------------------------------------
 */

import * as RadioGroup from '@radix-ui/react-radio-group';

export type SettingsLevel = 'essentials' | 'everything';

const CHOICES: { id: SettingsLevel; name: string; body: string }[] = [
  {
    id: 'essentials',
    name: 'Essentials',
    body: 'Each page of Settings shows the few settings most people use. Search and Ctrl+K still find all of them.',
  },
  {
    id: 'everything',
    name: 'Everything',
    body: 'Every setting is on its page: the essentials, the rest, and the advanced ones.',
  },
];

export function SettingsLevelChoice({
  value,
  onChange,
}: {
  value: SettingsLevel;
  onChange: (v: SettingsLevel) => void;
}) {
  return (
    <>
      <h2 className="setup__title setup__title--sub" data-display>
        How much of Settings should it show?
      </h2>
      <RadioGroup.Root
        className="options"
        value={value}
        onValueChange={(v) => onChange(v as SettingsLevel)}
        aria-label="How much of Settings to show"
      >
        {CHOICES.map((c) => (
          <RadioGroup.Item key={c.id} value={c.id} className="option" aria-label={c.name}>
            <span className="option__name">
              {c.name}
              {c.id === 'essentials' ? <span className="option__rec">Recommended</span> : null}
            </span>
            <span className="option__body">{c.body}</span>
          </RadioGroup.Item>
        ))}
      </RadioGroup.Root>
      <p className="mute">You can change this any time in Settings, This computer.</p>
    </>
  );
}
