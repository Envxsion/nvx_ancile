-- XP7a (0.2.0): where a surface from outside came from. A2UI from a file a person opened, an MCP server's tool result or an
-- A2A agent is kept as a surface with source 'outside' and an origin: { from: 'file', name }, { from: 'mcp', server, tool }
-- or { from: 'a2a', agent }. A name only: never an address, a key or the content (that is the surface's spec).
-- A surface a model made (source 'model') or Ancile made (source 'ancile') has no origin.
alter table core.surfaces add column if not exists origin jsonb;
