/**
 * ------------------------------------------------------------------
 *  Title    |  Settings page context
 *  Ref      |  ST1 §4 (spec ST1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Two things a row or a panel needs from the page around
 *           |  it without being told: whether its section has been
 *           |  opened (a folded section's panels do not load, or ask
 *           |  Core anything, until it is), and a way to open a
 *           |  section (a summary in the essentials opens the section
 *           |  that holds its panel).
 * ------------------------------------------------------------------
 */

import { createContext, useContext } from 'react';

/** False inside a section that has not been opened yet. Outside any section: true. */
export const SectionSeen = createContext(true);

/** Open a section of the group on screen, by its name, and bring it into view. */
export const OpenSection = createContext<(name: string) => void>(() => undefined);

export const useSectionSeen = () => useContext(SectionSeen);
export const useOpenSection = () => useContext(OpenSection);
