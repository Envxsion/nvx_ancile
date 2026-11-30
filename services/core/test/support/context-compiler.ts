/**
 * ------------------------------------------------------------------
 *  Title    |  The context compiler in the test harness
 *  Ref      |  M11 · test/support/harness.ts
 *  ID       |  core-test
 * ------------------------------------------------------------------
 *  Purpose  |  Builds the compiler over a memory receipt store and
 *           |  its two routes (receipts, Test search) for harness().
 *  How      |  harness() calls these two and spreads what they give
 *           |  back, so the harness file stays under its line step.
 * ------------------------------------------------------------------
 */
import { DEFAULT_LIMITS } from '../../src/conductor/retrieval';
import { contextRoutes } from '../../src/context-compiler/routes';
import { searchTestRoutes } from '../../src/context-compiler/search-test';
import { ContextCompiler, type ContextCompilerDeps } from '../../src/context-compiler/service';
import { MemoryReceiptStore } from '../../src/context-compiler/store';

/** The compiler a harness option asks for: true for the defaults, or some parts of its own. */
export function contextCompilerOf(
  option: boolean | Partial<ContextCompilerDeps> | undefined,
  types: ContextCompilerDeps['types'],
): ContextCompiler | undefined {
  if (!option) return undefined;
  return new ContextCompiler({
    store: new MemoryReceiptStore(),
    types,
    ...(typeof option === 'object' && option),
  });
}

/** Its routes: receipts always, Test search when the harness has a retriever. */
export function contextCompilerRoutes(
  compiler: ContextCompiler | undefined,
  deps: {
    workspaceId: string;
    repo: Parameters<typeof contextRoutes>[0]['repo'];
    retriever?: Parameters<typeof searchTestRoutes>[0]['retriever'];
  },
): Array<ReturnType<typeof contextRoutes> | ReturnType<typeof searchTestRoutes>> {
  if (!compiler) return [];
  const routes: Array<ReturnType<typeof contextRoutes> | ReturnType<typeof searchTestRoutes>> = [
    contextRoutes({ workspaceId: deps.workspaceId, repo: deps.repo, compiler }),
  ];
  if (deps.retriever)
    routes.push(
      searchTestRoutes({
        workspaceId: deps.workspaceId,
        notebookOf: async (id) => (id === 'nbk_pumps' ? { workspace_id: deps.workspaceId } : null),
        retriever: deps.retriever,
        limits: DEFAULT_LIMITS,
        windowOf: () => 32_000,
      }),
    );
  return routes;
}
