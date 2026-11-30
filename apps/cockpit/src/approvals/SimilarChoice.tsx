/**
 * ------------------------------------------------------------------
 *  Title    |  "Approve similar" on the approval card
 *  Ref      |  R1 · docs/permissions.md (Allow similar) · GR8, GR15
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Say exactly what "similar" covers before the person
 *           |  approves, and offer the choice: "Approve similar in this
 *           |  thread" in Balanced (folded under "Remember this" on the
 *           |  card), "Approve similar" as the primary
 *           |  choice in Auto (in the scope the tier was set for).
 *  How      |  Core works the offer out from the real call
 *           |  (permissions/similar.ts) and makes the grant from it
 *           |  again when the person chooses it: the words here are
 *           |  never sent back as a pattern.
 *  Note     |  Nothing shows in Manual, for a critical call, or for a
 *           |  call that never generalises (Core offers none).
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { SimilarOffer } from '@nvx/contracts';

/** Where an "Approve similar" grant applies, in words. */
export const SIMILAR_WHERE: Record<SimilarOffer['scope'], string> = {
  thread: 'in this thread',
  notebook: 'in this notebook',
  always: 'everywhere',
};

/** The line above the card's buttons: what "similar" covers, and that it becomes a permission you can revoke. */
export function SimilarLine({ offer, reason }: { offer: SimilarOffer; reason?: string | undefined }) {
  return (
    <p className="approval__similar mute" title={reason}>
      Approve similar covers: {offer.covers}, {SIMILAR_WHERE[offer.scope]}. It is saved as a permission you
      can revoke.
    </p>
  );
}

/** The choice itself: primary in Auto (while nothing is being remembered by hand), quiet in Balanced. */
export function SimilarButton({
  offer,
  primary,
  disabled,
  onAllow,
}: {
  offer: SimilarOffer;
  primary: boolean;
  disabled?: boolean;
  onAllow: () => void;
}) {
  return (
    <Button
      type="button"
      variant={primary ? 'primary' : 'secondary'}
      onClick={onAllow}
      disabled={disabled}
      data-protected-action
    >
      {offer.scope === 'thread' ? 'Approve similar in this thread' : 'Approve similar'}
    </Button>
  );
}
