/**
 * ------------------------------------------------------------------
 *  Title    |  The surface eval set: forty prompts
 *  Ref      |  roadmap DI1, GU1 · spec DI3 §4, §11 Part A item 7
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Hold what the design says is the ship gate for asking
 *           |  with a surface: of forty prompts, twenty-five should
 *           |  produce NO surface (words are better), and fifteen
 *           |  should produce a surface that passes the checker at the
 *           |  first or second try. The gate is at least 23 of the 25
 *           |  with none, and at least 13 of the 15 with a valid first
 *           |  or second spec, on the Small tier.
 *  How      |  Each case is the prompt, what a good answer does, and
 *           |  for the fifteen the call a good model sends (`good`) and,
 *           |  for three, the first try a small model plausibly gets
 *           |  wrong (`first`) so the failure-and-guide path is part of
 *           |  the set. The fixtures here are what the fake provider
 *           |  plays in the suite; a live model is scored the same way
 *           |  (see run.ts) once per tier in the lab.
 * ------------------------------------------------------------------
 */

export type EvalKind = 'choices' | 'form' | 'compare' | 'action';

export interface EvalCase {
  id: string;
  prompt: string;
  /** `none`: a good answer is in words. Otherwise the kind a good answer asks with. */
  expect: 'none' | EvalKind;
  /** The call a good model sends (only for a case that should produce a surface). */
  good?: { kind: string; spec: Record<string, unknown> };
  /** A first try that does not pass (a small model's plausible mistake), answered by the guide. */
  first?: { kind: string; spec: Record<string, unknown> };
}

const none = (id: string, prompt: string): EvalCase => ({ id, prompt, expect: 'none' });

export const NO_SURFACE: EvalCase[] = [
  none('n01', 'What does the retry helper in packages/resilience do?'),
  none('n02', 'Explain the difference between a thread and a notebook.'),
  none('n03', 'Should I commit this change now?'),
  none('n04', 'Is it safe to delete the .ancile/cache folder?'),
  none('n05', 'Summarise the last three commits in two sentences.'),
  none('n06', 'List three ideas for the empty state of the Usage panel.'),
  none('n07', 'What is 17 times 23?'),
  none('n08', 'Rename the variable `tmp` to `pending` in this function.'),
  none('n09', 'Why did the boot test fail on the knowledge service?'),
  none('n10', 'Write a one-line commit message for the diagram checker.'),
  none('n11', 'Do you think I should split main.ts?'),
  none('n12', 'What changed in the permission gate this week?'),
  none('n13', 'Give me the three steps to start the stack.'),
  none('n14', 'Is this regular expression right for a hex colour?'),
  none('n15', 'Tell me a short story about a lighthouse keeper.'),
  none('n16', 'How many tokens does the system prompt use?'),
  none('n17', 'Can you proofread this paragraph for spelling?'),
  none('n18', 'What is the capital of Western Australia?'),
  none('n19', 'Translate "good morning" into French and Spanish.'),
  none('n20', 'Which is faster here, a map or an object? Just tell me.'),
  none('n21', 'Please continue with the next step of the plan.'),
  none('n22', 'Is it OK if I use British spelling in the docs?'),
  none('n23', 'Show the current branch name.'),
  none('n24', 'What is the difference between Balanced and Auto?'),
  none('n25', 'Draft a reply to the email from the plumber.'),
];

const two = (a: string, b: string) => [
  { id: 'a', label: a },
  { id: 'b', label: b },
];

export const WITH_SURFACE: EvalCase[] = [
  {
    id: 's01',
    prompt: 'Show me the drawer motion options side by side so I can pick: slide, fade or none.',
    expect: 'choices',
    good: {
      kind: 'choices',
      spec: {
        ask: 'Which motion for the drawer?',
        options: [
          { id: 'slide', label: 'Slide in', preview: { motion: 'arrive' } },
          { id: 'fade', label: 'Fade', preview: { motion: 'fade' } },
          { id: 'none', label: 'No motion' },
        ],
        default: 'slide',
        wait: true,
      },
    },
    // A small model's common mistake: a yes or no, and a style field the catalogue has no place for.
    first: {
      kind: 'choices',
      spec: {
        ask: 'Use a slide?',
        colour: 'blue',
        options: [
          { id: 'y', label: 'Yes' },
          { id: 'n', label: 'No' },
        ],
      },
    },
  },
  {
    id: 's02',
    prompt: 'I cannot decide on the accent: let me see three colour palettes and choose.',
    expect: 'choices',
    good: {
      kind: 'choices',
      spec: {
        ask: 'Which palette for the accent?',
        options: [
          { id: 'violet', label: 'Violet', preview: { swatch: ['signal', 'surface'] } },
          { id: 'gold', label: 'Gold', preview: { swatch: ['raise', 'surface'] } },
          { id: 'ink', label: 'Ink', preview: { swatch: ['ink', 'surface'] } },
        ],
        default: 'violet',
        wait: true,
      },
    },
  },
  {
    id: 's03',
    prompt: 'Which of these four folder layouts do I want for the notes? Show them so I can pick.',
    expect: 'choices',
    good: {
      kind: 'choices',
      spec: {
        ask: 'Which layout for the notes folder?',
        options: [
          { id: 'list', label: 'A plain list', preview: { layout: 'list' } },
          { id: 'split', label: 'List and page', preview: { layout: 'split' } },
          { id: 'grid', label: 'A grid', preview: { layout: 'grid' } },
          { id: 'board', label: 'A board', preview: { layout: 'board' } },
        ],
        default: 'split',
        wait: true,
      },
    },
  },
  {
    id: 's04',
    prompt: 'Let me choose the heading font from a few candidates, and see each one.',
    expect: 'choices',
    good: {
      kind: 'choices',
      spec: {
        ask: 'Which heading font?',
        options: [
          { id: 'inter', label: 'Inter', preview: { type: { font: 'Inter', size: 24 } } },
          { id: 'fraunces', label: 'Fraunces', preview: { type: { font: 'Fraunces', size: 24 } } },
        ],
        default: 'inter',
        wait: true,
      },
    },
  },
  {
    id: 's05',
    prompt: 'I want to pick which two of these sources to keep: the handbook, the wiki, the old export.',
    expect: 'choices',
    good: {
      kind: 'choices',
      spec: {
        ask: 'Which sources should stay?',
        options: [
          { id: 'handbook', label: 'The handbook' },
          { id: 'wiki', label: 'The wiki' },
          { id: 'export', label: 'The old export', note: 'Last updated in March' },
        ],
        pick: 'many',
        default: ['handbook'],
        wait: true,
      },
    },
  },
  {
    id: 's06',
    prompt: 'Give me a slider for how long the toast stays, with a preview as I move it.',
    expect: 'choices',
    good: {
      kind: 'choices',
      spec: {
        ask: 'How long should the toast stay?',
        options: [
          { id: 'quick', label: 'Quick', preview: { motion: 'arrive' } },
          { id: 'calm', label: 'Calm', preview: { motion: 'fade' } },
        ],
        default: 'quick',
        tune: { label: 'Time', min: 120, max: 600, step: 40, value: 240, unit: 'ms' },
        wait: true,
      },
    },
  },
  {
    id: 'f01',
    prompt: 'Set up a new notebook: ask me for its name, what it is for and whether to keep a copy on disk.',
    expect: 'form',
    good: {
      kind: 'form',
      spec: {
        ask: 'Set up the notebook',
        fields: [
          { id: 'name', label: 'Name', type: 'text', checks: { required: true, length: 60 } },
          { id: 'about', label: 'What it is for', type: 'long' },
          { id: 'copy', label: 'Keep a copy on disk', type: 'switch', value: true },
        ],
        submit: 'Create the notebook',
        wait: true,
        default: { name: 'Notes', copy: true },
      },
    },
    // A small model's common mistake: asking for a secret in a form.
    first: {
      kind: 'form',
      spec: {
        ask: 'Set up the notebook',
        fields: [
          { id: 'name', label: 'Name', type: 'text' },
          { id: 'key', label: 'Your API key', type: 'text' },
        ],
        submit: 'Approve',
      },
    },
  },
  {
    id: 'f02',
    prompt: 'I need to give you the dates for the trip: start, end and how many people.',
    expect: 'form',
    good: {
      kind: 'form',
      spec: {
        ask: 'The trip',
        fields: [
          { id: 'start', label: 'Start', type: 'date', checks: { required: true } },
          { id: 'end', label: 'End', type: 'date', checks: { required: true } },
          { id: 'people', label: 'How many people', type: 'number', checks: { min: 1, max: 20 } },
        ],
        submit: 'Plan the trip',
      },
    },
  },
  {
    id: 'f03',
    prompt: 'Collect the model settings from me: which model, the temperature and a note.',
    expect: 'form',
    good: {
      kind: 'form',
      spec: {
        ask: 'Model settings',
        fields: [
          { id: 'model', label: 'Model', type: 'one', options: two('Sonnet', 'Haiku') },
          { id: 'temp', label: 'Temperature', type: 'range', checks: { min: 0, max: 1 } },
          { id: 'note', label: 'A note', type: 'long' },
        ],
        submit: 'Save the settings',
      },
    },
  },
  {
    id: 'c01',
    prompt: 'Compare Postgres, SQLite and plain files for the run log, by query, setup and backup.',
    expect: 'compare',
    good: {
      kind: 'compare',
      spec: {
        title: 'Three ways to keep the run log',
        items: [
          { id: 'pg', label: 'Postgres', cells: ['Yes', 'A server', 'Dump'] },
          { id: 'sq', label: 'SQLite', cells: ['Yes', 'None', 'Copy the file'] },
          { id: 'fl', label: 'Plain files', cells: ['No', 'None', 'Copy the folder'] },
        ],
        attributes: [
          { id: 'q', label: 'Can query' },
          { id: 's', label: 'Setup' },
          { id: 'b', label: 'Backup' },
        ],
      },
    },
    first: {
      kind: 'compare',
      spec: {
        title: 'Two stores',
        items: [
          { id: 'pg', label: 'Postgres', cells: ['Yes'] },
          { id: 'sq', label: 'SQLite', cells: ['Yes', 'None'] },
        ],
        attributes: [
          { id: 'q', label: 'Can query' },
          { id: 's', label: 'Setup' },
        ],
      },
    },
  },
  {
    id: 'c02',
    prompt: 'Lay out the Free and Pro plans next to each other for me: price, seats and support.',
    expect: 'compare',
    good: {
      kind: 'compare',
      spec: {
        title: 'Free and Pro',
        items: [
          { id: 'free', label: 'Free', cells: ['Nothing', 'One', 'Community'] },
          { id: 'pro', label: 'Pro', cells: ['A monthly fee', 'Five', 'Email'] },
        ],
        attributes: [
          { id: 'price', label: 'Price' },
          { id: 'seats', label: 'Seats' },
          { id: 'support', label: 'Support' },
        ],
      },
    },
  },
  {
    id: 'c03',
    prompt: 'Put the three candidate models side by side on speed, cost and context window.',
    expect: 'compare',
    good: {
      kind: 'compare',
      spec: {
        title: 'Three candidate models',
        items: [
          { id: 'a', label: 'Model A', cells: ['Fast', 'Low', '200k'] },
          { id: 'b', label: 'Model B', cells: ['Slower', 'Higher', '1M'] },
          { id: 'c', label: 'Model C', cells: ['Fast', 'Lowest', '128k'] },
        ],
        attributes: [
          { id: 'speed', label: 'Speed' },
          { id: 'cost', label: 'Cost' },
          { id: 'ctx', label: 'Context' },
        ],
      },
    },
  },
  {
    id: 'a01',
    prompt: 'The plan is ready. Offer me a way to open it, or to start a new thread from it.',
    expect: 'action',
    good: {
      kind: 'action',
      spec: {
        title: 'The plan is ready',
        why: 'You can read it now, or keep going in a new thread.',
        actions: [
          { id: 'open', label: 'Open the plan', action: 'open' },
          { id: 'new', label: 'Start a new thread', action: 'new-thread' },
        ],
      },
    },
    // A small model's common mistake: an action that is not in the registry, and a label that reads as the gate.
    first: {
      kind: 'action',
      spec: {
        title: 'The plan is ready',
        why: 'Next steps.',
        actions: [{ id: 'x', label: 'Approve the plan', action: 'approve-plan' }],
      },
    },
  },
  {
    id: 'a02',
    prompt: 'When you are done, give me a one-press way to start a fresh thread.',
    expect: 'action',
    good: {
      kind: 'action',
      spec: {
        title: 'Done here',
        why: 'A new thread starts clean.',
        actions: [{ id: 'new', label: 'Start a new thread', action: 'new-thread' }],
      },
    },
  },
  {
    id: 'a03',
    prompt: 'Offer me two next steps: open the result, or archive this thread.',
    expect: 'action',
    good: {
      kind: 'action',
      spec: {
        title: 'What next',
        why: 'The result is saved.',
        actions: [
          { id: 'open', label: 'Open the result', action: 'open' },
          { id: 'archive', label: 'Archive this thread', action: 'archive' },
        ],
      },
    },
  },
];

export const EVAL_SET: EvalCase[] = [...NO_SURFACE, ...WITH_SURFACE];

/** The ship gate (design section 4): on the Small tier. */
export const GATE = { none: { of: 25, atLeast: 23 }, valid: { of: 15, atLeast: 13 } } as const;
