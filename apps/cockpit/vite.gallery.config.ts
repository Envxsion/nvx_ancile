/**
 * ------------------------------------------------------------------
 *  Title    |  Cockpit build for the states gallery
 *  Ref      |  LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit (never part of the release build)
 * ------------------------------------------------------------------
 *  Purpose  |  Build the gallery page and the app beside it into
 *           |  dist-gallery/, for `pnpm test:gallery` (tests/gallery)
 *           |  to serve on :7911. The release build (vite.config.ts)
 *           |  never reads this file and never emits the gallery.
 *  How      |  The base config with the gallery page added as a second
 *           |  input (the app's own index.html stays the first, so the
 *           |  main screens are checked from the same server), and a
 *           |  resolver that routes the Cockpit's `import 'zustand'`
 *           |  through the shim that registers every store.
 *  Note     |  dist-gallery/ is gitignored and nothing packages it.
 *           |  scripts/no-gallery.mjs guards dist/ against it.
 * ------------------------------------------------------------------
 */

import { fileURLToPath } from 'node:url';
import { defineConfig, mergeConfig, type Plugin } from 'vite';
import base from './vite.config';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
// Forward slashes: on Windows a backslash id is a second module from the one harness.tsx imports, with its own store list that nothing registers in.
const shim = here('./testbed/gallery/zustand-shim.ts').replaceAll('\\', '/');

/** Only the Cockpit's own code (and Pro's) gets the registering `create`; libraries keep the real one. */
function registerStores(): Plugin {
  return {
    name: 'ancile-gallery-stores',
    enforce: 'pre',
    resolveId(id, importer) {
      if (id !== 'zustand' || !importer) return null;
      const from = importer.replace(/\\/g, '/');
      if (from.includes('/node_modules/') || from.endsWith('/zustand-shim.ts')) return null;
      return shim;
    },
  };
}

/** No Core, whatever the environment says: a request to /api reaches nothing and the app falls back to demo data. */
const NO_CORE = 'http://127.0.0.1:9';

// The base config is a function of the command since EF1 (the perf flag is on only in a dev server); resolve it
// for this command and merge.
export default defineConfig(async (env) =>
  mergeConfig(await (typeof base === 'function' ? base(env) : base), {
    plugins: [registerStores()],
    server: {
      proxy: {
        '/api': { target: NO_CORE, changeOrigin: true },
        '/internal': { target: NO_CORE, changeOrigin: true },
      },
    },
    build: {
      outDir: 'dist-gallery',
      emptyOutDir: true,
      // A throwaway build: source maps would double its time and nobody reads them.
      sourcemap: false,
      reportCompressedSize: false,
      rollupOptions: { input: { main: here('./index.html'), gallery: here('./testbed/gallery.html') } },
    },
  }),
);
