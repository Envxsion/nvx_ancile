/**
 * ------------------------------------------------------------------
 *  Title    |  Tools and MCP servers
 *  Ref      |  DESIGN.md §5.2, §12 · docs/plugins.md · docs/api.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What the model can call, and from where: every tool with
 *           |  its tier and source, and the MCP servers people add,
 *           |  change, test and remove in Admin → Plugins, with per-tool
 *           |  settings.
 *  How      |  Bodies are checked against the contract schemas
 *           |  (packages/contracts/src/mcp.ts); McpService does the
 *           |  work and applies it at once. Servers in config/mcp.yaml
 *           |  are listed read-only, but their tools can be changed.
 *           |  /mcp/approvals lists each server's approved tool list
 *           |  (host and Claude Code's own) and approves a changed one
 *           |  once, by the fingerprint you were shown (guard.ts).
 *           |  /mcp/presets is the Add server catalogue (presets.ts).
 *  Note     |  TODO(phase-5): OAuth sign-in for remote servers from the
 *           |  app (the oauth flag in config/mcp.yaml is not used yet).
 * ------------------------------------------------------------------
 */

import {
  AddMcpPresetRequest,
  ApproveMcpToolsRequest,
  CreateMcpServerRequest,
  ImportDetectedMcpRequest,
  McpOtherApp,
  UpdateMcpServerRequest,
  UpdateMcpToolRequest,
  UpdateToolDemandRequest,
} from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import { ownerOf } from '../http/owner';
import { notFound } from '../obs/errors';
import { demandView, splitDemand, type ToolDemand } from '../tools/demand';
import type { ToolRegistry } from '../tools/registry';
import type { McpDetector } from './detect';
import type { McpToolGuard } from './guard';
import type { McpImport } from './import';
import type { McpOfferService } from './offer';
import type { McpPresets } from './presets';
import type { McpService } from './service';

export function toolRoutes(deps: {
  tools: ToolRegistry;
  servers: McpService;
  guard?: McpToolGuard;
  presets?: McpPresets;
  /** MC4, TD1: tools on demand. Without it every tool is listed as always on. */
  demand?: ToolDemand;
  /** EH1e: servers found in Codex, Copilot and Cursor, and "Use in NVX Ancile" for them. */
  detector?: McpDetector;
  importer?: McpImport;
  /** EH1e: servers an engine still has on after the offer. */
  offers?: McpOfferService;
}) {
  const r = new Hono<AppEnv>();
  const { servers } = deps;

  r.get('/tools', async (c) => {
    const all = deps.tools.list();
    const split = deps.demand
      ? splitDemand(
          all.filter((t) => t.notebookId == null),
          await deps.demand.config(),
        )
      : null;
    return c.json({
      items: all.map((t) => ({
        name: t.name,
        description: t.description,
        action: t.action,
        tier: t.tier,
        destructive: t.destructive,
        source: t.source,
        // MC4: found on demand (not in every request) or always on.
        mode: split?.onDemand.includes(t) ? 'on_demand' : 'always',
      })),
      next_cursor: null,
    });
  });

  // MC4, TD1: the cap, the pins and the connector lines. Under /mcp, so only the paired browser may change them.
  r.get('/mcp/demand', async (c) => {
    if (!deps.demand) throw notFound('Tools on demand');
    return c.json(await demandView(deps.tools, deps.demand));
  });

  r.put('/mcp/demand', async (c) => {
    if (!deps.demand) throw notFound('Tools on demand');
    await deps.demand.save(await body(c, UpdateToolDemandRequest));
    return c.json(await demandView(deps.tools, deps.demand));
  });

  // EH1e: servers found in other apps. Under /mcp, so only the paired browser reads or imports them.
  const appOf = (raw: string) => {
    const a = McpOtherApp.safeParse(raw);
    if (!a.success) throw notFound('That app');
    return a.data;
  };

  r.get('/mcp/detected', async (c) => {
    if (!deps.detector) throw notFound('Servers found in other apps');
    // Files only, unless asked: listing must not start Codex. ?status=1 asks Codex for its own report.
    return c.json({ items: await deps.detector.detectAll({ ask: c.req.query('status') === '1' }) });
  });

  r.get('/mcp/detected/:app/:name/preview', async (c) => {
    if (!deps.importer) throw notFound('Servers found in other apps');
    return c.json(
      await deps.importer.preview(appOf(c.req.param('app')), c.req.param('name'), c.req.query('ancile_name')),
    );
  });

  r.post('/mcp/detected/:app/:name/import', async (c) => {
    if (!deps.importer) throw notFound('Servers found in other apps');
    return c.json(
      await deps.importer.import(
        appOf(c.req.param('app')),
        c.req.param('name'),
        await body(c, ImportDetectedMcpRequest),
        ownerOf(c, 'A tool server can only be added by you.'),
      ),
      201,
    );
  });

  r.get('/mcp/offer/leaks', (c) => c.json({ items: deps.offers?.leaks() ?? [], next_cursor: null }));

  r.get('/mcp/servers', async (c) => c.json({ items: await servers.list(), next_cursor: null }));

  r.post('/mcp/servers', async (c) =>
    c.json(
      await servers.create(
        await body(c, CreateMcpServerRequest),
        undefined,
        ownerOf(c, 'A tool server can only be added by you.'),
      ),
      201,
    ),
  );

  // The Add server catalogue: GET lists presets with what is missing to run each; POST adds one
  // and answers with the server as it stands after its first connection attempt.
  r.get('/mcp/presets', async (c) =>
    c.json({ items: deps.presets ? await deps.presets.list() : [], next_cursor: null }),
  );

  r.post('/mcp/presets/:id/add', async (c) => {
    if (!deps.presets) throw notFound('That MCP preset');
    const req = await body(c, AddMcpPresetRequest);
    return c.json(
      await deps.presets.add(c.req.param('id'), req, ownerOf(c, 'A tool server can only be added by you.')),
      201,
    );
  });

  r.get('/mcp/servers/:id', async (c) => c.json(await servers.view(c.req.param('id'))));

  r.patch('/mcp/servers/:id', async (c) =>
    c.json(
      await servers.update(
        c.req.param('id'),
        await body(c, UpdateMcpServerRequest),
        ownerOf(c, 'A tool server can only be changed by you.'),
      ),
    ),
  );

  r.delete('/mcp/servers/:id', async (c) => {
    await servers.remove(c.req.param('id'), ownerOf(c, 'A tool server can only be removed by you.'));
    return c.body(null, 204);
  });

  r.post('/mcp/servers/:id/test', async (c) => c.json(await servers.test(c.req.param('id'))));

  r.get('/mcp/approvals', async (c) =>
    c.json({ items: deps.guard ? await deps.guard.list() : [], next_cursor: null }),
  );

  r.post('/mcp/approvals/:key/approve', async (c) => {
    const { fingerprint } = await body(c, ApproveMcpToolsRequest);
    if (!deps.guard) throw notFound('That MCP server');
    return c.json(await deps.guard.approve(c.req.param('key'), fingerprint));
  });

  r.patch('/mcp/servers/:id/tools/:tool', async (c) =>
    c.json(
      await servers.updateTool(c.req.param('id'), c.req.param('tool'), await body(c, UpdateMcpToolRequest)),
    ),
  );

  return r;
}
