/**
 * ------------------------------------------------------------------
 *  Title    |  Configuration loader
 *  Ref      |  DESIGN.md §12, config/*.yaml · security review 16 Nov,
 *           |  A13
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Read every file in config/, validate it against the
 *           |  contracts, and report problems as file → key → message
 *           |  so a person editing YAML by hand is told exactly where.
 *  How      |  Missing optional files fall back to defaults; missing
 *           |  required ones (models, routing) are errors. The policy
 *           |  files fail closed: no `policies/` folder or no
 *           |  `base.cedar` stops Core with `config.policies_missing`,
 *           |  never a silent fall-back to the built-in rules. When the
 *           |  folder carries a manifest (`policies/manifest.json`, the
 *           |  desktop bundle writes it), every policy file's SHA-256
 *           |  must match it, or Core stops with
 *           |  `config.policies_tampered`. The wizard writes the same
 *           |  files through writeConfig() (TODO(phase-2)).
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  AncileError,
  AutomationsFile,
  FactcheckFile,
  ImagesFile,
  isLineAlias,
  LocalModelsFile,
  lineOfAlias,
  McpFile,
  MemoryFile,
  ModelsFile,
  OpenRouterFile,
  PanelsFile,
  RetrievalFile,
  RoutingFile,
  ToolsFile,
} from '@nvx/contracts';
import { parse as parseYaml } from 'yaml';
import type { z } from 'zod';
import { lineOfModel } from '../models/watch/lines';

const FILES = {
  models: { file: 'models.yaml', schema: ModelsFile, required: true },
  routing: { file: 'routing.yaml', schema: RoutingFile, required: true },
  tools: { file: 'tools.yaml', schema: ToolsFile, required: false },
  memory: { file: 'memory.yaml', schema: MemoryFile, required: true },
  mcp: { file: 'mcp.yaml', schema: McpFile, required: false },
  panels: { file: 'panels.yaml', schema: PanelsFile, required: false },
  automations: { file: 'automations.yaml', schema: AutomationsFile, required: false },
  factcheck: { file: 'factcheck.yaml', schema: FactcheckFile, required: false },
  retrieval: { file: 'retrieval.yaml', schema: RetrievalFile, required: false },
  localModels: { file: 'local-models.yaml', schema: LocalModelsFile, required: false },
  images: { file: 'images.yaml', schema: ImagesFile, required: false },
  openrouter: { file: 'openrouter.yaml', schema: OpenRouterFile, required: false },
} as const;

type Files = typeof FILES;
export type AncileConfig = { [K in keyof Files]: z.infer<Files[K]['schema']> | null } & {
  policies: Record<string, string>;
};

export interface ConfigProblem {
  file: string;
  key: string;
  message: string;
}

/** The one policy file Core cannot run without: the base rules every preset builds on. */
export const BASE_POLICY = 'base.cedar';
/** The manifest the desktop bundle writes beside the policy files: `{ "sha256": { "<file>": "<hex>" } }`. */
export const POLICY_MANIFEST = 'manifest.json';

const HINTS = {
  'config.invalid':
    'Open the file and key named above. Settings → Models rewrites these files for you, or restore them from git.',
  'config.policies_missing':
    "Restore the policies folder (base.cedar and the preset files) from the installer or the repository's config/policies, then start NVX Ancile again. It does not run without its own rules.",
  'config.policies_tampered':
    'A policy file differs from the one that was installed. If you changed it on purpose, delete policies/manifest.json; otherwise reinstall NVX Ancile and check this computer.',
} as const;
export type ConfigErrorCode = keyof typeof HINTS;

const TITLES: Record<ConfigErrorCode, string> = {
  'config.invalid': 'Configuration is not valid',
  'config.policies_missing': "NVX Ancile's policy files are missing",
  'config.policies_tampered': "NVX Ancile's policy files have been changed",
};

/** A configuration problem a person has to fix: an AncileError with the file → key → message list as detail. */
export class ConfigError extends AncileError {
  constructor(
    readonly problems: ConfigProblem[],
    code: ConfigErrorCode = 'config.invalid',
  ) {
    super({
      code,
      title: `${TITLES[code]}:`,
      hint: HINTS[code],
      status: 500,
      errorClass: 'permanent',
      detail: problems.map((p) => `  ${p.file} → ${p.key}: ${p.message}`).join('\n'),
    });
    this.name = 'ConfigError';
  }
}

async function readIfExists(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/** The manifest's shape: file name → SHA-256 of its text, exactly as `bundle.mjs` writes it. */
export function policyManifest(files: Record<string, string>): { sha256: Record<string, string> } {
  const out: Record<string, string> = {};
  for (const f of Object.keys(files).sort()) out[f] = sha256(files[f] ?? '');
  return { sha256: out };
}

/**
 * The policy files, fail closed: the folder and `base.cedar` must exist, and when a manifest is present every
 * file in it must match and no policy file may be absent or unlisted.
 */
export async function loadPolicies(dir: string): Promise<Record<string, string>> {
  const folder = join(dir, 'policies');
  let names: string[];
  try {
    names = await readdir(folder);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    throw new ConfigError(
      [{ file: 'policies/', key: '(folder)', message: `missing from ${dir}` }],
      'config.policies_missing',
    );
  }
  const policies: Record<string, string> = {};
  for (const f of names.filter((n) => n.endsWith('.cedar')).sort())
    policies[f] = await readFile(join(folder, f), 'utf8');
  if (!(BASE_POLICY in policies))
    throw new ConfigError(
      [{ file: `policies/${BASE_POLICY}`, key: '(file)', message: `missing from ${folder}` }],
      'config.policies_missing',
    );
  const manifestText = await readIfExists(join(folder, POLICY_MANIFEST));
  if (manifestText !== null) {
    let expected: Record<string, string>;
    try {
      const parsed = JSON.parse(manifestText) as { sha256?: unknown };
      if (!parsed.sha256 || typeof parsed.sha256 !== 'object') throw new Error('no sha256 map');
      expected = parsed.sha256 as Record<string, string>;
    } catch (err) {
      throw new ConfigError(
        [{ file: `policies/${POLICY_MANIFEST}`, key: '(json)', message: (err as Error).message }],
        'config.policies_tampered',
      );
    }
    const problems: ConfigProblem[] = [];
    for (const [f, hash] of Object.entries(expected)) {
      if (!(f in policies))
        problems.push({
          file: `policies/${f}`,
          key: '(file)',
          message: 'listed in the manifest but missing',
        });
      else if (sha256(policies[f] ?? '') !== hash)
        problems.push({ file: `policies/${f}`, key: '(sha256)', message: 'differs from the installed file' });
    }
    for (const f of Object.keys(policies))
      if (!(f in expected))
        problems.push({ file: `policies/${f}`, key: '(file)', message: 'not in the manifest' });
    if (problems.length) throw new ConfigError(problems, 'config.policies_tampered');
  }
  return policies;
}

export async function loadConfig(dir: string): Promise<AncileConfig> {
  const problems: ConfigProblem[] = [];
  const out: Record<string, unknown> = {};

  for (const [name, spec] of Object.entries(FILES)) {
    const text = await readIfExists(join(dir, spec.file));
    if (text === null) {
      if (spec.required)
        problems.push({
          file: spec.file,
          key: '(file)',
          message: `missing from ${dir}; run onboarding or copy it from the repository's config/`,
        });
      out[name] = null;
      continue;
    }
    let raw: unknown;
    try {
      raw = parseYaml(text);
    } catch (err) {
      problems.push({
        file: spec.file,
        key: '(yaml)',
        message: (err as Error).message.split('\n')[0] ?? 'invalid YAML',
      });
      out[name] = null;
      continue;
    }
    const parsed = (spec.schema as z.ZodTypeAny).safeParse(raw);
    if (!parsed.success) {
      for (const i of parsed.error.issues)
        problems.push({ file: spec.file, key: i.path.join('.') || '(root)', message: i.message });
      out[name] = null;
    } else out[name] = parsed.data;
  }

  // GH1b (A13): the policy files fail closed. Their problems are listed with the others; their code wins.
  let policies: Record<string, string> = {};
  let code: ConfigErrorCode = 'config.invalid';
  try {
    policies = await loadPolicies(dir);
  } catch (err) {
    if (!(err instanceof ConfigError)) throw err;
    problems.push(...err.problems);
    code = err.code as ConfigErrorCode;
  }

  // Cross-file checks: routing may only name models that exist.
  const models = out.models as z.infer<typeof ModelsFile> | null;
  const routing = out.routing as z.infer<typeof RoutingFile> | null;
  if (models && routing) {
    const known = new Set(models.models.map((m) => m.id));
    // `<provider>/<line>:latest` is fine when a model in models.yaml belongs to that line (MD4).
    const lines = new Set(
      models.models.flatMap((m) => {
        const l = lineOfModel(m);
        return l ? [l.line_id] : [];
      }),
    );
    for (const [tc, spec] of Object.entries(routing.task_classes)) {
      const ids = Array.isArray(spec) ? spec : spec.chain;
      for (const id of ids) {
        if (!known.has(id) && !id.startsWith('local/') && !(isLineAlias(id) && lines.has(lineOfAlias(id)))) {
          problems.push({
            file: 'routing.yaml',
            key: `task_classes.${tc}`,
            message: isLineAlias(id)
              ? `"${id}" points at a line that no model in models.yaml belongs to`
              : `"${id}" is not defined in models.yaml`,
          });
        }
      }
    }
  }

  if (problems.length) throw new ConfigError(problems, code);
  return { ...(out as Omit<AncileConfig, 'policies'>), policies };
}
