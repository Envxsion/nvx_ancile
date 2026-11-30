-- CM2: how a machine on your network is woken (wake-on-LAN) and stopped
-- (a command over SSH). The SSH key is never stored here: Core keeps it
-- encrypted and gives it to the Controller, which holds it in memory.

CREATE TABLE IF NOT EXISTS controller.node_wake (
  node_id    text PRIMARY KEY REFERENCES controller.nodes(id) ON DELETE CASCADE,
  mac        text,
  broadcast  text,
  ssh        jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);
