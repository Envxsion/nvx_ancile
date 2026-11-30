import { useParams } from '@tanstack/react-router';
import { ThreadView } from '../thread/ThreadView';
import { useThreadViewUrl } from '../thread/threadUrl';

/**
 * /t/$threadId: one thread, keyed so switching threads resets local state. The side panel's tab and
 * the selected message live in the address too (?panel=, ?m=), so a reload or a link keeps the view.
 */
export function ThreadScreen() {
  const { threadId } = useParams({ strict: false });
  const view = useThreadViewUrl(threadId ?? '');
  if (!threadId) return null;
  return (
    <ThreadView
      key={threadId}
      threadId={threadId}
      urlMessage={view.message}
      onSelectMessage={view.rememberMessage}
    />
  );
}
