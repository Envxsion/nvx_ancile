/**
 * ------------------------------------------------------------------
 *  Title    |  Private-notebook permissions
 *  Ref      |  DESIGN.md D29 · docs/privacy.md · docs/scopes.md
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Everything that could take work off this machine, in one
 *           |  list, and whether a private notebook may use it. One
 *           |  schema for Settings → Private notebooks, its two routes
 *           |  and the single helper every feature asks (core/privacy).
 *  How      |  PrivacyPolicy holds the capabilities a person may switch
 *           |  on for private notebooks; each is { allowed_in_private }
 *           |  and off by default. LOCKED_CAPABILITIES are the floors
 *           |  scopes already enforce (cloud models, Claude Code, the
 *           |  web, off-machine Auto reviewers): shown, never switchable.
 *  Note     |  Nothing here changes a notebook that is not private. A
 *           |  model or node on this machine, or the person's own GPU
 *           |  node, counts as private (ModelConfig.runs_on).
 * ------------------------------------------------------------------
 */
import { z } from 'zod';

/** What a person can switch on for private notebooks. */
export const SWITCHABLE_CAPABILITIES = [
  'decisions_off_machine',
  'passive_memory',
  'verdict_cache_global',
  'factcheck_web',
  /** IL1: a private notebook's learned records (counts only) may join the shared ones. */
  'signals_shared',
] as const;

/** Floors that scopes enforce today: listed here so everything is in one place, but never switchable. */
export const LOCKED_CAPABILITIES = [
  'cloud_models',
  'claude_code',
  'web',
  'auto_reviewer_off_machine',
] as const;

export const PrivacyCapability = z.enum([...SWITCHABLE_CAPABILITIES, ...LOCKED_CAPABILITIES]);
export type PrivacyCapability = z.infer<typeof PrivacyCapability>;
export type SwitchableCapability = (typeof SWITCHABLE_CAPABILITIES)[number];
export type LockedCapability = (typeof LOCKED_CAPABILITIES)[number];

const Entry = z
  .object({ allowed_in_private: z.boolean().default(false) })
  .default({ allowed_in_private: false });

/** Off in a private notebook unless the person turns it on. Each key parses to a complete object. */
export const PrivacyPolicy = z.object({
  /** Hosted decision models (Jev, Clef, Clef-flash in the cloud) choosing routes and checks. */
  decisions_off_machine: Entry,
  /** Learning from things said in passing. */
  passive_memory: Entry,
  /** Sharing fact-check verdicts across notebooks. */
  verdict_cache_global: Entry,
  /** Looking up the text of a claim on the web when a fact-check's sources do not cover it. */
  factcheck_web: Entry,
  /** Sharing what NVX Ancile learns (counts and scores, never text) with your other notebooks (IL1). */
  signals_shared: Entry,
});
export type PrivacyPolicy = z.infer<typeof PrivacyPolicy>;

export const DEFAULT_PRIVACY_POLICY: PrivacyPolicy = PrivacyPolicy.parse({});

/** PUT /privacy/policy: the capabilities to change; others stay as they are. */
export const PutPrivacyPolicyRequest = z.object({
  policy: z
    .object({
      decisions_off_machine: z.object({ allowed_in_private: z.boolean() }).optional(),
      passive_memory: z.object({ allowed_in_private: z.boolean() }).optional(),
      verdict_cache_global: z.object({ allowed_in_private: z.boolean() }).optional(),
      factcheck_web: z.object({ allowed_in_private: z.boolean() }).optional(),
      signals_shared: z.object({ allowed_in_private: z.boolean() }).optional(),
    })
    .passthrough(),
});
export type PutPrivacyPolicyRequest = z.infer<typeof PutPrivacyPolicyRequest>;

/** One row of Settings → Private notebooks. */
export const PrivacyRow = z.object({
  id: PrivacyCapability,
  label: z.string(),
  /** One line. */
  description: z.string(),
  /** Behind the help mark. */
  detail: z.string(),
  allowed_in_private: z.boolean(),
  /** A floor: shown, not switchable. */
  locked: z.boolean(),
  /** A model on this machine or the person's own node could serve this, so it runs there even when off. */
  local_available: z.boolean(),
});
export type PrivacyRow = z.infer<typeof PrivacyRow>;

export const PrivacySettings = z.object({
  policy: PrivacyPolicy,
  rows: z.array(PrivacyRow),
});
export type PrivacySettings = z.infer<typeof PrivacySettings>;

/** One tool server in GET /privacy/mcp/:notebookId. */
export const PrivateMcpServer = z.object({
  name: z.string(),
  /** Not on this computer: off in a private notebook unless allowed here. */
  remote: z.boolean(),
  /** Allowed for this notebook. Only a remote server needs it. */
  allowed: z.boolean(),
});
export type PrivateMcpServer = z.infer<typeof PrivateMcpServer>;

/** GET and PUT /privacy/mcp/:notebookId: the notebook's tool servers and which away from this computer it allows. */
export const PrivateMcpView = z.object({ servers: z.array(PrivateMcpServer) });
export type PrivateMcpView = z.infer<typeof PrivateMcpView>;

/** PUT /privacy/mcp/:notebookId: the remote servers allowed in this private notebook (replaces the list). */
export const PutPrivateMcpRequest = z.object({ allowed: z.array(z.string().min(1).max(64)).max(100) });
export type PutPrivateMcpRequest = z.infer<typeof PutPrivateMcpRequest>;
