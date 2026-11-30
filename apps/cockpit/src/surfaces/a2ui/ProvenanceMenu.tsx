/**
 * ------------------------------------------------------------------
 *  Title    |  The surface's own menu: Copy as A2UI
 *  Ref      |  roadmap XP7 · spec DI3 §1.3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Let a person take one of our surfaces to another A2UI
 *           |  client: the surface as A2UI 1.0 against the basic
 *           |  catalogue, on the clipboard.
 *  How      |  A quiet "more" button that shows on hover or focus,
 *           |  beside the provenance line (quiet by default: no new
 *           |  always-visible control). Its one item reads the
 *           |  surface from Core as it stands now (an answer already
 *           |  given is in it) and writes it to the clipboard, then
 *           |  says so in a toast. A failure says what to do.
 * ------------------------------------------------------------------
 */

import { notify } from '../../state/notify';
import { Icon } from '../../ui/Icon';
import { DropMenu } from '../../ui/Menu';
import { getA2uiMessages } from './api';

/** Copy the surface as A2UI messages. Resolves true when it reached the clipboard. */
export async function copyAsA2ui(id: string): Promise<boolean> {
  try {
    const { messages } = await getA2uiMessages(id, 'basic');
    await navigator.clipboard.writeText(`${JSON.stringify(messages, null, 2)}\n`);
    notify({
      level: 'success',
      title: 'Copied as A2UI',
      body: 'A2UI 1.0, basic catalogue. Paste it into any A2UI client.',
    });
    return true;
  } catch {
    notify({
      level: 'error',
      title: 'Could not copy this',
      body: 'Allow the browser to write to the clipboard, then try again.',
    });
    return false;
  }
}

export function ProvenanceMenu({ surfaceId }: { surfaceId: string }) {
  return (
    <span className="sf__menu">
      <DropMenu
        trigger={
          <button type="button" className="sf__more" aria-label="More about this surface">
            <Icon name="more" size={12} />
          </button>
        }
        items={[
          {
            label: 'Copy as A2UI',
            icon: 'copy',
            detail: 'for any A2UI client',
            onSelect: () => void copyAsA2ui(surfaceId),
          },
        ]}
      />
    </span>
  );
}
