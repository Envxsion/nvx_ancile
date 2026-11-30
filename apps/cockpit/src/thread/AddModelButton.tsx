/**
 * ------------------------------------------------------------------
 *  Title    |  Add a model
 *  Ref      |  a new tester with no model
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Where a screen says no model is ready, the way out is
 *           |  one button, not a sentence that names a place.
 *  How      |  Opens Settings, Models, Accounts and keys (settingsAt
 *           |  resolves it to the row). Drawn only when the message
 *           |  says there is no model, so a screen that never says so
 *           |  needs no router.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { useNavigate } from '@tanstack/react-router';
import { settingsAt } from '../lib/settingsAt';

export function AddModelButton({ onOpen }: { onOpen?: () => void }) {
  const navigate = useNavigate();
  return (
    <Button
      type="button"
      size="sm"
      variant="primary"
      onClick={() => {
        onOpen?.();
        void navigate(settingsAt('models', 'apiKeys'));
      }}
    >
      Add a model
    </Button>
  );
}
