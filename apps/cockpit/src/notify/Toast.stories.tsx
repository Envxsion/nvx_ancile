/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: toasts
 *  Ref      |  LI1 · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The toaster (Toaster.tsx) in a corner of the window,
 *           |  with each kind of thing it says: what went wrong and
 *           |  what to do, a change with Undo, a warning, a stack of
 *           |  three, words that run long, and each corner it can sit
 *           |  in.
 *  How      |  A stage: toasts are fixed to the window, so they are
 *           |  checked against the window at every width. Toasts stay
 *           |  until dismissed here (durationMs: null), so a run does
 *           |  not depend on a timer.
 * ------------------------------------------------------------------
 */

import { DEFAULT_PREFERENCES, Preferences } from '@nvx/contracts/prefs';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { type Notice, notify } from '../state/notify';
import { usePrefs } from '../state/prefs';
import { Toaster } from './Toaster';

type Position = 'bottom-right' | 'top-right' | 'bottom-centre';
type Toast = Omit<Notice, 'id' | 'at' | 'read'>;

function toasts(c: StoryCtx, list: Toast[], position: Position = 'bottom-right') {
  usePrefs.setState({
    prefs: Preferences.parse({
      ...DEFAULT_PREFERENCES,
      notifications: { ...DEFAULT_PREFERENCES.notifications, position, durationMs: null, maxStacked: 6 },
    }),
  });
  for (const t of list) notify(t);
  void c;
  return <Toaster />;
}

const stage = { fill: true, at: ['tl'] } as const;

const act = { label: 'Open settings', run: () => undefined };

export default defineStories({
  id: 'notify.toast',
  title: 'Toasts',
  minTile: [240, 80],
  maturity: 'draft',
  meta: { layer: 4, intent: 'monitor', attention: 'medium' },
  states: {
    loading: na(
      'A toast reports what happened; progress while something runs is shown in the activity panel.',
    ),
    empty: { render: (c) => toasts(c, []), stage },
    error: {
      render: (c) =>
        toasts(c, [
          {
            level: 'error',
            title: c.hard ? c.str.sentence : 'The memory could not be saved',
            body: c.hard ? c.str.paragraph : 'The disk is full. Free some space, then try again.',
            action: { label: 'Try again', run: () => undefined },
          },
        ]),
      stage,
    },
    partial: {
      render: (c) =>
        toasts(c, [
          {
            level: 'warn',
            title: c.hard ? c.str.title : '3 of 5 sources were read',
            body: c.hard ? c.str.url : 'Two pages blocked the reader. The rest are ready.',
          },
        ]),
      stage,
    },
    cancelled: {
      render: (c) =>
        toasts(c, [
          {
            level: 'success',
            title: c.hard ? c.str.title : 'Thread moved to Trash',
            undo: () => undefined,
          },
        ]),
      stage,
    },
    offline: {
      render: (c) =>
        toasts(c, [
          {
            level: 'error',
            title: 'Core is not answering',
            body: c.hard
              ? c.str.paragraph
              : 'Your last data is still shown. NVX Ancile will reconnect by itself.',
            action: { label: 'Check health', run: () => undefined },
          },
        ]),
      stage,
    },
    private: na(
      'A toast never carries notebook content; a private notebook only changes what leaves the machine.',
    ),
    noKey: {
      render: (c) =>
        toasts(c, [
          {
            level: 'error',
            title: c.hard ? c.str.model : 'No key for Anthropic',
            body: 'Add a key to send this message.',
            action: { ...act, label: 'Add a key' },
          },
        ]),
      stage,
    },
    overBudget: {
      render: (c) =>
        toasts(c, [
          {
            level: 'warn',
            title: c.hard
              ? `${c.num.money} of ${c.num.money} spent this month`
              : '$20.00 of $20.00 spent this month',
            body: 'New answers wait until you raise the limit.',
            action: act,
          },
        ]),
      stage,
    },
    modelUnavailable: {
      render: (c) =>
        toasts(c, [
          {
            level: 'error',
            title: `${c.hard ? c.str.model : 'Claude Sonnet'} is not available`,
            body: 'Choose another model to continue.',
            action: { label: 'Choose a model', run: () => undefined },
          },
        ]),
      stage,
    },

    stack: {
      render: (c) =>
        toasts(c, [
          { level: 'info', title: c.str.sentence },
          { level: 'success', title: c.str.title, undo: () => undefined },
          { level: 'error', title: c.str.label, body: c.str.paragraph, action: act },
          { level: 'warn', title: c.str.unbroken },
        ]),
      stage,
    },
    topRight: {
      render: (c) => toasts(c, [{ level: 'info', title: c.str.title, body: c.str.sentence }], 'top-right'),
      stage,
    },
    bottomCentre: {
      render: (c) =>
        toasts(c, [{ level: 'info', title: c.str.title, body: c.str.sentence }], 'bottom-centre'),
      stage,
    },
  },
});
