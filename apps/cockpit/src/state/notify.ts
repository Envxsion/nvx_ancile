/**
 * ------------------------------------------------------------------
 *  Title    |  Notifications
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Toasts for what just happened, and a centre that keeps
 *           |  every one of them (DESIGN.md §13.3).
 *  How      |  notify() adds to both. Settings → Notifications decide
 *           |  the rest: per category, a toast, the centre only, or
 *           |  nothing; how many stack; how long they stay. Anything
 *           |  with Undo, and any error without a category, always
 *           |  toasts: a choice you can take back must be seen.
 *  Note     |  Core keeps every notice for 90 days: the centre loads
 *           |  that history (GET /notifications) and merges it with the
 *           |  live ones from /events by id; reading marks them read on
 *           |  Core too, so another device agrees.
 * ------------------------------------------------------------------
 */

import type { NotificationItem } from '@nvx/contracts';
import { dndActive } from '@nvx/contracts/dnd';
import { create } from 'zustand';
import { webNotifyNotice } from '../desktop/webNotify';
import { api } from '../lib/api';
import { usePrefs } from './prefs';

export type Level = 'info' | 'success' | 'warn' | 'error';
export type NoticeCategory = 'approvals' | 'runs' | 'sources' | 'health' | 'memory';

export interface Notice {
  id: string;
  level: Level;
  title: string;
  body?: string;
  at: number;
  read: boolean;
  action?: { label: string; run: () => void };
  undo?: () => void;
  /** How long the toast stays, whatever the setting (an Undo window is a promise: 10 s). */
  ttlMs?: number;
  /** Which notification setting governs it. Absent: always a toast. */
  category?: NoticeCategory;
  /** Kept by Core (its read state lives there too). */
  server?: boolean;
}

interface NotifyState {
  toasts: Notice[];
  history: Notice[];
  notify: (n: Omit<Notice, 'id' | 'at' | 'read'> & { id?: string }) => string;
  dismiss: (id: string) => void;
  markAllRead: () => void;
  /** These notices, and no others (NT2: Mark these read acts on what the chips show). */
  markRead: (ids: readonly string[]) => void;
  clear: () => void;
  /** Core's history, merged by id; live and local notices are kept. */
  mergeServer: (items: NotificationItem[], navigate?: (to: string) => void) => void;
}

export const MAX_TOASTS = 3;

export const NOTICE_CATEGORIES: readonly NoticeCategory[] = [
  'approvals',
  'runs',
  'sources',
  'health',
  'memory',
];
const isCategory = (k: string): k is NoticeCategory => (NOTICE_CATEGORIES as readonly string[]).includes(k);

/**
 * Where a notice goes under the current settings. "Desktop" pops up here like
 * a toast; reaching you outside the window is the desktop shell's job (or the
 * browser's, desktop/webNotify.ts).
 */
export function routeOf(n: Pick<Notice, 'category' | 'undo'>): 'toast' | 'centre' | 'off' {
  // A choice you can take back must be seen, even while Do not disturb is on.
  if (n.undo) return 'toast';
  const { categories, dnd } = usePrefs.getState().prefs.notifications;
  const where = (n.category ? categories[n.category] : undefined) ?? 'toast';
  // Do not disturb (the switch, a timer or its hours): only an approval still pops up; the rest waits in the centre.
  if (dndActive(dnd) && n.category !== 'approvals') return where === 'off' ? 'off' : 'centre';
  if (!n.category) return 'toast';
  return where === 'desktop' ? 'toast' : where;
}

export const useNotify = create<NotifyState>((set) => ({
  toasts: [],
  history: [],
  notify: (n) => {
    const notice: Notice = { ...n, id: n.id ?? crypto.randomUUID(), at: Date.now(), read: false };
    const route = routeOf(notice);
    if (route === 'off') return notice.id;
    webNotifyNotice({ id: notice.id, title: notice.title, category: notice.category });
    const max = usePrefs.getState().prefs.notifications.maxStacked ?? MAX_TOASTS;
    set((s) => ({
      toasts:
        route === 'toast' ? [...s.toasts.filter((t) => t.id !== notice.id), notice].slice(-max) : s.toasts,
      history: [notice, ...s.history.filter((h) => h.id !== notice.id)].slice(0, 200),
    }));
    return notice.id;
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  markAllRead: () =>
    set((s) => {
      if (s.history.some((h) => h.server && !h.read))
        void api.post('/notifications/read', { all: true }).catch(() => undefined);
      return { history: s.history.map((h) => ({ ...h, read: true })) };
    }),
  markRead: (ids) =>
    set((s) => {
      const these = new Set(ids);
      const server = s.history.filter((h) => these.has(h.id) && h.server && !h.read).map((h) => h.id);
      if (server.length) void api.post('/notifications/read', { ids: server }).catch(() => undefined);
      return { history: s.history.map((h) => (these.has(h.id) ? { ...h, read: true } : h)) };
    }),
  clear: () => set({ history: [] }),
  mergeServer: (items, navigate) =>
    set((s) => {
      const byId = new Map(s.history.map((h) => [h.id, h]));
      for (const it of items) {
        const mine = byId.get(it.id);
        byId.set(it.id, {
          ...(mine ?? {}),
          id: it.id,
          level: it.level,
          title: it.title,
          ...(it.body ? { body: it.body } : {}),
          at: mine?.at ?? Date.parse(it.created_at),
          // Read anywhere is read everywhere.
          read: !!it.read_at || !!mine?.read,
          server: true,
          // Core keeps the category as the notice's kind.
          ...(mine?.category ? {} : isCategory(it.kind) ? { category: it.kind } : {}),
          ...(it.action && navigate && !mine?.action
            ? { action: { label: it.action.label, run: () => navigate(it.action?.href ?? '/') } }
            : {}),
        });
      }
      const history = [...byId.values()].sort((a, b) => b.at - a.at).slice(0, 300);
      return { history };
    }),
}));

export const notify = (n: Parameters<NotifyState['notify']>[0]) => useNotify.getState().notify(n);
