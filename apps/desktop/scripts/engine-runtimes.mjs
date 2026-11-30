/**
 * ------------------------------------------------------------------
 *  Title    |  Engine runtimes stay out of the installer
 *  Ref      |  EH1f · services/core/src/engines/runtime-fetch.ts
 *  ID       |  desktop
 * ------------------------------------------------------------------
 *  Purpose  |  The installer ships no engine SDK runtime. Copilot's SDK
 *           |  (a small JS package) may ship; its per-platform runtime
 *           |  (@github/copilot-sdk-<platform>-<arch>, about 197 MB, an
 *           |  optional dependency of the SDK) never does: a person turns
 *           |  Copilot on and NVX Ancile fetches it into the data folder
 *           |  against a pinned hash.
 *  How      |  `pruneEngineRuntimes(nodeModules)` deletes every such
 *           |  package from Core's deployed node_modules (the flat copy
 *           |  `pnpm deploy` makes, or a nested pnpm store);
 *           |  `findEngineRuntimes` lists what is there, and bundle.mjs
 *           |  fails the build if the list is not empty afterwards.
 * ------------------------------------------------------------------
 */

import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** A per-platform engine runtime package: the SDK's (`copilot-sdk-<platform>`) or the CLI's own (`copilot-<platform>`). */
export const ENGINE_RUNTIME_PACKAGE = /^copilot(-sdk)?-(darwin|linux|linuxmusl|win32)-(x64|arm64)$/;

const SCOPE = '@github';

/** Every `@github/<runtime>` folder below a node_modules folder, flat or in pnpm's nested store. */
export function findEngineRuntimes(nodeModules) {
  const found = [];
  const scan = (modules) => {
    const scope = join(modules, SCOPE);
    if (existsSync(scope))
      for (const name of readdirSync(scope))
        if (ENGINE_RUNTIME_PACKAGE.test(name)) found.push(join(scope, name));
  };
  if (!existsSync(nodeModules)) return found;
  scan(nodeModules);
  const store = join(nodeModules, '.pnpm');
  if (existsSync(store))
    for (const entry of readdirSync(store)) {
      const inner = join(store, entry, 'node_modules');
      if (existsSync(inner) && statSync(inner).isDirectory()) scan(inner);
    }
  return found;
}

/** Delete them. Returns what was removed. */
export function pruneEngineRuntimes(nodeModules) {
  const found = findEngineRuntimes(nodeModules);
  for (const dir of found) rmSync(dir, { recursive: true, force: true });
  return found;
}
