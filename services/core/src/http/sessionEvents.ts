/**
 * ------------------------------------------------------------------
 *  Title    |  Who was paired, and who was refused: said and kept
 *  Ref      |  docs/permissions.md (Owner actions) · docs/api.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A browser that is paired can act as the owner, so every
 *           |  pairing is written down and told to the person, and so is
 *           |  every cookie of the old, key-derived kind that was
 *           |  refused: it is either the owner's own browser, once, or
 *           |  a program trying to act as them.
 *  How      |  LocalAuth reports what happened (http/localAuth.ts
 *           |  AuthEvent). This turns each into a line in the guard's
 *           |  ledger (core.guard_events, resource "session": ids,
 *           |  names and counts, never a token) and a notice that is
 *           |  always shown (no category, so a notification setting
 *           |  cannot hide it). The desktop's own window pairs at every
 *           |  start: that is a ledger line and no notice.
 *  Note     |  Never throws into the request it describes.
 * ------------------------------------------------------------------
 */

import { PAIR_ASK_NOTICE_PREFIX } from '@nvx/contracts';
import type { EventBus } from '../events/bus';
import type { GuardLedger } from '../guard/ledger';
import { logFor } from '../obs/logger';
import type { AuthEvent } from './localAuth';

const log = logFor('auth');

export function sessionEvents(deps: {
  ledger: Pick<GuardLedger, 'add'>;
  bus?: Pick<EventBus, 'publish'> | undefined;
}): (e: AuthEvent) => void {
  const tell = (e: { id: string; level: 'info' | 'warn'; title: string; body: string }) =>
    void deps.bus?.publish({ type: 'notification', ...e }).catch(() => undefined);

  return (e) => {
    switch (e.type) {
      case 'requested':
        tell({
          id: `${PAIR_ASK_NOTICE_PREFIX}${e.request.id}`,
          level: 'info',
          title: 'A browser asks to be paired',
          body: `${e.request.browser} on this computer wants to connect as you. Open NVX Ancile in a window that is already connected to answer.`,
        });
        return;
      case 'paired':
        log.info({ browser: e.session.name, how: e.session.how }, 'a browser was paired');
        deps.ledger.add({
          resource: 'session',
          kind: 'paired',
          level: null,
          label: e.session.name,
          count: 1,
        });
        if (e.announce)
          tell({
            id: `ntf_paired_${e.session.id}`,
            level: 'info',
            title: 'A browser was paired',
            body: `${e.session.name} can now act as you. If that was not you, remove it in Settings, This computer, Paired browsers.`,
          });
        return;
      case 'unpaired':
        log.info({ browser: e.session.name }, 'a browser was taken off the list');
        deps.ledger.add({
          resource: 'session',
          kind: 'unpaired',
          level: null,
          label: e.session.name,
          count: 1,
        });
        return;
      case 'old_cookie':
        log.warn({ count: e.count, code: 'auth.session_replaced' }, 'a sign-in of the old kind was refused');
        deps.ledger.add({
          resource: 'session',
          kind: 'old_cookie',
          level: null,
          label: null,
          count: e.count,
        });
        tell({
          id: `ntf_old_cookie_${Date.now()}`,
          level: 'warn',
          title: 'An old sign-in was refused',
          body: 'A browser used a sign-in from an earlier version, which is no longer accepted. If it was yours, connect it again with pnpm pair. If you did not expect this, something on this computer may be trying to act as you.',
        });
        return;
      case 'declined':
        log.info({}, 'a pairing was declined');
        return;
    }
  };
}
