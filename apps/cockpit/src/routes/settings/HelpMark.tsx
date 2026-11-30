/**
 * ------------------------------------------------------------------
 *  Title    |  Help mark
 *  Ref      |  ST1 §4 (spec ST1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A "?" after the name of every complex setting. It
 *           |  opens a two-line quick read and "Read more in the
 *           |  guide", which opens the guide at that setting's
 *           |  section. Nothing explains itself until it matters.
 *  How      |  Opens on hover after a short rest (a mouse, or a pen
 *           |  held above the screen), on click, on Enter or Space,
 *           |  and on touch. Esc closes it
 *           |  and puts focus back on the mark. It opens above its
 *           |  row, so it never covers the control it explains.
 *           |  "Help hints" in Notifications switches every mark off.
 * ------------------------------------------------------------------
 */

import { Button, Popover } from '@nvx/aperture';
import type { SettingEntry } from '@nvx/contracts/settings-registry';
import { useEffect, useRef, useState } from 'react';
import { hoverOpens } from '../../runtime/context';
import { usePrefs } from '../../state/prefs';
import { useUi } from '../../state/ui';
import { Icon } from '../../ui/Icon';

const REST_MS = 450;
const LEAVE_MS = 160;

export function HelpMark({
  entry,
}: {
  entry: Pick<SettingEntry, 'id' | 'label' | 'line' | 'help' | 'guide'>;
}) {
  const enabled = usePrefs((s) => s.prefs.advanced.hints);
  const setHelp = useUi((s) => s.setHelp);
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const byHover = useRef(false);

  useEffect(() => () => clearTimeout(timer.current), []);
  if (!enabled) return null;

  const hold = () => clearTimeout(timer.current);
  const later = (ms: number, to: boolean) => {
    hold();
    timer.current = setTimeout(() => {
      byHover.current = to;
      setOpen(to);
    }, ms);
  };

  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        hold();
        byHover.current = false;
        setOpen(o);
      }}
    >
      <Popover.Trigger asChild>
        <button
          type="button"
          className="st-help hit-area"
          aria-label={`About ${entry.label}`}
          data-help={entry.id}
          onPointerEnter={(e) => hoverOpens(e) && !open && later(REST_MS, true)}
          onPointerLeave={(e) => hoverOpens(e) && later(LEAVE_MS, false)}
        >
          <Icon name="question" size={13} />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="hint-pop st-help__pop"
          side="top"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          // Opened by hovering, focus stays where it was; opened by a key or a tap, it moves in.
          onOpenAutoFocus={(e) => byHover.current && e.preventDefault()}
          onPointerEnter={hold}
          onPointerLeave={(e) => hoverOpens(e) && later(LEAVE_MS, false)}
        >
          <p className="hint-pop__title">{entry.label}</p>
          <p className="hint-pop__body">{entry.help ?? entry.line}</p>
          <Button
            type="button"
            variant="link"
            onClick={() => {
              setOpen(false);
              setHelp(true, entry.guide);
            }}
          >
            Read more in the guide
          </Button>
          <Popover.Arrow width={12} height={6} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
