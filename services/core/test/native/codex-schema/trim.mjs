// EH1d: cut the part of Codex's app-server JSON Schema that NVX Ancile speaks out of the schema files OpenAI
// generates from its Rust types (openai/codex, codex-rs/app-server-protocol/schema/json, Apache-2.0), so the pinned
// contract stays small. Run it again on each pin bump, against the files at the new tag:
//
//   node trim.mjs <folder with the fetched files> <tag>
//
// The folder holds codex_app_server_protocol.v2.schemas.json, ServerRequest.json and the four approval response
// files. The result is written beside this script: app-server.v2.subset.json (definitions, plus which definition
// each method's params or result is) and pin.json (the tag, the day and each source file's sha256).
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [src, tag] = process.argv.slice(2);
if (!src || !tag) throw new Error('usage: node trim.mjs <folder> <tag>');
const here = dirname(fileURLToPath(import.meta.url));
const files = {
  v2: 'codex_app_server_protocol.v2.schemas.json',
  serverRequest: 'ServerRequest.json',
  commandResponse: 'CommandExecutionRequestApprovalResponse.json',
  fileChangeResponse: 'FileChangeRequestApprovalResponse.json',
  elicitationResponse: 'McpServerElicitationRequestResponse.json',
  permissionsResponse: 'PermissionsRequestApprovalResponse.json',
};
const raw = {};
const sha = {};
for (const [k, f] of Object.entries(files)) {
  const text = await readFile(join(src, f), 'utf8');
  raw[k] = JSON.parse(text);
  sha[f] = createHash('sha256').update(text).digest('hex');
}

// What NVX Ancile sends, what it reads back, what it is told and what it is asked.
const CLIENT = [
  'initialize',
  'thread/start',
  'thread/resume',
  'turn/start',
  'turn/interrupt',
  'account/read',
  'account/rateLimits/read',
  'account/usage/read',
  'account/login/start',
  'model/list',
  'hooks/list',
  'windowsSandbox/readiness',
  'mcpServerStatus/list',
];
const RESULTS = {
  'thread/start': 'ThreadStartResponse',
  'thread/resume': 'ThreadResumeResponse',
  'turn/start': 'TurnStartResponse',
  'account/read': 'GetAccountResponse',
  'account/rateLimits/read': 'GetAccountRateLimitsResponse',
  'account/usage/read': 'GetAccountTokenUsageResponse',
  'account/login/start': 'LoginAccountResponse',
  'model/list': 'ModelListResponse',
  'hooks/list': 'HooksListResponse',
  'windowsSandbox/readiness': 'WindowsSandboxReadinessResponse',
  'mcpServerStatus/list': 'ListMcpServerStatusResponse',
};
const NOTIFICATIONS = [
  'error',
  'thread/tokenUsage/updated',
  'turn/started',
  'turn/completed',
  'turn/plan/updated',
  'item/started',
  'item/completed',
  'item/agentMessage/delta',
  'item/commandExecution/outputDelta',
  'item/reasoning/summaryTextDelta',
  'item/reasoning/textDelta',
  'item/autoApprovalReview/started',
  'item/autoApprovalReview/completed',
  'serverRequest/resolved',
  'account/updated',
  'account/rateLimits/updated',
  'account/login/completed',
  'warning',
];
const SERVER = [
  'item/commandExecution/requestApproval',
  'item/fileChange/requestApproval',
  'item/permissions/requestApproval',
  'mcpServer/elicitation/request',
];
const ANSWERS = {
  'item/commandExecution/requestApproval': ['commandResponse', 'CommandExecutionRequestApprovalResponse'],
  'item/fileChange/requestApproval': ['fileChangeResponse', 'FileChangeRequestApprovalResponse'],
  'item/permissions/requestApproval': ['permissionsResponse', 'PermissionsRequestApprovalResponse'],
  'mcpServer/elicitation/request': ['elicitationResponse', 'McpServerElicitationRequestResponse'],
};

const v2 = raw.v2.definitions;
const defs = {};
const refsIn = (node, out) => {
  if (Array.isArray(node)) for (const x of node) refsIn(x, out);
  else if (node && typeof node === 'object')
    for (const [k, x] of Object.entries(node)) {
      if (k === '$ref' && typeof x === 'string' && x.startsWith('#/definitions/')) out.add(x.slice(14));
      else refsIn(x, out);
    }
};
const keep = (name, pool) => {
  if (defs[name]) return;
  const d = pool[name] ?? v2[name];
  if (!d) throw new Error(`no definition ${name}`);
  const { $schema: _drop, definitions: inner, ...rest } = d;
  defs[name] = rest;
  const more = new Set();
  refsIn(rest, more);
  for (const r of more) keep(r, inner ?? pool);
};
const branchOf = (oneOf, method) =>
  oneOf.find((b) => b.properties?.method?.enum?.[0] === method)?.properties?.params ?? null;
const paramsDef = (schema, pool, method, prefix) => {
  const p = branchOf(schema, method);
  if (!p) throw new Error(`no ${prefix} method ${method}`);
  const name = `${prefix}:${method}`;
  defs[name] = p;
  const more = new Set();
  refsIn(p, more);
  for (const r of more) keep(r, pool);
  return name;
};

const methods = { client: {}, results: {}, notifications: {}, server: {}, answers: {} };
for (const m of CLIENT) methods.client[m] = paramsDef(v2.ClientRequest.oneOf, v2, m, 'params');
for (const [m, d] of Object.entries(RESULTS)) {
  keep(d, v2);
  methods.results[m] = d;
}
for (const m of NOTIFICATIONS)
  methods.notifications[m] = paramsDef(v2.ServerNotification.oneOf, v2, m, 'note');
const sr = raw.serverRequest;
for (const m of SERVER) methods.server[m] = paramsDef(sr.oneOf, sr.definitions, m, 'asks');
for (const [m, [file, title]] of Object.entries(ANSWERS)) {
  const s = raw[file];
  const { $schema: _drop, definitions: inner, ...rest } = s;
  defs[title] = rest;
  const more = new Set();
  refsIn(rest, more);
  for (const r of more) keep(r, inner ?? {});
  methods.answers[m] = title;
}

const subset = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  $comment: `Cut from openai/codex ${tag}, codex-rs/app-server-protocol/schema/json (Apache-2.0, Copyright 2025 OpenAI) by trim.mjs. Do not edit by hand.`,
  methods,
  definitions: Object.fromEntries(Object.entries(defs).sort(([a], [b]) => a.localeCompare(b))),
};
await writeFile(join(here, 'app-server.v2.subset.json'), `${JSON.stringify(subset, null, 1)}\n`);
await writeFile(
  join(here, 'pin.json'),
  `${JSON.stringify(
    {
      repository: 'https://github.com/openai/codex',
      tag,
      path: 'codex-rs/app-server-protocol/schema/json',
      licence: 'Apache-2.0',
      read_on: new Date().toISOString().slice(0, 10),
      sha256: sha,
    },
    null,
    2,
  )}\n`,
);
console.log(Object.keys(defs).length, 'definitions');
