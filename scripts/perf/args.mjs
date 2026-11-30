/**
 * ------------------------------------------------------------------
 *  Title    |  pnpm perf: arguments
 *  Ref      |  EF1 §2 · docs/testing.md (Efficiency budgets)
 *  ID       |  scripts/perf
 * ------------------------------------------------------------------
 *  Purpose  |  Read the command line of `pnpm perf` and say what
 *           |  the options are.
 *  How      |  `--name value` and `--name=value` both work; an
 *           |  option it does not know stops the run with a
 *           |  sentence, rather than being ignored.
 * ------------------------------------------------------------------
 */

export function parseArgs(argv) {
  const out = { skip: new Set() };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const [k, inline] = a.startsWith('--') ? a.slice(2).split(/=(.*)/s, 2) : [a, undefined];
    const value = () => inline ?? argv[++i];
    switch (k) {
      case 'report':
      case 'enforce':
      case 'headed':
      case 'help':
        out[k] = true;
        break;
      case 'no-built':
        out.noBuilt = true;
        break;
      case 'compare':
      case 'current':
      case 'out':
      case 'label':
      case 'core':
        out[k] = value();
        break;
      case 'duration':
      case 'settle':
      case 'sample':
      case 'runs':
        out[k] = Number(value());
        break;
      case 'skip':
        for (const s of String(value()).split(',')) out.skip.add(s.trim());
        break;
      default:
        throw new Error(`Unknown option ${a}. Run pnpm perf --help.`);
    }
  }
  return out;
}

export const HELP = `pnpm perf: measure what NVX Ancile costs at rest, at start-up and per route

  pnpm perf                      run, print the table, write perf-report.json
  pnpm perf --report             also write perf-report.md (to read before a release)
  pnpm perf --compare prev.json  fail on a number more than 10% worse than prev.json, or a new timer at rest
  pnpm perf --compare prev.json --current now.json   compare two reports without running
  pnpm perf --enforce            fail when an absolute budget (scripts/perf/budgets.json) is over

  --label="Laptop A on battery"  --duration=60  --settle=15  --sample=5  --runs=3
  --out=<file>  --headed  --core=built  --no-built  --skip=queries,startup,rest`;
