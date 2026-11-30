/**
 * ------------------------------------------------------------------
 *  Title    |  Connection banner
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  When Core stops answering, say so once, plainly, and
 *           |  keep everything already loaded on screen. When it comes
 *           |  back, say that too, then get out of the way.
 *  How      |  Reads lib/connection.ts, which the window stream feeds:
 *           |  it retries by itself, and the first time it opens again
 *           |  the banner clears and what is on screen is read again.
 *           |  "Try now" refetches what is on screen; Core also
 *           |  restarts on its own.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { AnimatePresence, m as motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { useConnection } from '../lib/connection';
import { queryClient } from '../lib/query';
import { useUi } from '../state/ui';
import { Icon } from '../ui/Icon';

/** `layer`: drawn over the workspace's panes, the raised notice it is there (the shell sets it; WS4). */
export function ConnectionBanner({ layer = false }: { layer?: boolean }) {
  const status = useConnection((s) => s.status);
  const since = useConnection((s) => s.since);
  const [back, setBack] = useState(false);
  const was = useRef(status);
  const [, tick] = useState(0);

  useEffect(() => {
    if (was.current === 'offline' && status === 'online') {
      setBack(true);
      void queryClient.invalidateQueries();
      const t = setTimeout(() => setBack(false), 3_000);
      was.current = status;
      return () => clearTimeout(t);
    }
    was.current = status;
  }, [status]);

  useEffect(() => {
    if (status !== 'offline') return;
    // Only the "for 2 min" words need a clock; the banner clears when the stream is back.
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, [status]);

  const minutes = since ? Math.floor((Date.now() - since) / 60_000) : 0;

  return (
    <AnimatePresence>
      {status === 'offline' ? (
        <motion.div
          key="off"
          className="conn-banner"
          // A raised notice drawn over the workspace's panes by design (WS4: it spans them all), not beside them.
          data-layer={layer ? '' : undefined}
          role="status"
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
        >
          <Icon name="warn" size={14} />
          <span>
            <strong>Core is not answering</strong>
            {minutes > 0 ? ` (for ${minutes} min)` : ''}. What you see is what was last loaded; nothing you
            sent is lost.
          </span>
          <Button type="button" size="sm" onClick={() => void queryClient.refetchQueries({ type: 'active' })}>
            Try now
          </Button>
          <Button type="button" variant="link" onClick={() => useUi.getState().setHelp(true, 'offline')}>
            What to do
          </Button>
        </motion.div>
      ) : back ? (
        <motion.div
          key="back"
          className="conn-banner"
          data-layer={layer ? '' : undefined}
          data-back
          role="status"
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
        >
          <Icon name="check" size={14} />
          <span>Core is back. Everything is up to date again.</span>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
