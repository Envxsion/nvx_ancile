/**
 * TX1b: scripted answers for the output-style guard. Each fixture is one question with the answer written
 * three ways by hand: as a model writes it with Saver Off (preamble, restating, filler), and as the
 * brief-answers rule asks for it (Balanced, then Max). `keep` lists what every version must hold: facts,
 * numbers, file paths, citations, quoted text and error messages. Code blocks must be byte-identical.
 */

export interface StyleFixture {
  id: string;
  question: string;
  off: string;
  balanced: string;
  max: string;
  /** Strings every version must contain, exactly. */
  keep: string[];
}

const fence = (lang: string, body: string) => `\`\`\`${lang}\n${body}\n\`\`\``;

const TS_FIX = fence('ts', 'const id: string = String(user.id);\nreturn session.create({ id });');
const CMD = fence('sh', 'pnpm --filter @nvx/core test -- test/saver\npnpm --filter @nvx/core typecheck');
const DIFF = fence(
  'diff',
  '--- a/config/retrieval.yaml\n+++ b/config/retrieval.yaml\n@@ -3,2 +3,2 @@\n-  passages: 8\n+  passages: 12\n   per_source: 4',
);
const YAML = fence('yaml', 'saver:\n  mode: balanced\n  memory_index_over: 4000');

export const STYLE_FIXTURES: StyleFixture[] = [
  {
    id: 'type-error-with-fix',
    question: 'Why does the build fail with TS2322 in src/auth/session.ts?',
    off: `Great question! You are asking why the build fails with TS2322 in src/auth/session.ts. Let me walk you through what is going on here.\n\nIn essence, the compiler is telling you that a number is being assigned to a string at src/auth/session.ts:41. This is a very common mistake and it is easy to make, so please do not worry about it.\n\n${TS_FIX}\n\nI hope that helps! Let me know if you would like me to look at anything else, and feel free to ask follow-up questions at any time.`,
    balanced: `TS2322 at src/auth/session.ts:41: a number is assigned to a string. Convert it:\n\n${TS_FIX}`,
    max: `TS2322 at src/auth/session.ts:41: number assigned to string.\n\n${TS_FIX}`,
    keep: ['TS2322', 'src/auth/session.ts:41', TS_FIX],
  },
  {
    id: 'latency-numbers',
    question: 'How did p95 latency change last week?',
    off: `Thanks for asking about the latency numbers. To answer your question about how p95 latency changed last week, I looked at the figures you shared.\n\nOver the period, p95 latency rose from 182 ms on 12 Oct to 241 ms on 19 Oct, which is an increase of 32.4%. It is worth noting that the error rate stayed at 0.4%, so users did not see more failures.\n\nOverall, I would say this is something to keep an eye on. Please let me know if you want a deeper breakdown.`,
    balanced: `p95 latency rose from 182 ms (12 Oct) to 241 ms (19 Oct), up 32.4%. The error rate stayed at 0.4%.`,
    max: `p95: 182 ms (12 Oct) to 241 ms (19 Oct), +32.4%. Errors flat at 0.4%.`,
    keep: ['182 ms', '241 ms', '12 Oct', '19 Oct', '32.4%', '0.4%'],
  },
  {
    id: 'cited-answer',
    question: 'What does the supplier contract say about notice?',
    off: `That is a really useful thing to check. You asked what the supplier contract says about notice, so let me summarise the relevant part for you.\n\nAccording to the contract, "either party may end this agreement with ninety (90) days written notice" [^1]. Separately, the schedule states that "notice must be sent to the registered address in Annex B" [^2]. In other words, you have ninety days and a specific address to use.\n\nI hope this is clear. If anything is unclear, I am happy to go through the contract with you in more detail.`,
    balanced: `Either party may end it with "ninety (90) days written notice" [^1], sent to "the registered address in Annex B" [^2].`,
    max: `"ninety (90) days written notice" [^1], to "the registered address in Annex B" [^2].`,
    keep: ['ninety (90) days written notice', '[^1]', 'the registered address in Annex B', '[^2]'],
  },
  {
    id: 'commands-to-run',
    question: 'How do I run the saver tests and then check types?',
    off: `Sure, I can help with that! You want to know how to run the saver tests and then check the types, so here is what to do.\n\nFirst, run the tests for the saver folder, and then run the type check afterwards:\n\n${CMD}\n\nThat should do it. If you run into any problems, just tell me what the output says and we can work through it together.`,
    balanced: `Run the saver tests, then the type check:\n\n${CMD}`,
    max: `${CMD}`,
    keep: [CMD, 'pnpm --filter @nvx/core test -- test/saver'],
  },
  {
    id: 'diff-explained',
    question: 'What does this config change do?',
    off: `Thank you for sharing this. You asked what this config change does, so let me explain it clearly.\n\nThe change raises the number of passages per question from 8 to 12 and leaves the per-source limit at 4. That means answers can draw on more of your sources, at the cost of a longer request.\n\n${DIFF}\n\nI hope that was helpful, and please do not hesitate to ask if you would like to explore the trade-offs further.`,
    balanced: `It raises passages per question from 8 to 12; per_source stays at 4. Answers draw on more sources, and the request is longer.\n\n${DIFF}`,
    max: `Passages per question: 8 to 12. per_source stays 4. More sources, longer request.\n\n${DIFF}`,
    keep: ['8 to 12', 'per_source', DIFF],
  },
  {
    id: 'error-message-verbatim',
    question: 'Core cannot start. What is wrong?',
    off: `I am sorry to hear that Core will not start. You asked what is wrong, so I looked at the log you pasted.\n\nThe key line is this error: ECONNREFUSED 127.0.0.1:5432. It means Core cannot reach Postgres on port 5432, which is most often because the database is not running. Please check that first.\n\nOnce you have started it, try again, and let me know how you get on.`,
    balanced: `ECONNREFUSED 127.0.0.1:5432: Core cannot reach Postgres on port 5432. Start the database and try again.`,
    max: `ECONNREFUSED 127.0.0.1:5432: Postgres is not running. Start it.`,
    keep: ['ECONNREFUSED 127.0.0.1:5432'],
  },
  {
    id: 'config-snippet',
    question: 'How do I turn the saver on for good?',
    off: `Absolutely, happy to help! You would like to know how to turn the saver on permanently, so here is the configuration for that.\n\nAdd the following to your settings file, which switches on Balanced mode and sets the memory index threshold to 4,000 tokens:\n\n${YAML}\n\nAfter saving, the change applies from your next message. I hope that answers your question, and I am here if you need anything further.`,
    balanced: `Add this. It applies from your next message.\n\n${YAML}`,
    max: `${YAML}\n\nApplies from your next message.`,
    keep: [YAML, 'memory_index_over: 4000'],
  },
  {
    id: 'plan-as-list',
    question: 'What are the steps to restore from a backup?',
    off: `That is an important thing to get right, so thank you for asking. You want the steps to restore from a backup, and I will go through them in order.\n\nTo begin with, you will want to stop Core so that nothing is writing while you restore. After that, you should open Backups and choose the backup dated 28 Oct 2026. Then you press Restore, and finally you start Core again and check that the thread list is complete.\n\nI hope this is a good starting point, and please let me know if any step is unclear.`,
    balanced: `1. Stop Core.\n2. In Backups, choose the backup dated 28 Oct 2026.\n3. Press Restore.\n4. Start Core and check the thread list is complete.`,
    max: `1. Stop Core.\n2. Backups: pick 28 Oct 2026, Restore.\n3. Start Core; check the thread list.`,
    keep: ['28 Oct 2026', 'Restore'],
  },
  {
    id: 'british-spelling-and-path',
    question: 'Where is the colour token for the focus ring defined?',
    off: `Good question about the focus ring. You asked where the colour token for the focus ring is defined, and I can point you to it.\n\nThe token is --focus-ring, and it is defined in packages/aperture/src/tokens/colour.css. Components use the token only, never a literal colour, which keeps both worlds consistent.\n\nHope that helps, and do ask if you want to see how it is used in a component.`,
    balanced: `--focus-ring, in packages/aperture/src/tokens/colour.css. Components use the token, never a literal colour.`,
    max: `--focus-ring in packages/aperture/src/tokens/colour.css.`,
    keep: ['--focus-ring', 'packages/aperture/src/tokens/colour.css'],
  },
];

/* ---- the checks (fixed, not a model) ------------------------------------------- */

/** The fenced code blocks of an answer, in order, byte for byte. */
export function codeBlocks(answer: string): string[] {
  return [...answer.matchAll(/```[^\n]*\n[\s\S]*?\n```/g)].map((m) => m[0]);
}

export interface StyleVerdict {
  /** What is missing: a kept string, or a code block that is not byte-identical to Off's. */
  missing: string[];
  pass: boolean;
}

/** Judge one answer against the Saver-Off answer: every kept string present, code blocks identical, in order. */
export function judge(off: string, answer: string, keep: readonly string[]): StyleVerdict {
  const missing: string[] = [];
  for (const k of keep) if (!answer.includes(k)) missing.push(`kept: ${k.slice(0, 40)}`);
  const want = codeBlocks(off);
  const got = codeBlocks(answer);
  want.forEach((b, i) => {
    if (got[i] !== b) missing.push(`code block ${i + 1} differs`);
  });
  return { missing, pass: missing.length === 0 };
}

/* ---- memory-index questions ----------------------------------------------------- */

export interface MemoryQuestion {
  id: string;
  question: string;
  /** The note that answers it, and a phrase the opened note must hold. */
  note: string;
  answer: string;
}

const VENDORS = [
  'Harbour Freight Ltd',
  'Northgate Print',
  'Delta Cabling',
  'Kestrel Audit',
  'Oakline Catering',
  'Brightwater IT',
];

/** 200 notes of filler about sites, with the answers hidden among them. */
export function memoryNotes(): { text: string; id: string }[] {
  const out: { text: string; id: string }[] = [];
  for (let i = 0; i < 200; i++)
    out.push({
      id: `n${String(i).padStart(4, '0')}`,
      text: `Site ${i} renews its ${VENDORS[i % VENDORS.length]} agreement in month ${(i % 12) + 1}; the site lead is on rota ${i}. The contract owner reviews the terms each quarter and logs every change in the shared tracker for the finance team, with a note for the next review.`,
    });
  return out;
}

export const MEMORY_QUESTIONS: MemoryQuestion[] = [
  {
    id: 'tide-table',
    question: 'Which tide table does the Mooring project use?',
    note: 'The Mooring project uses the Admiralty tide table, edition 2026.',
    answer: 'Admiralty tide table, edition 2026',
  },
  {
    id: 'invoice-day',
    question: 'On which day are invoices exported?',
    note: 'Invoices are exported on the third working day of each month.',
    answer: 'third working day',
  },
  {
    id: 'preferred-unit',
    question: 'Which units does the user prefer for distances?',
    note: 'The user prefers kilometres for distances and Celsius for temperature.',
    answer: 'kilometres',
  },
  {
    id: 'escalation',
    question: 'Who is the escalation contact for the billing outage?',
    note: 'The escalation contact for the billing outage is Priya Raman on extension 4417.',
    answer: 'Priya Raman on extension 4417',
  },
  {
    id: 'retention-policy',
    question: 'How long are audit logs retained?',
    note: 'Audit logs are retained for 400 days, then purged by the weekly sweep.',
    answer: '400 days',
  },
  {
    id: 'style-guide',
    question: 'Which style guide governs the release notes?',
    note: 'Release notes follow the plain-English style guide, version 3.',
    answer: 'plain-English style guide, version 3',
  },
];
