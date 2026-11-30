/**
 * ------------------------------------------------------------------
 *  Title    |  MCP stdio bridge
 *  Ref      |  DESIGN.md §4.4 · GH1g item 9 (B14)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  For MCP clients that can only start a command: speaks
 *           |  JSON-RPC on stdin/stdout and forwards each message to
 *           |  NVX Ancile's /mcp endpoint with your token.
 *  How      |  pnpm --filter @nvx/ancile-core exec tsx src/mcp/stdio.ts
 *           |  with ANCILE_MCP_URL (default http://127.0.0.1:7700/mcp)
 *           |  and ANCILE_MCP_TOKEN set; ANCILE_MCP_TIMEOUT_S (default
 *           |  60) is how long to wait for an answer. Notifications get
 *           |  no reply, as the protocol says; everything else gets
 *           |  exactly one answer or one JSON-RPC error (stdioBridge.ts
 *           |  holds the rules and the tests).
 * ------------------------------------------------------------------
 */

import { createInterface } from 'node:readline';
import { DEFAULT_BRIDGE_TIMEOUT_MS, StdioBridge } from './stdioBridge';

const url = process.env.ANCILE_MCP_URL ?? 'http://127.0.0.1:7700/mcp';
const token = process.env.ANCILE_MCP_TOKEN;

if (!token) {
  process.stderr.write(
    'Set ANCILE_MCP_TOKEN to the token from NVX Ancile → Settings → Extensions and automations.\n',
  );
  process.exit(78);
}

const seconds = Number(process.env.ANCILE_MCP_TIMEOUT_S);
const bridge = new StdioBridge({
  url,
  token,
  timeoutMs: Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : DEFAULT_BRIDGE_TIMEOUT_MS,
});

const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  void bridge.handle(line).then((out) => {
    for (const l of out) process.stdout.write(`${l}\n`);
  });
});
