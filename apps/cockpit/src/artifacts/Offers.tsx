/**
 * ------------------------------------------------------------------
 *  Title    |  Artifact offers: copy and download, asked and never done
 *  Ref      |  docs/artifacts.md (Security)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A sandboxed page may ask the Cockpit to copy some text
 *           |  or save a file. It never does either itself: each ask
 *           |  waits in a bar until the person accepts or dismisses it.
 *           |  The artifact panel and a live canvas card share this bar.
 *  How      |  <Offers offers onDone /> shows the first offer and how
 *           |  many wait behind it; Copy and Download are the person's
 *           |  own click, and run from here, never from the frame.
 *  Note     |  Moved out of ArtifactPanel unchanged, so a card in an
 *           |  answer need not load the whole panel to use it.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { notify } from '../state/notify';
import { Icon } from '../ui/Icon';
import type { ArtifactOffer } from './ArtifactFrame';
import { saveFile } from './meta';

export function copyText(text: string, what: string) {
  void navigator.clipboard
    ?.writeText(text)
    .then(() => notify({ level: 'success', title: `${what} copied` }))
    .catch(() =>
      notify({ level: 'error', title: 'Could not copy', body: 'Select the text and copy it yourself.' }),
    );
}

export function Offers({ offers, onDone }: { offers: ArtifactOffer[]; onDone: (i: number) => void }) {
  if (!offers.length) return null;
  const o = offers[0] as ArtifactOffer;
  const size =
    o.kind === 'copy'
      ? `${o.text.length.toLocaleString('en-GB')} characters`
      : `${Math.max(1, Math.round(o.data.length / 1024)).toLocaleString('en-GB')} KB`;
  return (
    <div className="artifact-offer" role="status">
      <Icon name={o.kind === 'copy' ? 'copy' : 'download'} size={13} />
      <span className="artifact-offer__text">
        {o.kind === 'copy'
          ? `The artifact wants to copy ${size}.`
          : `The artifact offers ${o.name} (${size}).`}
        {offers.length > 1 ? <span className="mute"> {offers.length - 1} more waiting.</span> : null}
      </span>
      <Button type="button" size="sm" onClick={() => onDone(0)}>
        Dismiss
      </Button>
      <Button
        type="button"
        variant="primary"
        size="sm"
        onClick={() => {
          if (o.kind === 'copy') copyText(o.text, 'Text');
          else saveFile(o.name, o.mime, o.data, o.mime === 'image/png');
          onDone(0);
        }}
      >
        {o.kind === 'copy' ? 'Copy' : 'Download'}
      </Button>
    </div>
  );
}
