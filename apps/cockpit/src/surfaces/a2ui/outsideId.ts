/**
 * ------------------------------------------------------------------
 *  Title    |  Which surface a tool step's result names
 *  Ref      |  roadmap XP7 · spec DI3 §1.3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Tell, without loading the renderer, whether an MCP tool
 *           |  step's result is the one Core hands back for A2UI.
 *  How      |  Core keeps an MCP result that is A2UI as a surface from
 *           |  that server and hands the step a short result
 *           |  ({ a2ui: true, surface_id }). The id must be a real
 *           |  surface id; anything else is not touched.
 * ------------------------------------------------------------------
 */

import { SURFACE_ID } from '@nvx/contracts/surface-fence';

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The surface a tool step's result names, or null (the result is shown as it always was). */
export function outsideSurfaceId(result: unknown): string | null {
  let r = result;
  if (typeof r === 'string' && r.trimStart().startsWith('{')) {
    try {
      r = JSON.parse(r);
    } catch {
      return null;
    }
  }
  if (!isObj(r) || r.a2ui !== true || typeof r.surface_id !== 'string') return null;
  return SURFACE_ID.test(r.surface_id) ? r.surface_id : null;
}
