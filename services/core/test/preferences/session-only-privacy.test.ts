/**
 * PF1: the four privacy settings that change only from the paired browser (usage stats, how memory learns,
 * hosted helper models, reading scanned pages) are marked as privacy rows to match their routes, and
 * putting one back follows the route's rule. Closing the window and the update channel stay open to the key.
 */
import { entryById } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { accessFor } from '../../src/http/localAuth';
import { HELD_ROUTES } from '../../src/preferences/held';

const FOUR = [
  ['PUT', '/telemetry/consent', ['privacy.usageStats']],
  ['PUT', '/memory/settings', ['knowledge.memoryLearns', 'knowledge.passive', 'knowledge.batch']],
  ['PUT', '/decisions/settings', ['models.helperFree']],
  ['PUT', '/knowledge/ocr', ['knowledge.ocr']],
] as const;

describe('the four privacy routes', () => {
  it.each(FOUR)(
    '%s %s is the paired browser’s alone, and its rows say they are privacy rows',
    (m, path, rows) => {
      expect(accessFor(m, path)).toBe('session');
      expect(accessFor('GET', path)).toBe('any');
      const route = HELD_ROUTES.find((r) => r.method === m && r.path === path);
      expect(route?.rows).toEqual(rows);
      for (const id of rows) expect(entryById(id)?.risk, id).toBe('privacy');
    },
  );

  it('leaves closing the window and the update channel to the key', () => {
    expect(accessFor('PUT', '/system/desktop')).toBe('any');
    expect(accessFor('PUT', '/system/updates')).toBe('any');
    for (const id of ['computer.closeAction', 'computer.updateChannel'])
      expect(entryById(id)?.risk, id).toBe('normal');
  });
});
