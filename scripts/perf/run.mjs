#!/usr/bin/env node
/**
 * ------------------------------------------------------------------
 *  Title    |  pnpm perf
 *  Ref      |  EF1 §1, §2, §6 · docs/testing.md (Efficiency budgets)
 *  ID       |  scripts/perf
 * ------------------------------------------------------------------
 *  Purpose  |  Measure what NVX Ancile costs while it sits open and
 *           |  idle, how long it takes to be usable, and how much work
 *           |  the database does for each main route, against the
 *           |  budgets in budgets.json (EF1 §1).
 *  How      |  Starts its own Postgres, Core, Knowledge and Cockpit dev
 *           |  server on ports above 7900 (never 7700, 7701, 7800, 7801
 *           |  or 7911) with offline models only, makes a fixture
 *           |  workspace through Core's API in two sizes, then:
 *           |    1. counts database statements behind each GET route at
 *           |       both sizes (a count that grows is an N+1)
 *           |    2. times start-up, cold and warm, in Chromium
 *           |    3. leaves the Cockpit open on Home for 60 s and reads
 *           |       CPU, memory and writes of every process from the OS,
 *           |       the main thread and GPU from Chromium, and the
 *           |       timers from the page's counter
 *           |  and writes perf-report.json. Everything it started is
 *           |  stopped, and its Postgres dropped, however it ends.
 *  Note     |  Flags (all optional):
 *           |    --report          also write perf-report.md
 *           |    --label=<text>    name the run ("Laptop A on battery")
 *           |    --compare <file>  fail if a number is more than 10%
 *           |                      worse than that report, or a timer at
 *           |                      rest is new (CI uses this)
 *           |    --current <file>  with --compare: compare two reports
 *           |                      that already exist, run nothing
 *           |    --enforce         fail if an absolute budget is over
 *           |    --duration=<s>    rest window (60)   --settle=<s> (15)
 *           |    --sample=<s>      OS sampling interval (5)
 *           |    --runs=<n>        start-up repeats (3)
 *           |    --out=<file>      report path (perf-report.json)
 *           |    --headed          show the browser
 *           |    --core=built      run Core as built (tsup, node dist)
 *           |    --no-built        skip the built Cockpit's start-up
 *           |    --skip=queries,startup,rest
 *           |  Exit: 0 fine, 1 a comparison or budget failed, 2 the
 *           |  harness could not run.
 * ------------------------------------------------------------------
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { c, mark, ROOT } from '../lib.mjs';
import { cockpitAddress } from '../local-api.mjs';
import { PerfApi } from './api.mjs';
import { HELP, parseArgs } from './args.mjs';
import { launchBrowser, measureRest, measureStartup } from './browser.mjs';
import { compareReports, renderComparison } from './compare.mjs';
import { backgroundWorkLeft, describeFixture, emptyFixture, grow, routeIds, waitQuiet } from './fixture.mjs';
import { gitInfo, hostInfo } from './host.mjs';
import { evaluateBudgets, loadBudgets } from './metrics.mjs';
import { confirmGrowth, measureRoutes, ROUTES } from './queries.mjs';
import { renderMarkdown, renderTable } from './render.mjs';
import { buildDatabase, buildProcesses, buildTimers, totals } from './rest.mjs';
import { coreCount, ioSupport, Sampler } from './sampler.mjs';
import { startStack } from './stack.mjs';

export const REPORT_SCHEMA = 1;

/* ---- Helpers --------------------------------------------------------------------- */

const readJson = (file) => JSON.parse(readFileSync(resolve(ROOT, file), 'utf8'));
const log = (m) => console.log(`${mark.step} ${m}`);
const round = (n, p = 1) => (n === null || n === undefined ? null : Math.round(n * 10 ** p) / 10 ** p);

const pick = (r) => ({
  status: r.status,
  statements: r.statements,
  writes: r.writes,
  dbMs: r.dbMs,
  ms: r.ms,
});

/** Two route measurements as the report keeps them. */
function routeTable(small, large) {
  const bySmall = new Map(small.map((r) => [r.id, r]));
  const byLarge = new Map(large.map((r) => [r.id, r]));
  return ROUTES.map((r) => {
    const s = bySmall.get(r.id);
    const l = byLarge.get(r.id);
    return {
      id: r.id,
      path: (l ?? s).path,
      small: s ? pick(s) : null,
      large: l ? pick(l) : null,
      top: (l ?? s).top,
    };
  });
}

/* ---- The run --------------------------------------------------------------------- */

async function measure(args) {
  const started = Date.now();
  const restSeconds = args.duration ?? 60;
  const settleSeconds = args.settle ?? 15;
  const sampleSeconds = args.sample ?? 5;
  const startupRuns = args.runs ?? 3;
  const notes = [];
  const report = {
    schema: REPORT_SCHEMA,
    tool: 'pnpm perf',
    version: JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')).version,
    generatedAt: new Date().toISOString(),
    label: args.label ?? null,
    host: hostInfo(),
    git: gitInfo(),
    settings: {
      restSeconds,
      settleSeconds,
      sampleSeconds,
      startupRuns,
      core: args.core === 'built' ? 'built' : 'source (tsx)',
      browser: args.headed ? 'chromium (headed)' : 'chromium (headless)',
    },
    fixture: {},
  };

  let stack = null;
  let browser = null;
  const stop = async () => {
    await browser?.close().catch(() => {});
    await stack?.stop();
  };
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.once(sig, () => {
      console.log(`\n${mark.warn} Stopping what the run started…`);
      stop().finally(() => process.exit(130));
    });
  }

  try {
    log('Starting a Postgres, Core, Knowledge and the Cockpit dev server of their own');
    stack = await startStack({
      log: (m) => console.log(`  ${c.dim(m)}`),
      coreMode: args.core === 'built' ? 'built' : 'dev',
      builtCockpit: !args.noBuilt,
    });
    console.log(
      `  ${mark.ok} up on :${stack.ports.core} (Core), :${stack.ports.knowledge} (Knowledge), :${stack.ports.cockpit} (Cockpit), Postgres on :${stack.ports.pg} ${c.dim(`(${((Date.now() - started) / 1000).toFixed(0)} s)`)}`,
    );

    const api = await PerfApi.pair({ coreUrl: stack.urls.core, key: stack.key, origin: stack.origin });
    const setup = await api.post('/setup/complete', { preset: 'balanced' });
    if (!setup.ok)
      throw new Error(`Core did not finish first-run setup: ${setup.status} ${setup.text.slice(0, 200)}`);
    // The passage-context job (Admin, Automations, "Situate passages") writes one line per passage whenever the
    // computer is quiet, a few an hour with the offline model, for as long as passages are waiting. That is
    // work, not rest, and it would run through the whole rest window after any fixture.
    const context = await api.call('PATCH', '/automations/chunk_context', { enabled: false });
    if (!context.ok)
      throw new Error(
        `The passage-context job would not switch off: ${context.status} ${context.text.slice(0, 200)}`,
      );
    const cookie = api.cookie();
    // The page is opened on the Cockpit's own host name, where the session cookie lives: a browser is never paired on
    // localhost (docs/api.md, The Cockpit's address). That one name serves the dev server's port and Core's.
    const cockpitUrl = cockpitAddress(stack.urls.cockpit, stack.dataDir).replace(/\/$/, '');
    const coreLocalhost = `http://localhost:${stack.ports.core}`;
    const cookieUrls = [cockpitUrl];

    const fixture = emptyFixture();
    const get = async (p) => {
      const r = await api.get(p);
      return { status: r.status, ms: r.ms };
    };
    const counter = (fn) => stack.counter.measure(fn);

    log('Fixture workspace, small');
    await grow(api, fixture, 'small', (m) => console.log(c.dim(m)));
    report.fixture.small = describeFixture(fixture);
    console.log(`  ${mark.ok} ${JSON.stringify(report.fixture.small)}`);
    if (!(await waitQuiet(stack.counter, { also: () => backgroundWorkLeft(api) })))
      notes.push(
        'The services had not gone quiet after the small fixture was made; the first route counts may include background work.',
      );

    let small = [];
    if (!args.skip.has('queries')) {
      log(`Database statements per route (${ROUTES.length} routes, small fixture)`);
      small = await measureRoutes({ ids: routeIds(fixture), get, count: counter });
    }

    browser =
      args.skip.has('startup') && args.skip.has('rest') ? null : await launchBrowser({ headed: args.headed });

    if (!args.skip.has('startup')) {
      report.startup = {};
      log('Start-up, dev server');
      report.startup.dev = await measureStartup(browser, {
        url: `${cockpitUrl}/`,
        cookie,
        cookieUrls,
        runs: startupRuns,
        log: (m) => console.log(c.dim(m)),
      });
      if (stack.servesBuiltCockpit) {
        log('Start-up, built Cockpit served by Core');
        report.startup.built = await measureStartup(browser, {
          url: `${coreLocalhost}/`,
          cookie,
          cookieUrls,
          runs: startupRuns,
          log: (m) => console.log(c.dim(m)),
        });
      } else
        notes.push(
          args.core === 'built'
            ? 'The Cockpit is not built (apps/cockpit/dist), so start-up was measured on the dev server only. The budget is about the built one: run pnpm --filter @nvx/ancile-cockpit exec vite build first.'
            : 'Start-up was measured on the dev server only. The budget is about the installed shape: Core as built, serving the built Cockpit. Run pnpm --filter @nvx/ancile-cockpit exec vite build, then pnpm perf --core=built.',
        );
      const e = [
        ...(report.startup.dev?.cold.pageErrors ?? []),
        ...(report.startup.dev?.warm.pageErrors ?? []),
      ];
      if (e.length) notes.push(`The page reported errors while starting: ${e.join(' | ').slice(0, 300)}`);
    }

    if (!args.skip.has('rest')) {
      log('Letting everything go quiet before the rest window');
      if (!(await waitQuiet(stack.counter, { also: () => backgroundWorkLeft(api) })))
        notes.push('The services had not gone quiet before the rest window opened.');
      const io = ioSupport();
      const chromiumPids = {
        renderer: [],
        gpu: [],
        browser: [],
        utility: [],
        set(o) {
          Object.assign(this, o);
        },
      };
      const sampler = new Sampler(
        {
          ...stack.rootPids,
          renderer: { only: () => chromiumPids.renderer },
          gpu: { only: () => chromiumPids.gpu },
          browser: { only: () => chromiumPids.browser },
          utility: { only: () => chromiumPids.utility },
        },
        { intervalMs: sampleSeconds * 1000 },
      );
      // The release Cockpit (served by a built Core) is what the memory and CPU budgets are about. The timer
      // counter exists only in the dev build, so when both are there the timers get a window of their own.
      const builtPage = stack.servesBuiltCockpit ? `${coreLocalhost}/` : null;
      log(
        `Rest window: the ${builtPage ? 'built' : 'dev'} Cockpit open on Home, nothing running, ${restSeconds} s`,
      );
      const result = await measureRest(browser, {
        url: builtPage ?? `${cockpitUrl}/`,
        cookie,
        cookieUrls,
        seconds: restSeconds,
        settleSeconds,
        sampler,
        chromium: chromiumPids,
        onWindow: async (which) => {
          if (which === 'open') {
            await stack.counter.reset();
            return { at: Date.now(), logBytes: stack.logBytes() };
          }
          return { at: Date.now(), logBytes: stack.logBytes(), read: await stack.counter.read(8) };
        },
        log: (m) => console.log(c.dim(m)),
      });
      let timersRaw = result.timers;
      let devMainThreadCpuPercent = null;
      if (builtPage) {
        log(`Timers: the dev Cockpit, which has the counter, ${restSeconds} s`);
        const dev = await measureRest(browser, {
          url: `${cockpitUrl}/`,
          cookie,
          cookieUrls,
          seconds: restSeconds,
          settleSeconds,
          sampler: null,
          chromium: null,
          onWindow: async () => ({ at: Date.now() }),
          log: (m) => console.log(c.dim(m)),
        });
        timersRaw = dev.timers;
        devMainThreadCpuPercent = dev.mainThreadCpuPercent;
      }
      const seconds = (result.closed.at - result.opened.at) / 1000;
      const logDelta = Object.fromEntries(
        Object.keys(result.closed.logBytes).map((k) => [
          k,
          result.closed.logBytes[k] - result.opened.logBytes[k],
        ]),
      );
      const processes = buildProcesses({
        series: result.series,
        io: { available: io.available, pipesIncluded: process.platform === 'win32' },
        logBytes: logDelta,
      });
      if (processes.cockpitRenderer)
        processes.cockpitRenderer.mainThreadCpuPercent = result.mainThreadCpuPercent;
      report.rest = {
        seconds: round(seconds, 0),
        settleSeconds,
        sampleSeconds,
        processes,
        cockpit: {
          build: builtPage ? 'built' : 'dev',
          devMainThreadCpuPercent,
          mainThreadCpuPercent: result.mainThreadCpuPercent,
          rendererCpuPercent: result.rendererCpuPercent,
          gpuCpuPercent: result.gpuCpuPercent,
          jsHeapMB: result.jsHeapMB,
          domNodes: result.domNodes,
          eventListeners: result.eventListeners,
          documents: result.documents,
        },
        database: buildDatabase(result.closed.read, seconds),
        // Postgres' memory budget is "within its configured buffers": this is the setting it was held to.
        postgresSharedBuffers: (await stack.sql`show shared_buffers`)[0]?.shared_buffers ?? null,
        io,
        cores: coreCount(),
        ...totals(processes),
      };
      report.timers = buildTimers(timersRaw);
      if (!builtPage)
        notes.push(
          'The renderer, main thread and GPU figures are of the dev build of the Cockpit (unminified, React in development mode), so they overstate the product. Build the Cockpit and run with --core=built.',
        );
      if (!io.available) notes.push(`Disk writes are not available here: ${io.caveat}`);
      else if (io.caveat) notes.push(`Disk writes: ${io.caveat}`);
      if (result.pageErrors.length)
        notes.push(`The page reported errors at rest: ${result.pageErrors.join(' | ').slice(0, 300)}`);
      if (result.gpuCpuPercent === null)
        notes.push(
          'Chromium started no GPU process (headless), so the GPU row is not measured. Run with --headed for a real window.',
        );
      notes.push('Memory is measured with Home open (no tiles); the renderer budget is with 10 tiles open.');
      notes.push(
        'Compositor frames at rest are not counted yet (EF1 §2 asks for frames from the gallery traces).',
      );
    }

    if (!args.skip.has('queries')) {
      log('Fixture workspace, large');
      await grow(api, fixture, 'large', (m) => console.log(c.dim(m)));
      report.fixture.large = describeFixture(fixture);
      console.log(`  ${mark.ok} ${JSON.stringify(report.fixture.large)}`);
      if (!(await waitQuiet(stack.counter, { also: () => backgroundWorkLeft(api) })))
        notes.push(
          'The services had not gone quiet after the large fixture was made; the large route counts may include background work.',
        );
      log(`Database statements per route (${ROUTES.length} routes, large fixture)`);
      const counted = await measureRoutes({ ids: routeIds(fixture), get, count: counter });
      // A route that seems to grow is asked again before it is called an N+1 (see confirmGrowth).
      const { large, found, dropped } = await confirmGrowth({
        small,
        large: counted,
        ids: routeIds(fixture),
        get,
        count: counter,
      });
      if (dropped.length)
        notes.push(
          `These routes seemed to ask more at the larger fixture, and did not when asked again, so a loop of the service's own had run in the moment they were counted: ${dropped.join(', ')}.`,
        );
      report.queries = {
        source: 'pg_stat_statements',
        routes: routeTable(small, large),
        n1: found,
      };
      const bad = report.queries.routes.filter((r) => (r.large?.status ?? 200) >= 300);
      if (bad.length)
        notes.push(
          `These routes did not answer 2xx and were left out of the N+1 check: ${bad.map((r) => `${r.path} (${r.large.status})`).join(', ')}.`,
        );
    }

    notes.push(
      args.core === 'built'
        ? 'Core ran as built (tsup, NODE_ENV=production), the installed shape.'
        : 'Core ran from source under tsx (as pnpm start runs it), so its memory is above a built Core. Use --core=built for the installed shape.',
    );
    if (process.platform === 'win32')
      notes.push(
        'Windows trims the working set of an idle process, so resident memory (the number the budgets use) can read well under what a service holds when it works: Knowledge read 37 MB in one run and 217 MB in another. Private memory is committed bytes here: it does not shrink when the working set is trimmed, and can be many times the resident figure (Knowledge: over 1 GB committed against 138 MB resident). On Linux it is private resident pages.',
      );
    notes.push(
      'Knowledge runs without contextual chunk blurbs (KNOWLEDGE_CONTEXTUAL_CHUNKS=false) and with the passage-context automation off: both are jobs after ingestion, work and not rest.',
    );
    report.notes = notes;
    report.durationSeconds = round((Date.now() - started) / 1000, 0);
    return report;
  } finally {
    await stop();
  }
}

/* ---- Main ------------------------------------------------------------------------ */

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(HELP);
    return 0;
  }
  const budgets = loadBudgets();
  const outFile = resolve(ROOT, args.out ?? 'perf-report.json');
  let report;
  if (args.current) report = readJson(args.current);
  else {
    report = await measure(args);
    mkdirSync(dirname(outFile), { recursive: true });
    writeFileSync(outFile, `${JSON.stringify(report, null, 2)}\n`);
  }

  const rows = evaluateBudgets(report, budgets);
  console.log(`\n${renderTable(report, rows)}\n`);
  if (!args.current) console.log(`${mark.ok} Report written to ${outFile}`);
  if (args.report) {
    const md = `${outFile.replace(/\.json$/, '')}.md`;
    writeFileSync(md, renderMarkdown(report, rows));
    console.log(`${mark.ok} Summary written to ${md}`);
  }

  let code = 0;
  if (args.compare) {
    if (!existsSync(resolve(ROOT, args.compare))) {
      console.log(`\n${mark.fail} There is no earlier report at ${args.compare}. Nothing to compare with.`);
      return 2;
    }
    const result = compareReports(readJson(args.compare), report, budgets);
    console.log(`\n${renderComparison(result)}`);
    if (!result.ok) code = 1;
  }
  if (args.enforce && rows.some((r) => r.status === 'fail')) {
    console.log(
      `\n${mark.fail} ${rows.filter((r) => r.status === 'fail').length} absolute budget(s) are over.`,
    );
    code = 1;
  }
  return code;
}

// Run only when started as a command (the tests import parseArgs).
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(
    (code) => process.exit(code),
    (e) => {
      console.error(
        `\n${mark.fail} ${c.bold('pnpm perf could not run')}\n  ${String(e.message ?? e)
          .split('\n')
          .join('\n  ')}\n`,
      );
      process.exit(2);
    },
  );
}
