/**
 * ------------------------------------------------------------------
 *  Title    |  What setup says when it finishes
 *  Ref      |  a new tester with no model
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Setup can be skipped before any model is connected.
 *           |  Then "NVX Ancile is ready" would be wrong: the first
 *           |  message would meet a dead end. Say what is missing and
 *           |  put the way out in the toast.
 *  How      |  `ready` is a connected provider or the offline test
 *           |  model. Otherwise the toast offers "Add a model", which
 *           |  opens Settings, Models, Accounts and keys.
 * ------------------------------------------------------------------
 */

import { keyText as bindingText } from '../keys/registry';
import { type SettingsAt, settingsAt } from '../lib/settingsAt';
import { notify } from '../state/notify';

export function finishNotice(ready: boolean, navigate: (to: SettingsAt) => unknown): void {
  if (ready) {
    notify({
      level: 'success',
      title: 'NVX Ancile is ready',
      body: `Press ${bindingText('palette.open')} whenever you need anything.`,
    });
    return;
  }
  notify({
    level: 'info',
    title: 'Setup is saved, but no model is connected yet',
    body: 'NVX Ancile needs one to answer. Add a key, or start a local model.',
    action: { label: 'Add a model', run: () => void navigate(settingsAt('models', 'apiKeys')) },
  });
}
