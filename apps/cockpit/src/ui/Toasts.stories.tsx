/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the toasts family
 *  Ref      |  UO1b · contracts/layers.ts (aperture.toasts)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state the toasts contract declares: one at rest,
 *           |  under the pointer, its close pressed, Undo focused, an
 *           |  error, long words, a full stack, and one being swiped
 *           |  away. The Toaster's own story (notify.toast) draws the
 *           |  stack through the attention arbiter; this one draws the
 *           |  family's look alone.
 *  How      |  The stack is fixed to the window, so it is a stage.
 * ------------------------------------------------------------------
 */

import { Button, SWIPING_ATTRS, ToastFace, type ToastLevel } from '@nvx/aperture';
import type { CSSProperties } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { Step, StoryCtx } from '../../testbed/gallery/types';
import { toasts } from '../contracts/layers';
import { dataStatesNa } from './familyBoard';
import { Icon, type IconName } from './Icon';

const none = () => undefined;
const stage = { fill: true, at: ['tl'] } as const;
const ICON: Record<ToastLevel, IconName> = { info: 'dot', success: 'check', warn: 'warn', error: 'alert' };

interface One {
  level: ToastLevel;
  title: string;
  body?: string;
  undo?: boolean;
  style?: CSSProperties;
}

function Stack({ list }: { list: One[] }) {
  return (
    <div className="ap-toaster" data-position="bottom-right" role="region" aria-label="Notifications">
      {list.map((t, i) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list in a story
          key={i}
          className="ap-toast"
          data-level={t.level}
          data-demo={i === 0 ? 'toast' : undefined}
          {...(t.style ? SWIPING_ATTRS : {})}
          role={t.level === 'error' ? 'alert' : 'status'}
          style={t.style}
        >
          <ToastFace
            level={t.level}
            icon={<Icon name={ICON[t.level]} size={14} />}
            title={t.title}
            body={t.body}
            onClose={none}
            closeIcon={<Icon name="close" size={10} />}
            actions={
              t.undo ? (
                <Button type="button" variant="link" data-demo={i === 0 ? 'undo' : undefined} onClick={none}>
                  Undo
                </Button>
              ) : null
            }
          />
        </div>
      ))}
    </div>
  );
}

const moved = (c: StoryCtx): One => ({
  level: 'success',
  title: c.hard ? c.str.title : 'Moved 3 notes to Archive',
  body: c.hard ? c.str.sentence : undefined,
  undo: true,
});
const state = (list: (c: StoryCtx) => One[], play?: Step[]) => ({
  render: (c: StoryCtx) => <Stack list={list(c)} />,
  stage,
  ...(play ? { play } : {}),
});

export default defineStories({
  id: 'aperture.toasts',
  title: 'Toasts',
  minTile: [240, 80],
  maturity: 'draft',
  contract: toasts,
  meta: { layer: 4, intent: 'read', attention: 'low', loaded: 'rest' },
  states: {
    ...dataStatesNa,
    loading: na('A toast reports what happened; progress is shown in the activity panel.'),
    empty: na('With nothing to say no toast is drawn.'),

    rest: state((c) => [moved(c)]),
    hover: state((c) => [moved(c)], [{ do: 'hover', target: '[data-demo="toast"]' }]),
    press: state(
      (c) => [moved(c)],
      [{ do: 'hold', target: '[data-demo="toast"] button[aria-label="Dismiss"]' }],
    ),
    focus: state((c) => [moved(c)], [{ do: 'focus', target: '[data-demo="undo"]' }]),
    error: state((c) => [
      {
        level: 'error',
        title: c.hard ? c.str.title : 'Could not save the note',
        body: c.hard
          ? c.str.paragraph
          : 'Core did not answer. Your words are kept here; try again in a moment.',
      },
    ]),
    hardText: state((c) => [moved(c)]),
    stack: state((c) => [
      moved(c),
      { level: 'info', title: 'Sources are indexing', body: '3 of 12 done' },
      { level: 'warn', title: 'Your plan is 80% used', body: 'It resets on Sunday at 9 pm.' },
      { level: 'error', title: 'A flow stopped', body: 'Open it to see the step that failed.' },
    ]),
    swiping: state((c) => [{ ...moved(c), style: { translate: '-56px 0', opacity: 0.75 } }]),
  },
});
