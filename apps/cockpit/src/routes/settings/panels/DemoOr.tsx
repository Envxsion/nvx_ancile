/**
 * ------------------------------------------------------------------
 *  Title    |  Sample or real
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A panel that reads Core shows a sample in demo mode.
 *  How      |  Both are rendered as components, never called: each has
 *           |  hooks, and calling them would change the hook order
 *           |  when demo mode switches.
 * ------------------------------------------------------------------
 */

import type { ComponentType } from 'react';
import { useUi } from '../../../state/ui';

export function DemoOr({ sample: Sample, real: Real }: { sample: ComponentType; real: ComponentType }) {
  const demo = useUi((s) => s.demo);
  return demo ? <Sample /> : <Real />;
}
