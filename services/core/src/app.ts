/**
 * ------------------------------------------------------------------
 *  Title    |  The Core HTTP app
 *  Ref      |  DESIGN.md §4
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Mount everything on one origin:
 *           |    /health, /ready         liveness and readiness
 *           |    /api/v1/*               the Cockpit's API (REST + SSE)
 *           |    /internal/v1/*          service-to-service (token)
 *           |    /mcp, /mcp/lab          MCP for apps, and for the lab
 *           |    /mcp/claude             MCP for live Claude Code sessions
 *           |    /mcp/engine/<engine>    the same for Codex and ACP engines (EH1e)
 *           |    /*                      the built Cockpit, SPA fallback
 *  How      |  createApp() takes its dependencies, so tests build an
 *           |  app with fakes and no network. /api/v1 sits behind the
 *           |  request guard (http/guard.ts: only the owner, with the
 *           |  install key or a paired browser, and no other site
 *           |  driving the browser) and a 25 MB body limit (200 MB for
 *           |  a file added as a source). The guard's credentials are a
 *           |  required dependency (localAuth): there is no app without
 *           |  them.
 * ------------------------------------------------------------------
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import { AncileError, type license, type RunEvent, type SystemHealth } from '@nvx/contracts';
import { Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { z } from 'zod';
import type { MessageBus } from './events/bus';
import { type WindowStreamOptions, WindowStreams, windowRoutes } from './events/window';
import type { ServiceState } from './health/supervisor';
import { cockpitPageHeaders } from './http/csp';
import { cockpitOrigins, requestGuard } from './http/guard';
import { type HostKind, type HostPolicy, hostGate } from './http/hosts';
import type { LocalAuth, Presented } from './http/localAuth';
import { type NonceStore, nonceGuard } from './http/nonce';
import type { OwnerAction } from './http/owner';
import { pairingRoutes } from './http/pairing';
import { lastEventId, sseStream } from './http/sse';
import { mountPlanned } from './http/stubs';
import { type InternalDeps, internalRoutes } from './internal/openai';
import { errorHandler, notFound } from './obs/errors';
import { traceMiddleware } from './obs/tracing';
import { identityMiddleware } from './pro/routes';
import type { IdentityProvider, Principal } from './pro/types';
import type { RunStore } from './runs/engine';
import { type RunEventLog, replayThenTail } from './runs/events';
import type { ApiObservation } from './telemetry/collect';

export type AppEnv = {
  Variables: {
    traceId: string;
    principal?: Principal;
    presented?: Presented;
    /** SC3a: set only by the request guard, for a request that proved the paired browser (http/owner.ts). */
    owner?: OwnerAction;
    /** Which kind of name the request came in on (http/hosts.ts). Set by the host gate, the first thing every request meets. */
    hostKind?: HostKind;
  };
};

/**
 * Who may spend with the lab's key. The key goes to the agent engine, and a model call it makes names the lab
 * session it is working for (x-opencode-session-id, and for a subagent x-opencode-parent-session-id), so a call
 * can be tied to a lab run Core is following. A call that cannot is refused: whoever sent it did not get the key
 * from the engine's own work.
 */
export interface LabCallers {
  /** Does this call belong to a lab session Core is following, or one that ended a moment ago? */
  accepts(sessionId: string | undefined, parentId: string | undefined): boolean;
  /** A call that did not: write it down and tell the person. Never throws. */
  refused(sessionId: string | undefined): void;
}

export interface AppDeps {
  version: string;
  /**
   * Who may call /api/v1: the install key and the paired browser's session (http/localAuth.ts).
   * Required, not optional, so no caller of createApp can leave the Cockpit API open by leaving it out.
   */
  localAuth: LocalAuth;
  /**
   * The host names Core answers on (http/hosts.ts): any other Host is refused with 421 before a route runs, which
   * ends DNS rebinding, and a browser is kept off the names other apps share. Required for the same reason as
   * localAuth: no app without it.
   */
  hosts: HostPolicy;
  serviceToken: string;
  /** A narrower token (the lab's): model calls under /internal/v1/openai only. */
  gatewayToken?: string | undefined;
  /** Which lab sessions that token may spend for. Absent: none, since no lab is running to need it. */
  labCallers?: LabCallers;
  events: MessageBus;
  /** The window stream's merge window and hidden window, for tests; the defaults are one frame and one second. */
  windowStream?: WindowStreamOptions;
  runEvents: RunEventLog;
  /** Readiness: every check must pass before traffic is accepted. */
  ready: () => Promise<{ ok: boolean; checks: Record<string, boolean> }>;
  health: () => ServiceState[];
  /** Probe every service now instead of returning the last cached result. */
  checkHealthNow?: () => Promise<void>;
  license: () => z.infer<typeof license.LicenseStatus>;
  /** Built Cockpit to serve in production; omitted in dev (Vite serves it). */
  cockpitDist?: string;
  /** Built feature routes, mounted under /api/v1 ahead of the planned-route stubs. */
  routes?: Hono<AppEnv>[];
  /** The gateway behind /internal/v1/openai/* (other services' model calls). */
  internal?: InternalDeps;
  /** Lets a stream for a run that does not exist answer 404. */
  runs?: Pick<RunStore, 'get'>;
  /** Origins allowed to change things through /api/v1 (defaults: the Cockpit's). */
  allowedOrigins?: string[];
  /** Phase 5: the full health view (adapter, fixes, restarts), when the supervisor provides it. */
  systemHealth?: () => SystemHealth;
  /** Phase 5: NVX Ancile as an MCP server, at /mcp (bearer token, not the browser guard). */
  mcp?: (req: Request) => Promise<Response>;
  /** The hosted MCP tools, for the lab, at /mcp/lab (the lab's token, not the browser guard). */
  labMcp?: (req: Request) => Promise<Response>;
  /** Ancile's MCP server for live Claude Code sessions, at /mcp/claude (a per-thread token, not the browser guard). */
  claudeMcp?: (req: Request) => Promise<Response>;
  /** EH1e: the same server for Codex and ACP engines, at /mcp/engine/<engine> (a per-engine, per-thread token). */
  engineMcp?: (engine: string, req: Request) => Promise<Response>;
  /** Phase 5: more service-token routes under /internal/v1 (log ingest). */
  internalRoutes?: Hono<AppEnv>[];
  /** Phase 6: every /api/v1 request, answered (anonymous usage statistics). */
  observe?: (o: ApiObservation) => void;
  /** Who is asking (the one owner in the free build; Teams in Pro). Read per request. */
  identity?: () => IdentityProvider;
  /** HD1: where client nonces are kept. Absent: a nonce is ignored and a repeat does the work again. */
  nonces?: NonceStore;
  /**
   * Records changes to held settings from whichever route writes them (preferences/heldRoutes.ts). It runs after
   * the request guard, so it only ever sees a request the guard let through, and it never changes the answer.
   */
  heldSettings?: MiddlewareHandler<AppEnv>;
}

/** Largest JSON body /api/v1 accepts. */
export const MAX_BODY_BYTES = 25 * 1024 * 1024;
/** A chat export brought in on first run (CHAT_IMPORT_MAX_MB). */
export const MAX_CHAT_IMPORT_BYTES = 300 * 1024 * 1024 + 64 * 1024;
/** Files added as sources. */
export const MAX_UPLOAD_BYTES = 200 * 1024 * 1024 + 64 * 1024;

export function createApp(deps: AppDeps) {
  const app = new Hono<AppEnv>();
  app.use('*', traceMiddleware());
  app.onError(errorHandler);
  app.use('*', hostGate({ policy: deps.hosts, servesCockpit: deps.cockpitDist !== undefined }));

  app.get('/health', (c) => c.json({ ok: true, service: 'core', version: deps.version }));
  app.get('/ready', async (c) => {
    const r = await deps.ready();
    return c.json(r, r.ok ? 200 : 503);
  });

  const api = new Hono<AppEnv>();
  if (deps.observe) {
    const observe = deps.observe;
    api.use('*', async (c, next) => {
      const started = Date.now();
      await next();
      observe({
        method: c.req.method,
        path: c.req.path.replace(/^\/api\/v1/, ''),
        status: c.res.status,
        ms: Date.now() - started,
        ...(c.error && { error: c.error }),
        body: () => c.req.json(),
      });
    });
  }
  api.use('*', requestGuard({ origins: deps.allowedOrigins ?? cockpitOrigins(), auth: deps.localAuth }));
  api.route('/', pairingRoutes(deps.localAuth));
  if (deps.identity) api.use('*', identityMiddleware(deps.identity));
  // HD1: a request that starts something and names itself with a nonce is done once (http/nonce.ts).
  if (deps.nonces) api.use('*', nonceGuard(deps.nonces));
  const limit = (maxSize: number, what: string) =>
    bodyLimit({
      maxSize,
      onError: () => {
        throw new AncileError({
          code: 'request.too_large',
          title: 'That request is too large',
          hint: `Send less at once: the limit is ${what}.`,
          status: 413,
          errorClass: 'permanent',
        });
      },
    });
  const general = limit(MAX_BODY_BYTES, '25 MB');
  // A file added as a source may be large; nothing else may.
  const upload = limit(MAX_UPLOAD_BYTES, '200 MB per file');
  const chatExport = limit(MAX_CHAT_IMPORT_BYTES, '300 MB per file');
  api.use('*', (c, next) => {
    const multipart = (c.req.header('content-type') ?? '').startsWith('multipart/form-data');
    if (c.req.method === 'POST' && multipart && c.req.path.endsWith('/sources')) return upload(c, next);
    if (c.req.method === 'POST' && multipart && c.req.path.endsWith('/imports/chats'))
      return chatExport(c, next);
    return general(c, next);
  });
  if (deps.heldSettings) api.use('*', deps.heldSettings);

  api.get('/system/health', async (c) => {
    // ?fresh=1 probes live, inside this request's trace (the dashboard's
    // "Check now"); otherwise the supervisor's last result is returned.
    if (c.req.query('fresh') && deps.checkHealthNow) await deps.checkHealthNow();
    if (deps.systemHealth) return c.json(deps.systemHealth());
    return c.json({
      services: deps.health().map((s) => ({
        service: s.service,
        status: s.status,
        consecutive_failures: s.consecutiveFailures,
        last_ok_at: s.lastOkAt ? new Date(s.lastOkAt).toISOString() : null,
        last_error: s.lastError,
        needs_attention: s.attention,
      })),
    });
  });

  // The window stream: topics, merging, hidden mode, boot id (events/window.ts).
  api.route('/', windowRoutes(new WindowStreams(deps.events, deps.windowStream)));

  api.get('/runs/:id/stream', async (c) => {
    const id = c.req.param('id');
    if (deps.runs && !(await deps.runs.get(id))) throw notFound('That run');
    return sseStream<RunEvent>(c, (emit) => replayThenTail(deps.runEvents, id, lastEventId(c), emit));
  });

  api.get('/license', (c) => c.json(deps.license()));

  for (const r of deps.routes ?? []) api.route('/', r);
  mountPlanned(api);
  api.all('*', () => {
    throw notFound('That API route');
  });
  app.route('/api/v1', api);

  const internal = new Hono<AppEnv>();
  internal.use('*', async (c, next) => {
    const auth = c.req.header('authorization') ?? '';
    const service = sameSecret(auth, `Bearer ${deps.serviceToken}`);
    const gateway =
      !service &&
      !!deps.gatewayToken &&
      sameSecret(auth, `Bearer ${deps.gatewayToken}`) &&
      /^\/internal\/v1\/openai\//.test(c.req.path);
    if (!service && !gateway) {
      throw new AncileError({
        code: 'auth.service_token',
        title: 'This endpoint is for Ancile services only',
        hint: 'Check that ANCILE_SERVICE_TOKEN matches across services.',
        status: 401,
        errorClass: 'permanent',
      });
    }
    // The lab's key spends money, so a call that spends must name a lab session Core is following. Listing the
    // models spends nothing and needs no session.
    if (gateway && c.req.method !== 'GET') {
      const session = c.req.header('x-opencode-session-id');
      const parent = c.req.header('x-opencode-parent-session-id');
      if (!deps.labCallers?.accepts(session, parent)) {
        deps.labCallers?.refused(session);
        throw new AncileError({
          code: 'lab.unmatched_call',
          title: 'This call does not belong to a lab run',
          hint: 'The lab’s key only buys model calls for a lab run NVX Ancile is following. Nothing was spent.',
          status: 403,
          errorClass: 'permanent',
        });
      }
    }
    await next();
  });
  internal.route('/', internalRoutes(deps.internal));
  for (const r of deps.internalRoutes ?? []) internal.route('/', r);
  app.route('/internal/v1', internal);

  if (deps.mcp) {
    const handle = deps.mcp;
    app.all('/mcp', (c) => handle(c.req.raw));
  }
  if (deps.labMcp) {
    const handle = deps.labMcp;
    app.all('/mcp/lab', (c) => handle(c.req.raw));
  }
  if (deps.claudeMcp) {
    const handle = deps.claudeMcp;
    app.all('/mcp/claude', (c) => handle(c.req.raw));
  }
  if (deps.engineMcp) {
    const handle = deps.engineMcp;
    app.all('/mcp/engine/:engine', (c) => handle(c.req.param('engine'), c.req.raw));
  }

  if (deps.cockpitDist) {
    const dist = deps.cockpitDist;
    app.use('/assets/*', serveStatic({ root: dist }));
    app.use('/*', cockpitPageHeaders(), serveStatic({ root: dist }));
    app.get('*', async (c) => c.html(await readFile(join(dist, 'index.html'), 'utf8')));
  }

  return app;
}

/** Constant-time comparison of two secrets (hashed first, so lengths never leak). */
function sameSecret(a: string, b: string): boolean {
  const h = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(h(a), h(b));
}
