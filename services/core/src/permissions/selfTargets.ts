/**
 * ------------------------------------------------------------------
 *  Title    |  Self targets from the environment
 *  Ref      |  DESIGN.md §5.3, §5.8 · docs/permissions.md (Floors in
 *           |  every preset) · security review 16 Nov, A12 and A13
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Everything NVX Ancile itself listens on or keeps is a
 *           |  target no tool may reach or change: Core's and the
 *           |  Cockpit's ports, the Knowledge, Controller and agent
 *           |  engine services, the database, the origins the Cockpit
 *           |  is served from, and Ancile's own config and data
 *           |  folders. Read once from the environment at start, so
 *           |  main.ts holds one line.
 *  How      |  selfTargetsOf() turns the parsed environment into what
 *           |  configureSelfTargets (selfguard.ts) takes. A service
 *           |  address on this machine adds its port; one on another
 *           |  host adds host and port as an origin; the database URL
 *           |  does the same (its default port is 5432).
 * ------------------------------------------------------------------
 */

import { resolve } from 'node:path';
import { cockpitOrigins } from '../http/guard';
import type { SelfTargetInput } from './selfguard';

export interface SelfTargetEnv {
  ANCILE_PORT: number;
  COCKPIT_PORT: number;
  ANCILE_PUBLIC_URL: string;
  ANCILE_ALLOWED_ORIGINS: string[];
  KNOWLEDGE_URL?: string | undefined;
  CONTROLLER_URL?: string | undefined;
  AGENT_ENGINE_URL?: string | undefined;
  DATABASE_URL?: string | undefined;
  ANCILE_CONFIG_DIR: string;
  ANCILE_DATA_DIR: string;
}

/** What no tool may reach or change, from the environment Core booted with. */
export function selfTargetsOf(env: SelfTargetEnv): SelfTargetInput {
  return {
    ports: [env.ANCILE_PORT, env.COCKPIT_PORT],
    origins: cockpitOrigins(env.ANCILE_PUBLIC_URL, env.ANCILE_ALLOWED_ORIGINS),
    services: [env.KNOWLEDGE_URL, env.CONTROLLER_URL, env.AGENT_ENGINE_URL, env.DATABASE_URL].filter(
      (u): u is string => typeof u === 'string' && u.length > 0,
    ),
    folders: [resolve(env.ANCILE_CONFIG_DIR), resolve(env.ANCILE_DATA_DIR)],
    dataDir: resolve(env.ANCILE_DATA_DIR),
  };
}
