/**
 * One approval verb everywhere. On 30 Nov the agents board said "Allow once" and "Deny" where the approval card
 * said "Approve once" and "Decline", the terminal's question and the Auto plan's cards said "Allow once", "Deny",
 * "Allow all" and "Deny all", the card's own menu said "Deny", and a thread paused on a request offered "Deny and
 * send". A person could not tell they were the same answer. Every one of them now says Approve once and Decline, from
 * approvals/words.ts; this holds it, so the next surface that asks about a request cannot drift again.
 *
 * Permission rules keep their own words (a grant allows or denies), and so do things that are not a request from an
 * agent ("Allow starting anyway", "Allow this folder"). Only the answer to one request is meant here.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { actionById } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { APPROVE_ONCE, DECLINE, reviewRequests, SHOW_THE_CALL } from '../src/approvals/words';

const SRC = join(import.meta.dirname, '..', 'src');

function* walk(dir: string): Generator<string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (/\.(ts|tsx)$/.test(e.name)) yield p;
  }
}

/** The old words for answering one request, as a button, a label or a line of copy. */
const OLD_WORDS: [string, RegExp][] = [
  ['Allow once', /\bAllow once\b/],
  ['Allow all / Deny all', /\b(Allow all|Deny all)\b/],
  ['Deny and send', /\bDeny and send\b/],
  ['a Deny button (a line of its own in a button)', /^\s*Deny\s*$/m],
  ['a Deny label', /\b(label|name|title):\s*['"`]Deny['"`]/],
  ['Denied as a status', /:\s*['"]Denied['"]/],
];

describe('every approval surface says Approve once and Decline', () => {
  it('the words are the card’s', () => {
    expect([APPROVE_ONCE, DECLINE, SHOW_THE_CALL]).toEqual(['Approve once', 'Decline', 'Show the call']);
    expect(reviewRequests(1)).toBe('Review the request');
    expect(reviewRequests(3)).toBe('Review 3 requests');
  });

  it('no source says "Allow once", "Deny", "Allow all", "Deny all" or "Deny and send" to answer a request', () => {
    const found: string[] = [];
    for (const file of walk(SRC)) {
      // The one file that names the old words, to say what they were.
      if (file.endsWith(join('approvals', 'words.ts'))) continue;
      const text = readFileSync(file, 'utf8');
      for (const [what, re] of OLD_WORDS)
        if (re.test(text)) found.push(`${file.slice(SRC.length + 1)}: ${what}`);
    }
    expect(found).toEqual([]);
  });

  it('the card’s menu row for the answer is Decline, and the one for Approve once is unchanged', () => {
    expect(actionById('deny')?.label).toBe('Decline');
    expect(actionById('approve-once')?.label).toBe(APPROVE_ONCE);
  });
});
