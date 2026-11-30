/**
 * ------------------------------------------------------------------
 *  Title    |  Settings search tests: the groups ST1b builds
 *  Ref      |  ST1 §5.6, §11 (spec ST1)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Search finds the right row for 40 more requests about
 *           |  Models, Knowledge and memory, Privacy and permissions,
 *           |  Extensions and automations, This computer and Health,
 *           |  10 of them said the way a person says it, not the way
 *           |  the setting is named.
 *  Note     |  "Right" means the row is among the first three. Each
 *           |  request is written as a person would, not copied from
 *           |  a row's phrases. A row that lives inside another row's
 *           |  panel (`host`) is found by its own name too.
 * ------------------------------------------------------------------
 */
import { describe, expect, it } from 'vitest';
import { entryById, REGISTRY } from '../src/settings-registry';
import { searchSettings } from '../src/settings-search';

const PLAIN: [string, string][] = [
  ['i do not want it to remember what i tell it', 'knowledge.memoryLearns'],
  ['my claude key stopped working', 'models.apiKeys'],
  ['i want to know what gets sent to the cloud', 'privacy.leaves'],
  ['it keeps asking me before it writes a file', 'privacy.preset'],
  ['how do i get back something i deleted', 'computer.trash'],
  ['my computer is running out of space', 'computer.storage'],
  ['i am about to hit my claude limit', 'models.planLimits'],
  ['which model do new chats start with', 'models.defaultModel'],
  ['something is broken and i do not know what', 'health.services'],
  ['i need to move everything to my new computer', 'computer.backup'],
];

const PHRASED: [string, string][] = [
  ['install claude code', 'models.claudeAccount'],
  ['excluded folders', 'models.claudeExcluded'],
  ['fact check judges', 'models.claudeJudges'],
  ['fallback chain', 'models.routing'],
  ['helper models', 'models.helperRoutes'],
  ['free allowance', 'models.helperFree'],
  ['daily spend cap', 'models.helperCap'],
  ['spend expiring credit first', 'models.creditFirst'],
  ['compare prices with openrouter', 'models.priceWatch'],
  ['compute nodes', 'models.nodes'],
  ['monthly compute cap', 'models.nodeCap'],
  ['model tiers', 'models.tier'],
  ['think harder', 'models.effortDefault'],
  ['extended thinking', 'models.thinkingDefault'],
  ['read scanned pdfs', 'knowledge.ocr'],
  ['ocr language', 'knowledge.ocrLanguage'],
  ['meaning search', 'knowledge.sources'],
  ['back up my memory', 'knowledge.backup'],
  ['learn from things said in passing', 'knowledge.passive'],
  ['saved permissions', 'privacy.grants'],
  ['check that reviewers work', 'privacy.reviewerCheck'],
  ['private notebooks', 'privacy.privatePolicy'],
  ['presentation mode', 'privacy.presentation'],
  ['claude code telemetry', 'privacy.claudeTelemetry'],
  ['mcp servers', 'extensions.mcpServers'],
  ['run something every day', 'extensions.automations'],
  ['format code after a run', 'extensions.codingLab'],
  ['licence key', 'computer.licence'],
  ['when i close the window', 'computer.closeAction'],
  ['beta updates', 'computer.updateChannel'],
  ['approvals log', 'health.approvalsLog'],
  ['show me the logs', 'health.logs'],
  ['run diagnostics', 'health.diagnostics'],
  ['restart a service', 'health.restart'],
  ['share anonymous usage stats', 'privacy.usageStats'],
];

describe('searching settings: the groups ST1b builds', () => {
  it('has 10 plain requests and 30 more, 40 in all', () => {
    expect(PLAIN.length).toBe(10);
    expect(PLAIN.length + PHRASED.length).toBeGreaterThanOrEqual(40);
  });

  it('only names rows that exist', () => {
    for (const [, id] of [...PLAIN, ...PHRASED]) expect(entryById(id), id).toBeDefined();
  });

  for (const [q, id] of [...PLAIN, ...PHRASED])
    it(`finds ${id} for “${q}”`, () => {
      const ids = searchSettings(q).hits.map((h) => h.entry.id);
      expect(ids.slice(0, 3), `got ${ids.slice(0, 5).join(', ')}`).toContain(id);
    });

  it('finds every row of these groups by its own name', () => {
    const groups = ['models', 'knowledge', 'privacy', 'extensions', 'computer', 'health'];
    for (const e of REGISTRY.filter((x) => groups.includes(x.group))) {
      const found = searchSettings(e.label, { limit: 8 }).hits.map((h) => h.entry.id);
      expect(found, e.label).toContain(e.id);
    }
  });
});
