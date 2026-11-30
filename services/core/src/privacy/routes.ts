/**
 * ------------------------------------------------------------------
 *  Title    |  /privacy/policy and /privacy/mcp
 *  Ref      |  docs/privacy.md · docs/api.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Read and change what private notebooks may use, for
 *           |  Settings → Private notebooks, and which tool servers
 *           |  away from this computer one private notebook allows.
 *  How      |  GET answers the policy and a row for every capability.
 *           |  PUT changes the switchable ones; a locked or unknown
 *           |  capability in the body is refused (privacy.locked).
 *           |  GET /privacy/mcp/:notebookId lists the notebook's tool
 *           |  servers with whether each is away from this computer and
 *           |  allowed; PUT replaces the allowed ones. Every /privacy
 *           |  change is the paired browser's alone (http/localAuth.ts).
 * ------------------------------------------------------------------
 */

import {
  PutPrivacyPolicyRequest,
  PutPrivateMcpRequest,
  SWITCHABLE_CAPABILITIES,
  type SwitchableCapability,
} from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import { ownerOf } from '../http/owner';
import { badNotebookError, type McpReach, type PrivateMcp, runsElsewhere } from './mcp';
import { lockedError, type PrivacyPolicies } from './policy';

export interface PrivateMcpRouteDeps {
  mcp: PrivateMcp;
  /** The tool servers Core knows, by name. */
  servers: () => string[];
  specOf: (server: string) => McpReach | undefined;
  notebookExists: (id: string) => Promise<boolean>;
}

export function privacyRoutes(policies: PrivacyPolicies, mcpDeps?: PrivateMcpRouteDeps) {
  const r = new Hono<AppEnv>();
  r.get('/privacy/policy', async (c) => c.json(await policies.settings()));
  r.put('/privacy/policy', async (c) => {
    const { policy } = await body(c, PutPrivacyPolicyRequest);
    const bad = Object.keys(policy).find((k) => !(SWITCHABLE_CAPABILITIES as readonly string[]).includes(k));
    if (bad) throw lockedError(bad);
    await policies.update(
      policy as Partial<Record<SwitchableCapability, { allowed_in_private: boolean }>>,
      ownerOf(c, 'What a private notebook may do can only be changed by you.'),
    );
    return c.json(await policies.settings());
  });
  if (mcpDeps) {
    const view = async (id: string) => {
      const allowed = new Set(await mcpDeps.mcp.allowed(id));
      return {
        servers: mcpDeps
          .servers()
          .sort()
          .map((name) => ({
            name,
            remote: runsElsewhere(mcpDeps.specOf(name)),
            allowed: allowed.has(name),
          })),
      };
    };
    r.get('/privacy/mcp/:notebookId', async (c) => {
      const id = c.req.param('notebookId');
      if (!(await mcpDeps.notebookExists(id))) throw badNotebookError();
      return c.json(await view(id));
    });
    r.put('/privacy/mcp/:notebookId', async (c) => {
      const id = c.req.param('notebookId');
      if (!(await mcpDeps.notebookExists(id))) throw badNotebookError();
      const req = await body(c, PutPrivateMcpRequest);
      // Only the servers Core knows, and only those away from this computer, ever need a yes.
      const known = new Set(mcpDeps.servers().filter((n) => runsElsewhere(mcpDeps.specOf(n))));
      await mcpDeps.mcp.set(
        id,
        req.allowed.filter((n) => known.has(n)),
      );
      return c.json(await view(id));
    });
  }
  return r;
}
