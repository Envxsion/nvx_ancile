/**
 * ------------------------------------------------------------------
 *  Title    |  Surface fence: the two names a thread needs to start
 *  Ref      |  roadmap DI1 · spec DI3 §2
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The language of the fenced block an answer uses to refer
 *           |  to a stored surface, and the shape of the id inside it.
 *  How      |  Two constants and nothing else, so the Cockpit's first
 *           |  download can read them without bringing the schemas,
 *           |  checks and views of every surface kind (surface.ts
 *           |  re-exports both, so nothing else changes).
 *  Note     |  Keep this file free of imports.
 * ------------------------------------------------------------------
 */

/** The language of the fenced block an answer uses to refer to a stored surface. */
export const SURFACE_FENCE = 'ancile-surface';

/** The id inside such a block: `sf_` and sixteen lower-case letters or digits. */
export const SURFACE_ID = /^sf_[a-z0-9]{16}$/;
