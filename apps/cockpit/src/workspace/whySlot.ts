/**
 * ------------------------------------------------------------------
 *  Title    |  The Why pane's content slot
 *  Ref      |  UX1a · IL1a (the signal layer writes the content)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Let the signal layer put the Why panel's content into
 *           |  the pane the side space places, without either
 *           |  build editing the other's file.
 *  How      |  `registerWhy(Component)` once, at import time, from
 *           |  the module that owns the content. The pane draws that
 *           |  component for the answer in view; until one is
 *           |  registered it draws a plain default (the model that
 *           |  answered, and why a fallback was used).
 * ------------------------------------------------------------------
 */

import type { ComponentType } from 'react';
import { create } from 'zustand';
import type { MessageView } from '../lib/types';

export type WhyContent = ComponentType<{ threadId: string | null; message: MessageView }>;

export const useWhyContent = create<{ Content: WhyContent | null }>()(() => ({ Content: null }));

/** Draw this in the Why pane for the answer in view. The last one registered wins. */
export function registerWhy(Content: WhyContent): void {
  useWhyContent.setState({ Content });
}
