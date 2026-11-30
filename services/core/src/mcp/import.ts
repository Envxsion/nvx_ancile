/**
 * ------------------------------------------------------------------
 *  Title    |  Use a server from another app in NVX Ancile
 *  Ref      |  EH1e · claudecode/mcp-manage.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  "Use in NVX Ancile" for a server found in Codex, GitHub
 *           |  Copilot or Cursor: copy how it starts into NVX Ancile's
 *           |  MCP list, so it runs in Ancile's host, behind the gate,
 *           |  and is offered to every model and engine. Nothing in
 *           |  the other app changes.
 *  How      |  `preview` shows what would be copied and which values
 *           |  are secret (names only). `import` needs `consent` when
 *           |  any value is secret: with it, the values move into the
 *           |  encrypted store through McpService.create and nowhere
 *           |  else; without it, nothing is read into the store and
 *           |  the call is refused (mcp.consent_needed). A value that
 *           |  looks secret and sits in the command line or the address
 *           |  is refused (it would be stored in plain text), as is an
 *           |  environment name the floor refuses. A copy records a
 *           |  hash of what it copied (settings key
 *           |  mcp.other_app_copies), so a later change is noticed.
 *  Note     |  Values are held in memory for the length of the call.
 *           |  Nothing here logs one, returns one, or puts one in an
 *           |  error: only names.
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import {
  AncileError,
  type ImportDetectedMcpRequest,
  type McpImportPreview,
  type McpOtherApp,
  type McpServerView,
} from '@nvx/contracts';
import { ancileNameOf } from '../claudecode/mcp-manage';
import { ANCILE_MCP_SERVER } from '../claudecode/permission-map';
import type { OwnerAction } from '../http/owner';
import { logFor } from '../obs/logger';
import { redactText } from '../obs/redact';
import type { SettingsStore } from '../settings';
import { type McpDetector, type RawServer, valueLooksSecret } from './detect';
import { envNameRefused, refusedEnvNames } from './env-floor';
import type { McpService } from './service';

const log = logFor('mcp-import');

/** { [NVX Ancile server name]: { app, name, hash } }. Hashes only. */
export const MCP_OTHER_COPIES_SETTING = 'mcp.other_app_copies';

type Copies = Record<string, { app: McpOtherApp; name: string; hash: string }>;

const notFound = (app: string, name: string) =>
  new AncileError({
    code: 'mcp.detected_not_found',
    title: `${name} is not in ${app}'s MCP list`,
    hint: 'It may have been removed or its folder is no longer trusted. Refresh the list and try again.',
    status: 404,
    errorClass: 'permanent',
  });

const notCopyable = (name: string, why: string) =>
  new AncileError({
    code: 'mcp.not_copyable',
    title: `${name} cannot be copied to NVX Ancile`,
    hint: why,
    status: 409,
    errorClass: 'permanent',
  });

const consentNeeded = (keys: string[]) =>
  new AncileError({
    code: 'mcp.consent_needed',
    title: `Copying this server moves ${keys.length === 1 ? 'a secret' : 'secrets'} (${keys.join(', ')}) into NVX Ancile`,
    hint: 'Tick the box that says you agree, then copy again. The values are stored encrypted and never shown again.',
    status: 409,
    errorClass: 'permanent',
    context: { secret_keys: keys },
  });

const secretInPlace = (where: string) =>
  new AncileError({
    code: 'mcp.secret_in_config',
    title: `A secret sits in the ${where}, where it would be stored in plain text`,
    hint: 'Move it into an environment variable or a header in the other app, then copy again.',
    status: 409,
    errorClass: 'permanent',
  });

const differs = (name: string) =>
  new AncileError({
    code: 'mcp.name_taken',
    title: `NVX Ancile already has a different server called ${name}`,
    hint: 'Choose another name for the copy, or update the one you have to match.',
    status: 409,
    errorClass: 'permanent',
  });

export interface McpImportDeps {
  detector: Pick<McpDetector, 'readServer'>;
  servers: Pick<McpService, 'list' | 'create' | 'update'>;
  settings: SettingsStore;
}

interface Built {
  raw: RawServer;
  plain: Record<string, string>;
  secrets: { key: string; value: string }[];
  hash: string;
}

export class McpImport {
  constructor(private readonly deps: McpImportDeps) {}

  private async copies(): Promise<Copies> {
    return (await this.deps.settings.get<Copies>(MCP_OTHER_COPIES_SETTING)) ?? {};
  }

  /** `<app>:<name>` for every server already copied. */
  async importedSet(): Promise<Set<string>> {
    return new Set(Object.values(await this.copies()).map((c) => `${c.app}:${c.name}`));
  }

  private async build(app: McpOtherApp, name: string): Promise<Built> {
    if (name === ANCILE_MCP_SERVER) throw notCopyable(name, 'That is NVX Ancile’s own server.');
    const raw = await this.deps.detector.readServer(app, name);
    if (!raw) throw notFound(app, name);
    if (raw.oauth)
      throw notCopyable(
        name,
        'It signs in through its own app (OAuth), which NVX Ancile cannot do for another app’s server yet. Add it with an access token in Add server.',
      );
    const plain: Record<string, string> = {};
    const secrets: { key: string; value: string }[] = [];
    for (const [k, v] of Object.entries(raw.transport === 'stdio' ? raw.env : raw.headers)) {
      if (!v) continue;
      if (valueLooksSecret(k, v)) secrets.push({ key: k, value: v });
      else plain[k] = v;
    }
    const hash = createHash('sha256')
      .update(
        JSON.stringify([
          raw.transport,
          raw.command,
          raw.args,
          raw.url,
          Object.entries(raw.env).sort(),
          Object.entries(raw.headers).sort(),
        ]),
      )
      .digest('hex');
    return { raw, plain, secrets, hash };
  }

  private static same(b: Built, s: McpServerView): boolean {
    const keys = (xs: { key: string }[]) =>
      xs
        .map((x) => x.key)
        .sort()
        .join('\n');
    const plainSame =
      JSON.stringify(Object.entries(b.plain).sort()) ===
      JSON.stringify(Object.entries(b.raw.transport === 'stdio' ? s.env : s.headers).sort());
    return (
      b.raw.transport === s.transport &&
      b.raw.command === s.command &&
      JSON.stringify(b.raw.args) === JSON.stringify(s.args) &&
      b.raw.url === s.url &&
      plainSame &&
      keys(b.secrets) === keys(s.secrets)
    );
  }

  async preview(app: McpOtherApp, name: string, ancileName?: string): Promise<McpImportPreview> {
    const b = await this.build(app, name);
    const ancile = ancileName ?? ancileNameOf(name);
    const have = (await this.deps.servers.list()).find((s) => s.name === ancile);
    const refused =
      b.raw.transport === 'stdio'
        ? refusedEnvNames(Object.keys(b.raw.env)).map((n) => ({
            name: n,
            reason: envNameRefused(n).hint ?? '',
          }))
        : [];
    return {
      app,
      name,
      ancile_name: ancile,
      transport: b.raw.transport,
      command: b.raw.command,
      args: b.raw.args,
      url: b.raw.url,
      plain: b.plain,
      secret_keys: b.secrets.map((s) => s.key),
      existing: !have ? 'none' : McpImport.same(b, have) ? 'same' : 'different',
      refused,
    };
  }

  async import(
    app: McpOtherApp,
    name: string,
    req: ImportDetectedMcpRequest,
    owner: OwnerAction,
  ): Promise<McpServerView> {
    const b = await this.build(app, name);
    if (b.raw.transport === 'stdio') {
      const [first] = refusedEnvNames(Object.keys(b.raw.env));
      if (first) throw envNameRefused(first);
    }
    // Consent first: nothing moves into the encrypted store without it.
    if (b.secrets.length && !req.consent) throw consentNeeded(b.secrets.map((s) => s.key));
    // A secret in the command line or the address would be stored and shown in plain text.
    if (b.raw.args.some((a) => redactText(a) !== a)) throw secretInPlace('arguments');
    if (
      b.raw.url &&
      (redactText(b.raw.url) !== b.raw.url || /[?&][^=]*(token|key|secret|auth)[^=]*=/i.test(b.raw.url))
    )
      throw secretInPlace('address');

    const ancile = req.ancile_name ?? ancileNameOf(name);
    const have = (await this.deps.servers.list()).find((s) => s.name === ancile);
    let view: McpServerView;
    if (have) {
      if (McpImport.same(b, have) && !req.update) return have;
      if (!req.update || have.source !== 'app') throw differs(ancile);
      view = await this.deps.servers.update(
        have.id,
        {
          ...(b.raw.transport === 'stdio'
            ? { command: b.raw.command as string, args: b.raw.args, env: b.plain }
            : { url: b.raw.url as string, headers: b.plain }),
          secrets: b.secrets,
        },
        owner,
      );
    } else {
      const base = { name: ancile, enabled: true, secrets: b.secrets };
      view = await this.deps.servers.create(
        b.raw.transport === 'stdio'
          ? { ...base, transport: 'stdio', command: b.raw.command as string, args: b.raw.args, env: b.plain }
          : { ...base, transport: b.raw.transport, url: b.raw.url as string, headers: b.plain },
        { wait: true },
        owner,
      );
    }
    await this.deps.settings.set(MCP_OTHER_COPIES_SETTING, {
      ...(await this.copies()),
      [ancile]: { app, name, hash: b.hash },
    });
    log.info(
      { app, from: name, server: ancile, secrets: b.secrets.length },
      'copied an MCP server from another app',
    );
    return view;
  }
}
