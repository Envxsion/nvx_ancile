/**
 * ------------------------------------------------------------------
 *  Title    |  Tag panel
 *  Ref      |  ROADMAP W2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Add and take off tags on one thread (each change at
 *           |  once) or on a selection (staged, then one "Tag 3
 *           |  threads" with one Undo).
 *  How      |  A small command list: type to filter the tags already
 *           |  in use or to make a new one; Enter or a comma adds it;
 *           |  Backspace in an empty box takes the last one off. Case
 *           |  never makes a second tag. A thread holds 20 tags and
 *           |  the panel says so before Core has to.
 *  Note     |  Chips carry the tag as text (never colour alone), and
 *           |  each has its own "Take off" button for the keyboard
 *           |  and screen readers.
 * ------------------------------------------------------------------
 */

import { cleanTags, THREAD_TAG_LENGTH, THREAD_TAGS_MAX, tagKey } from '@nvx/contracts';
import { Command } from 'cmdk';
import { useMemo, useState } from 'react';
import { tooManyWords, useTagCounts } from '../lib/tags';
import { Icon } from '../ui/Icon';

export interface TagPanelProps {
  /** Tags shown as chips: this thread's, or the selection's with how many carry each. */
  have: { tag: string; count?: number }[];
  /** How many threads this changes (1: a change happens at once). */
  threads: number;
  onAdd: (tag: string) => void;
  onRemove: (tag: string) => void;
  /** Set when the panel is staged: the caller shows its own commit button. */
  staged?: boolean;
  /** Said under the box: why a tag was not added. */
  note?: string | null;
}

export function TagPanel({ have, threads, onAdd, onRemove, staged, note }: TagPanelProps) {
  const [text, setText] = useState('');
  const [said, setSaid] = useState<string | null>(null);
  const counts = useTagCounts();
  const typed = cleanTags(text)[0] ?? '';
  const haveKeys = useMemo(() => new Set(have.map((h) => tagKey(h.tag))), [have]);
  const suggestions = (counts.data ?? [])
    .filter((c) => !haveKeys.has(tagKey(c.tag)) && (!typed || tagKey(c.tag).includes(tagKey(typed))))
    .slice(0, 30);
  const isNew =
    !!typed && !suggestions.some((s) => tagKey(s.tag) === tagKey(typed)) && !haveKeys.has(tagKey(typed));

  const add = (raw: string) => {
    for (const tag of cleanTags(raw)) {
      if (haveKeys.has(tagKey(tag))) {
        setSaid(`#${tag} is already on ${threads === 1 ? 'this thread' : 'these threads'}.`);
        continue;
      }
      const words =
        threads === 1
          ? tooManyWords(
              have.map((h) => h.tag),
              [tag],
            )
          : null;
      if (words) {
        setSaid(words);
        return;
      }
      setSaid(null);
      onAdd(tag);
    }
    setText('');
  };

  return (
    <Command label="Add a tag" loop shouldFilter={false} className="tagpanel">
      {have.length ? (
        <ul className="tagpanel__have" aria-label="Tags on this thread">
          {have.map((h) => (
            <li key={tagKey(h.tag)} className="tagchip">
              <span className="tagchip__text" dir="auto" title={`#${h.tag}`}>
                #{h.tag}
              </span>
              {h.count !== undefined && threads > 1 ? (
                <span className="tagchip__n mute" data-num data-text="meta">
                  {h.count}
                </span>
              ) : null}
              <button
                type="button"
                className="tagchip__x"
                aria-label={`Take off tag ${h.tag}`}
                onClick={() => onRemove(h.tag)}
              >
                <Icon name="close" size={10} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="tagpanel__search">
        <Icon name="tag" size={13} />
        <Command.Input
          value={text}
          onValueChange={(v) => {
            setSaid(null);
            // A comma ends a tag.
            if (v.includes(',')) add(v);
            else setText(v);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Backspace' && !text && have.length && !staged)
              onRemove(have[have.length - 1]?.tag ?? '');
          }}
          maxLength={THREAD_TAG_LENGTH * 2}
          placeholder={threads > 1 ? `Add a tag to ${threads} threads` : 'Add a tag'}
          aria-label="Add a tag"
        />
      </div>
      <Command.List className="tagpanel__list">
        {isNew ? (
          <Command.Item value={`new ${typed}`} className="tagpanel__item" onSelect={() => add(typed)}>
            <Icon name="plus" size={12} />
            <span>
              Add <strong dir="auto">#{typed}</strong>
            </span>
          </Command.Item>
        ) : null}
        {suggestions.map((s) => (
          <Command.Item key={s.tag} value={s.tag} className="tagpanel__item" onSelect={() => add(s.tag)}>
            <Icon name="tag" size={12} />
            <span dir="auto">#{s.tag}</span>
            <span className="mute tagchip__n" data-num data-text="meta">
              {s.count}
            </span>
          </Command.Item>
        ))}
        {!isNew && suggestions.length === 0 ? (
          <div className="tagpanel__empty mute">
            {counts.isError
              ? 'Tags in use could not be read. You can still type a new one.'
              : 'Type a word to make a tag.'}
          </div>
        ) : null}
      </Command.List>
      <p className="tagpanel__note mute" role={said || note ? 'alert' : undefined}>
        {said ??
          note ??
          `Up to ${THREAD_TAGS_MAX} tags on a thread. Capital letters do not make a second tag.`}
      </p>
    </Command>
  );
}

/** The tags a selection carries, with how many threads have each, most common first. */
export function selectionTags(
  tagLists: readonly (readonly string[] | undefined)[],
): { tag: string; count: number }[] {
  const by = new Map<string, { tag: string; count: number }>();
  for (const list of tagLists)
    for (const tag of list ?? []) {
      const k = tagKey(tag);
      const cur = by.get(k);
      if (cur) cur.count++;
      else by.set(k, { tag, count: 1 });
    }
  return [...by.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}
