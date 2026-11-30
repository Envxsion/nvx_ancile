/**
 * ------------------------------------------------------------------
 *  Title    |  A2UI in: the caps
 *  Ref      |  roadmap XP7a · spec DI3
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The limits a file or a result of A2UI is read within.
 *  How      |  One constant and nothing else, so the Cockpit's first
 *           |  download can check a file's size without bringing the
 *           |  A2UI schemas and the surface checks (surface-a2ui-in.ts
 *           |  re-exports it, so nothing else changes).
 *  Note     |  Keep this file free of imports.
 * ------------------------------------------------------------------
 */

/** The caps. Past any one, the surface is shown as its text form. */
export const A2UI_IN_LIMITS = {
  /** One file or one result, in bytes. */
  bytes: 1024 * 1024,
  messages: 1000,
  surfaces: 12,
  components: 1000,
  depth: 24,
  /** The data model, as JSON. */
  dataBytes: 256 * 1024,
  /** Items drawn from one list template. */
  templateItems: 200,
  /** One component's text, in characters, before it is cut. */
  text: 4000,
} as const;
