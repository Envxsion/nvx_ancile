/**
 * ------------------------------------------------------------------
 *  Title    |  The MCP endpoint of the in-memory Core with operations
 *           |  on
 *  Ref      |  LF1 · moved out of harness.ts unchanged
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Offer the MCP server over one notebook (Pumps) and one
 *           |  search result, so a test can call it as an outside app
 *           |  would.
 *  How      |  opsMcp is given the stores of MCP clients and
 *           |  permissions and the gate; the answers it gives are
 *           |  fixed.
 *  Note     |  The search answers with one passage of the P-300 sheet,
 *           |  whatever it is asked.
 * ------------------------------------------------------------------
 */

import { type MemoryMcpClientStore, mcpEndpoint } from '../../src/mcp/server';
import type { Gate } from '../../src/permissions/gate';
import type { MemoryPermissionStore } from '../../src/permissions/store';
import { USER_ID, WORKSPACE_ID } from './harness-consts';

export function opsMcp(d: { mcpClients: MemoryMcpClientStore; gate: Gate; perms: MemoryPermissionStore }) {
  const { mcpClients, gate, perms } = d;
  return mcpEndpoint({
    clients: mcpClients,
    gate,
    permissions: perms,
    userId: USER_ID,
    workspaceId: WORKSPACE_ID,
    version: 'test',
    notebooks: async () => [{ id: 'nbk_pumps', title: 'Pumps', description: null }],
    search: async ({ query }) => ({
      hits: [
        {
          kind: 'chunk',
          chunk_id: 'chk_1',
          source_id: 'src_1',
          source_title: 'P-300 sheet',
          text: `The P-300 pump moves 42 litres a minute. (${query})`,
          heading_path: [],
          page: 2,
          char_start: 0,
          char_end: 40,
          score: 1,
          rerank_score: null,
          ranks: { vector: 1, text: 1 },
        },
      ],
      mode: 'hybrid',
      embedder: 'test',
      ms: 1,
    }),
  });
}
