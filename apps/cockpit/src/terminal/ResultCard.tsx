/**
 * ------------------------------------------------------------------
 *  Title    |  The command result card
 *  Ref      |  docs/terminal.md (Output agents can use) · TS3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Under an agent's tab, how the last command it ran
 *           |  ended: a status word and exit code, one line of
 *           |  summary, and (behind Details) the first errors or
 *           |  failing tests with file and line.
 *  How      |  Presentational. It is given the card Core read from the
 *           |  output by fixed rules, so it shows the same words the
 *           |  agent was sent. A status is a word and a shape, never
 *           |  colour alone. Details starts closed (quiet by default);
 *           |  its toggle is a real button with aria-expanded.
 *  Note     |  Nothing here reads the terminal's output. Text from a
 *           |  command is untrusted: it is drawn as text, never as
 *           |  markup, and long paths and messages wrap.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { TerminalResultCard } from '@nvx/contracts';
import { useState } from 'react';
import { Icon } from '../ui/Icon';

const WORDS: Record<TerminalResultCard['status'], string> = {
  passed: 'Passed',
  failed: 'Failed',
  running: 'Still running',
  needs_input: 'Stopped at a question',
  stopped: 'Stopped',
};

export function resultHead(r: TerminalResultCard): string {
  const word = WORDS[r.status];
  return r.exit_code !== null && r.status !== 'passed' ? `${word}, exit ${r.exit_code}` : word;
}

export function ResultCard({
  card,
  defaultOpen = false,
}: {
  card: TerminalResultCard;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const hasMore = card.items.length > 0 || card.prompt !== null;
  return (
    <section className="term-result" aria-label="Last command result" data-status={card.status}>
      <div className="term-result__head">
        <i className="term-result__mark" aria-hidden="true" />
        <b className="term-result__status">{resultHead(card)}</b>
        <span className="term-result__sum" title={card.command}>
          {card.summary}
        </span>
        {hasMore ? (
          <Button
            type="button"
            variant="quiet"
            size="sm"
            className="term-result__toggle"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
          >
            <Icon name={open ? 'chevronDown' : 'chevronRight'} size={12} /> Details
          </Button>
        ) : null}
      </div>
      {open && hasMore ? (
        <div className="term-result__body">
          {card.prompt !== null ? (
            <p className="term-result__prompt">
              The command asked: <code>{card.prompt}</code> Nothing was answered.
            </p>
          ) : null}
          {card.items.length > 0 ? (
            <ul className="term-result__items">
              {card.items.map((i) => (
                <li key={`${i.file ?? ''}:${i.line ?? ''}:${i.text}`}>
                  {i.file ? (
                    <code className="term-result__where">
                      {i.file}
                      {i.line ? `:${i.line}` : ''}
                    </code>
                  ) : null}
                  <span>{i.text}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {card.more > 0 ? (
            <p className="term-result__more" data-text="meta">
              and {card.more.toLocaleString('en-GB')} more. The agent can open all of it.
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
