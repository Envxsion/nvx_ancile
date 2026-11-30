/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery: contracts
 *  Ref      |  UR3
 *  ID       |  tests/gallery
 * ------------------------------------------------------------------
 *  Purpose  |  A component with a design contract is held to it: a
 *           |  state the contract declares and the story does not
 *           |  draw fails the build. The tile pass (tiles.spec.ts)
 *           |  already draws what is there, at the contract's widths
 *           |  and in its worlds; this says what is not.
 *  How      |  One test per story that carries a contract. It reads
 *           |  `missing` from the manifest, worked out by
 *           |  testbed/gallery/contracts.ts. A contract whose story
 *           |  cannot exist yet is reported pending by the Cockpit's
 *           |  own test (test/designContracts.test.ts), not here.
 * ------------------------------------------------------------------
 */

import { expect, test } from '@playwright/test';
import { loadManifest } from '../lib/manifest';

for (const story of loadManifest().filter((s) => s.contract))
  test(`${story.id} / contract / every declared state is drawn`, () => {
    const c = story.contract;
    expect(
      c?.missing,
      `${c?.id} declares ${c?.missing.join(', ')}; ${story.id} has no drawing for ${
        (c?.missing.length ?? 0) === 1 ? 'it' : 'them'
      }. The contract declares it; the gallery has no drawing. The build fails.`,
    ).toEqual([]);
  });

// DX5: the component checklist. A core state is declared or exempted with a reason, both worlds and three text
// sizes are drawn, and a state the story draws is a state the contract declares.
for (const story of loadManifest().filter((s) => s.contract))
  test(`${story.id} / contract / the component checklist`, () => {
    const c = story.contract;
    expect(
      c?.gaps.map((g) => `${g.item}: ${g.why}`),
      `${c?.id} does not keep the component checklist (docs/testing.md, DX5). Declare what it lacks in its contract, or record a reasoned exemption in contract.checklist.exempt.`,
    ).toEqual([]);
  });
