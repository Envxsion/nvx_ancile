/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone rows
 *  Ref      |  K2a §2 and §6
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  How a result, a tool's answer, a command's preview, a
 *           |  question's choices, a guide answer and a Now row look.
 *  How      |  Every row is one cmdk item (the listbox pattern: an
 *           |  option, chosen by Enter or a press). The words a screen
 *           |  reader hears are the row's own text. A Now row's mark is
 *           |  drawn only while the arbiter grants its claim, and the
 *           |  claim is always a badge, never a bold move.
 *  Note     |  Colours from a colour tool are what was typed: shown as
 *           |  content, never as the app's own colours.
 * ------------------------------------------------------------------
 */

import { Command } from 'cmdk';
import { type CSSProperties, memo, type ReactNode } from 'react';
import { keysFor } from '../keys/registry';
import { hueVar } from '../lib/format';
import type { Hue } from '../lib/types';
import { useClaim } from '../runtime/attention';
import { Icon } from '../ui/Icon';
import { Kbd } from '../ui/primitives';
import type { GuideAnswer } from './guideAnswer';
import type { NowClaim } from './now';
import type { KItem } from './types';

/** "the «match» in context" → a fragment with the match marked. */
export function Snippet({ text }: { text: string }) {
  const parts = text.split(/«|»/);
  // Plain text between the marks, so an ellipsis can cut it (an element in a clipped line would spill).
  return (
    <span className="ap-cmd__snippet" dir="auto" title={parts.join('')}>
      {parts.map((p, i) =>
        // biome-ignore lint/suspicious/noArrayIndexKey: positional fragments of one string
        i % 2 ? <mark key={i}>{p}</mark> : p,
      )}
    </span>
  );
}

/** A Now row's mark: there only while its claim is granted (a badge never takes the bold move). */
export function NowMark({ claim }: { claim: NowClaim }) {
  const grant = useClaim({ ...claim, how: 'a small mark in Keystone' });
  if (grant?.state !== 'granted') return null;
  return <span className="keystone__mark" data-class={claim.class} aria-hidden="true" />;
}

export interface RowProps {
  item: KItem;
  onChoose: (item: KItem) => void;
  /** Hide the title (the row before was the same thread). */
  sameGroup?: boolean;
  /** Waiting for a second Enter. */
  confirming?: boolean;
  claim?: NowClaim | undefined;
  extra?: ReactNode;
}

/**
 * The words and marks of a result, not the handlers it carries. The bar builds every result again on every
 * render (each `run` is a new function), so a row is the same row when what it draws is the same.
 */
export function sameItem(a: KItem, b: KItem): boolean {
  return (
    a === b ||
    (a.key === b.key &&
      a.title === b.title &&
      a.snippet === b.snippet &&
      a.meta === b.meta &&
      a.icon === b.icon &&
      a.hue === b.hue &&
      a.state === b.state &&
      a.current === b.current &&
      a.disabled === b.disabled &&
      a.unavailable === b.unavailable &&
      a.destructive === b.destructive &&
      a.binding === b.binding &&
      a.trail === b.trail)
  );
}

/**
 * A row is drawn again only when it would look different (the bar's keys then redraw the rows that changed, not
 * all of them). `onChoose` is compared by identity: a bar that passes a new function each render keeps drawing
 * its rows as before; one that passes a stable function (palette/Palette.tsx) gets the saving, and finds the
 * current result by its key when it is chosen, so a skipped row never runs an old handler.
 */
const sameRow = (a: RowProps, b: RowProps): boolean =>
  a.onChoose === b.onChoose &&
  a.sameGroup === b.sameGroup &&
  a.confirming === b.confirming &&
  a.claim === b.claim &&
  a.extra === b.extra &&
  sameItem(a.item, b.item);

function RowView({ item, onChoose, sameGroup, confirming, claim, extra }: RowProps) {
  const lead = item.hue ? (
    <span className="ap-cmd__swatch" style={{ '--hue': hueVar(item.hue as Hue) } as CSSProperties} />
  ) : (
    <Icon name={item.icon} size={15} />
  );
  const label = (
    <span
      className="ap-cmd__label"
      dir="auto"
      title={typeof item.title === 'string' ? item.title : undefined}
    >
      {item.title}
    </span>
  );
  return (
    <Command.Item
      value={item.key}
      disabled={!!item.disabled}
      data-unavailable={item.disabled || item.unavailable ? true : undefined}
      data-danger={item.destructive && confirming ? true : undefined}
      onSelect={() => onChoose(item)}
    >
      {lead}
      {item.snippet ? (
        <span className="ap-cmd__stack">
          {sameGroup ? null : label}
          <Snippet text={item.snippet} />
        </span>
      ) : (
        label
      )}
      {claim ? <NowMark claim={claim} /> : null}
      {item.state ? (
        <span className="ap-cmd__state" data-num data-text="meta">
          {item.state}
        </span>
      ) : null}
      {confirming ? (
        <span className="keystone__confirm">Press Enter again to confirm</span>
      ) : item.disabled || item.meta ? (
        <span className="mute ap-cmd__meta" dir="auto">
          {item.disabled ?? item.meta}
        </span>
      ) : null}
      {item.trail}
      {extra}
      {item.current ? (
        <span className="ap-cmd__current" data-text="meta">
          Current
        </span>
      ) : null}
      {item.binding ? <Kbd keys={keysFor(item.binding) ?? ''} binding={item.binding} /> : null}
    </Command.Item>
  );
}

export const Row = memo(RowView, sameRow);

/** A tool's answer, a command's preview or a question: the bold title, then what to know. */
export function AnswerRow({
  item,
  onChoose,
  detail,
  swatches,
  hint,
  confirming,
}: {
  item: KItem;
  onChoose: (item: KItem) => void;
  detail?: string | undefined;
  swatches?: { fg?: string; bg: string }[] | undefined;
  /** What Enter does, said at the end: "Enter copies", "Enter runs". */
  hint?: string | undefined;
  confirming?: boolean;
}) {
  return (
    <Command.Item
      value={item.key}
      disabled={!!item.disabled}
      className="keystone__answer"
      data-problem={item.unavailable ? true : undefined}
      data-danger={item.destructive && confirming ? true : undefined}
      onSelect={() => onChoose(item)}
    >
      <Icon name={item.icon} size={15} />
      <span className="ap-cmd__stack">
        <span className="keystone__answer-title" dir="auto">
          {item.title}
        </span>
        {detail ? (
          <span className="mute keystone__answer-detail" dir="auto">
            {detail}
          </span>
        ) : null}
      </span>
      {swatches?.map((s) => (
        <span
          key={`${s.fg ?? ''}${s.bg}`}
          className="keystone__swatch"
          // A colour that was typed: content, drawn as given.
          style={{ background: s.bg, color: s.fg ?? 'transparent' }}
          aria-hidden="true"
        >
          {s.fg ? 'Aa' : ''}
        </span>
      ))}
      {confirming ? (
        <span className="keystone__confirm">Press Enter again to confirm</span>
      ) : hint ? (
        <span className="mute ap-cmd__meta">{hint}</span>
      ) : null}
    </Command.Item>
  );
}

const DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
export const checkedWords = (iso: string | null): string | null => {
  if (!iso) return null;
  const at = Date.parse(iso);
  return Number.isNaN(at) ? null : DATE.format(new Date(at));
};

/** The guide's answer: the quotes as one option (Enter opens the first article), then each citation. */
export function GuideAnswerRows({
  answer,
  onOpen,
}: {
  answer: GuideAnswer;
  onOpen: (url: string, articleId: string) => void;
}) {
  if (answer.kind === 'none')
    return (
      <>
        <Command.Item value="guide-none" className="keystone__answer" onSelect={() => undefined}>
          <Icon name="question" size={15} />
          <span className="ap-cmd__stack">
            <span className="keystone__answer-title">The guide has no answer to that</span>
            <span className="mute keystone__answer-detail">
              {answer.closest.length
                ? 'These are the closest articles.'
                : 'Try other words, or open the guide.'}
            </span>
          </span>
        </Command.Item>
        {answer.closest.map((a) => (
          <Command.Item
            key={a.id}
            value={`guide-closest ${a.id}`}
            onSelect={() => onOpen(`/open/help?topic=${encodeURIComponent(a.id)}`, a.id)}
          >
            <Icon name="book" size={15} />
            <span className="ap-cmd__stack">
              <span className="ap-cmd__label">{a.title}</span>
              <span className="mute ap-cmd__snippet" title={a.summary}>
                {a.summary}
              </span>
            </span>
          </Command.Item>
        ))}
      </>
    );
  const first = answer.cites[0];
  return (
    <>
      <Command.Item
        value="guide-answer"
        className="keystone__answer keystone__guide"
        onSelect={() => first && onOpen(first.url, first.articleId)}
      >
        <Icon name="book" size={15} />
        <span className="keystone__quotes">
          {answer.quotes.map((q) => (
            <span key={q.text} className="keystone__quote">
              “{q.text}”
              <sup className="keystone__ref" data-text="badge">
                {q.cite + 1}
              </sup>
            </span>
          ))}
        </span>
      </Command.Item>
      {answer.cites.map((c, i) => {
        const when = checkedWords(c.checked);
        return (
          <Command.Item
            key={c.url}
            value={`guide-cite ${c.url}`}
            className="keystone__cite"
            onSelect={() => onOpen(c.url, c.articleId)}
          >
            <span className="keystone__ref-n" aria-hidden="true" data-text="badge">
              {i + 1}
            </span>
            <span className="ap-cmd__stack">
              <span className="ap-cmd__label">
                {c.title}
                {c.section ? ` › ${c.section}` : ''}
              </span>
              <span className="mute keystone__answer-detail">
                {c.stale && when
                  ? `Possibly out of date: checked ${when}`
                  : when
                    ? `Checked ${when}`
                    : 'From the guide'}
              </span>
            </span>
          </Command.Item>
        );
      })}
    </>
  );
}
