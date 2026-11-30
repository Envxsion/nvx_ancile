/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery global setup
 *  Ref      |  LI1 · docs/testing.md (States gallery)
 *  ID       |  tests/gallery
 * ------------------------------------------------------------------
 *  Purpose  |  The gallery runs on fixtures and touches no workspace.
 *           |  Refuse to start if the address is one of the stacks
 *           |  (7700, 7701, 7800, 7801, 7901; dims.ts), or if a real Core
 *           |  answers behind it, or if the gallery page is not there.
 * ------------------------------------------------------------------
 */

import type { FullConfig } from '@playwright/test';
import { GALLERY_DEFAULT_PORT, GALLERY_PATH, STACK_PORTS } from '../../apps/cockpit/testbed/gallery/dims';

const FORBIDDEN_PORTS = new Set(STACK_PORTS.map(String));

export default async function globalSetup(config: FullConfig) {
  const base = String(config.projects[0]?.use.baseURL ?? '');
  const url = new URL(base);
  if (FORBIDDEN_PORTS.has(url.port))
    throw new Error(
      `${base} is one of the stacks' ports. The gallery runs on its own (:${GALLERY_DEFAULT_PORT}, or ANCILE_GALLERY_PORT) and never touches a workspace.`,
    );
  const health = await fetch(`${base}/api/v1/system/health`).catch(() => null);
  if (health?.ok)
    throw new Error(
      `A real Core answers behind ${base}. The gallery is fixtures only: stop whatever serves that port.`,
    );
  const page = await fetch(`${base}${GALLERY_PATH}`).catch(() => null);
  if (!page?.ok)
    throw new Error(
      `The gallery is not served at ${base}${GALLERY_PATH}. Run \`pnpm test:gallery\`, which builds and serves it.`,
    );
}
