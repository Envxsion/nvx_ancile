/**
 * ------------------------------------------------------------------
 *  Title    |  Guide: windows, the agents board and surfaces
 *  Ref      |  K5 (Ctrl K explains NVX Ancile from its guide) · WS5a · fleet board · DI3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The guide had no article on floating a window, the
 *           |  agents board or surfaces, so a question about them found
 *           |  nothing. Each article here says only what the app does.
 *  How      |  A chapter loaded with the others (help/lazyGuide.ts).
 *           |  Keystone finds its sentences with the guide's own search
 *           |  and gives them, with their section, to the bar's cheap
 *           |  model, which may not add a feature they do not name.
 *  Note     |  Copy rules: plain, sentence case, British spelling, no
 *           |  em dashes. Keys are for Windows and Linux; a Mac uses
 *           |  Cmd for Ctrl and Option for Alt.
 * ------------------------------------------------------------------
 */

import type { Chapter } from './articles';

export const WORKSPACE_CHAPTER: Chapter = {
  id: 'workspace',
  title: 'Panes, windows and surfaces',
  articles: [
    {
      id: 'floating-windows',
      title: 'Panes and floating windows',
      summary: 'Float a pane into a window, move it, snap it and bring it back.',
      keywords: 'float window pane floating windows snap minimise maximise restore tile move size edge head',
      related: ['palette', 'navigate'],
      body: `Any pane can float as a window over your tiles. Nothing floats until you float it.

### Float a pane

Press **Ctrl Alt F** with a pane in focus, or press **Ctrl K** and choose **Float this pane as a window, or tile the window back**. Do it again on a window to tile it back.

### Move, size and snap

Move a window by its head and size it from any edge. Drag a window to an edge to snap it to a half, a third or a quarter. With a window in focus, **Ctrl Alt Shift H** and **Ctrl Alt Shift L** snap it left and right.

### Minimise and bring back

**Ctrl Alt M** folds a pane, or minimises a window, into the bar. **Ctrl Alt R** brings back the window you minimised last. **Ctrl Alt .** and **Ctrl Alt /** move to the next and previous window.

### On a small screen

Below 1100 px wide windows do not float: they are tabs in the Panes sheet.`,
    },
    {
      id: 'agents-board',
      title: 'The agents board',
      summary: 'Every run across your notebooks in four columns.',
      keywords: 'agents board fleet runs working needs you ended waiting dismiss columns',
      related: ['run-record', 'approvals'],
      body: `The agents board shows every run across your notebooks in one place. Open it with **Ctrl K**, then **Open the agents board as a pane**.

### The four columns

**Needs you** holds what is waiting for your answer, such as an approval. **Working** holds runs in progress. **Ended** holds runs that finished, and a run leaves it only when you dismiss it. **Waiting** holds runs queued for their turn.

### Using it

Open a run to go to it. Answer what needs you where it is: the board uses the same checks as the thread. A run in a private notebook shows a lock, and no notification names it. Below about 760 px the columns become tabs, one column at a time.`,
    },
    {
      id: 'surfaces',
      title: 'Surfaces: cards and charts in answers',
      summary: 'A surface is a small card, chart or choice that sits beside an answer.',
      keywords:
        'surface surfaces card chart table choice action compare figures timeline answer ctrl k visual',
      related: ['palette'],
      body: `A surface is a small card that sits beside the words of an answer: a chart, a table, a comparison, a choice you can pick, or an action card that offers something NVX Ancile can do.

### With no model

Ask **Ctrl K** about your own data and it draws the answer from NVX Ancile's records, and no model is asked. "Spend by model this week" draws a chart. "My runs today" draws a table. The line under it says where it came from.

### From a model

For a question that needs words, the cheapest model that can answer may add one surface after its words. An action card is a preview of what a button will do: pressing it asks the permission check first, and it never runs on its own.

### Keeping one

**Open as a thread** keeps the answer and its surface in a new thread of its own.`,
    },
    {
      id: 'keystone-answers',
      title: 'What Ctrl K can do with a question',
      summary: 'Find, run, chain, answer and draw from the one box.',
      keywords: 'ctrl k keystone question answer explain visual weather chain command what can it do',
      related: ['palette', 'surfaces'],
      body: `**Ctrl K** finds things, runs commands, answers questions and draws a visual where one helps.

### Ask for something to be done

Type a request such as "switch to dark mode". It shows what will happen first, and Enter does it. A chain such as "threads about drift › export as Markdown" runs one step at a time.

### Ask a question

A question gets a short answer from the cheapest model that can give it, with sources from your search. Questions about NVX Ancile itself are answered from this guide, and the answer names the section it came from.

### Ask for a picture

Your own spend and runs, and the weather in a place, are drawn with no model. The weather comes from Open-Meteo and only the place name is sent. **Online lookups** in Settings turns this off, and a private notebook never looks anything up.`,
    },
  ],
};
