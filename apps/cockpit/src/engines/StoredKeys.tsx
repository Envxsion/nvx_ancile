/**
 * ------------------------------------------------------------------
 *  Title    |  "Use my stored keys for this tool" (several providers)
 *  Ref      |  docs/engines.md part 7 · GH1f · GH1d (the one-key choice)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  goose and OpenCode talk to many providers, so on their
 *           |  cards the person may tick more than one of the keys
 *           |  saved in Settings, Models, Accounts and keys. Each ticked key reaches
 *           |  that engine's process only, under its provider's usual
 *           |  variable name.
 *  How      |  A group of ticks in Details (nothing ticked: off, the
 *           |  default), and one quiet line on the card while any key
 *           |  is ticked. Where the program needs to be told which
 *           |  provider to use (goose), one line says which, and from
 *           |  which key. Pure views of `card.stored_keys`; the card
 *           |  sends key ids only.
 *  Note     |  Names only: the card has no value, last four or length
 *           |  to show, and nowhere to put one. A key no longer saved
 *           |  stays in the list, ticked, so it can be unticked.
 * ------------------------------------------------------------------
 */

import { Checkbox } from '@nvx/aperture';
import type { CredentialId, EngineCard } from '@nvx/contracts';
import { Icon } from '../ui/Icon';

/** "OpenRouter", "OpenRouter and Anthropic", "OpenRouter, Anthropic and Google". */
const listWords = (names: string[]) =>
  names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/** What the card says about the keys it can be given: the quiet line, the note under the ticks, and the provider. */
export function storedKeysWords(card: EngineCard): {
  line: string | null;
  note: string;
  provider: string | null;
  missing: boolean;
} | null {
  const k = card.stored_keys;
  if (!k) return null;
  const handed = k.chosen.filter((c) => !c.missing);
  const gone = k.chosen.filter((c) => c.missing);
  const parts = [
    handed.length
      ? `Using your stored ${listWords(handed.map((c) => c.name))} ${handed.length === 1 ? 'key' : 'keys'}.`
      : null,
    gone.length
      ? `Your stored ${listWords(gone.map((c) => c.name))} ${gone.length === 1 ? 'key is' : 'keys are'} no longer saved, so ${card.name} gets no key for ${gone.length === 1 ? 'it' : 'them'}.`
      : null,
  ].filter((p): p is string => p !== null);
  const note = k.choices.length
    ? `Hands ${card.name} each key you tick, under its provider’s usual variable name, and nothing else. Off unless you tick one.`
    : `No key that ${card.name} can use is saved yet. Add one in Settings, Models, Accounts and keys, then tick it here.`;
  const from = k.provider ? k.chosen.find((c) => c.id === k.provider?.from) : null;
  return {
    line: parts.length ? parts.join(' ') : null,
    note,
    provider: k.provider
      ? `${card.name} starts with ${from?.name ?? k.provider.from} as its provider (${k.provider.env}), from the first key you ticked.`
      : null,
    missing: gone.length > 0,
  };
}

/** The ticks: one row per saved key the engine can use, then any ticked key that is no longer saved. */
export function StoredKeysPicker({
  card,
  onChoose,
}: {
  card: EngineCard;
  onChoose?: ((keys: CredentialId[]) => void) | undefined;
}) {
  const k = card.stored_keys;
  const words = storedKeysWords(card);
  if (!k || !words) return null;
  const ids = k.chosen.map((c) => c.id);
  // What is sent keeps the order ticked, and drops a key that is no longer saved (Core would refuse the whole list).
  const kept = k.chosen.filter((c) => !c.missing).map((c) => c.id);
  const change = (id: CredentialId, on: boolean) =>
    onChoose?.(on ? [...kept.filter((x) => x !== id), id] : kept.filter((x) => x !== id));
  const rows = [
    ...k.choices.map((c) => ({ ...c, saved: true })),
    ...k.chosen.filter((c) => c.missing).map((c) => ({ id: c.id, name: c.name, env: c.env, saved: false })),
  ];
  return (
    <div className="eng-card__key" role="group" aria-label={`Use my stored keys for ${card.name}`}>
      {rows.length ? (
        <ul className="eng-card__keys">
          {rows.map((r) => (
            <li key={r.id}>
              <Checkbox checked={ids.includes(r.id)} disabled={!onChoose} onChange={(on) => change(r.id, on)}>
                <span>{r.saved ? r.name : `${r.name} (no longer saved)`}</span>
                <span className="eng-card__env" data-text="meta">
                  {r.env}
                </span>
              </Checkbox>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="mute">{words.note}</p>
      {words.provider ? <p className="mute">{words.provider}</p> : null}
    </div>
  );
}

/** The one quiet line on the card, only while a key is ticked. */
export function StoredKeysLine({ card }: { card: EngineCard }) {
  const words = storedKeysWords(card);
  if (!words?.line) return null;
  return (
    <p className="eng-card__cond" data-text="meta" data-missing={words.missing || undefined}>
      <Icon name={words.missing ? 'warn' : 'info'} size={13} />
      <span>{words.line}</span>
    </p>
  );
}
