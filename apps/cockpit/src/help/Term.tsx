/**
 * ------------------------------------------------------------------
 *  Title    |  Term
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A word with a quiet dotted underline that says what it
 *           |  means when you hover or focus it, so jargon explains
 *           |  itself where it appears instead of in a manual.
 *  How      |  Radix Popover opened on hover (with a short delay) and
 *           |  on click or Enter. The text comes from the glossary.
 *           |  Settings → Notifications turns these into plain
 *           |  words, like the "?" hints.
 * ------------------------------------------------------------------
 */

import { Button, Popover } from '@nvx/aperture';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { track } from '../lib/telemetry';
import { usePrefs } from '../state/prefs';
import { useUi } from '../state/ui';
import '../styles/learn.css';
import { glossaryEntry } from './glossary';
import { useGuideVersion } from './guideVersion';

export function Term({ id, children }: { id: string; children?: ReactNode }) {
  const enabled = usePrefs((s) => s.prefs.advanced.hints);
  const setHelp = useUi((s) => s.setHelp);
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useGuideVersion(); // a word Pro adds to the glossary arrives after the first draw
  const entry = glossaryEntry(id);
  useEffect(() => {
    if (open) track('glossary_open');
  }, [open]);
  const label = children ?? entry?.term ?? id;
  if (!entry || !enabled) return <>{label}</>;

  const hover = (next: boolean) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(next), next ? 350 : 150);
  };

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        // A click, Escape or an outside press wins over a hover wait still running: it must not undo them.
        clearTimeout(timer.current);
        setOpen(next);
      }}
    >
      <Popover.Trigger asChild>
        <span
          role="button"
          tabIndex={0}
          className="gloss-term"
          onMouseEnter={() => hover(true)}
          onMouseLeave={() => hover(false)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setOpen((o) => !o);
            }
          }}
        >
          {label}
        </span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="hint-pop term-pop"
          side="top"
          sideOffset={6}
          collisionPadding={12}
          onMouseEnter={() => hover(true)}
          onMouseLeave={() => hover(false)}
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          <p className="hint-pop__title">{entry.term}</p>
          <p className="hint-pop__body">{entry.plain}</p>
          {entry.article ? (
            <Button
              type="button"
              variant="link"
              onClick={() => {
                setOpen(false);
                setHelp(true, entry.section ? `${entry.article}#${entry.section}` : entry.article);
              }}
            >
              Read more in the guide
            </Button>
          ) : null}
          <Popover.Arrow width={12} height={6} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
