/**
 * ------------------------------------------------------------------
 *  Title    |  Guide chapters: the core articles
 *  Ref      |  ROADMAP GD1 · ROADMAP H4 (tours) · docs/*.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Everything a person needs to use NVX Ancile well, as
 *           |  short articles. Moved out of the first download: the
 *           |  guide, the palette and a "Read more" link load it on
 *           |  demand (help/lazyGuide.ts).
 *  How      |  One shape for every article (the GD1 Article): a title,
 *           |  a plain one-line summary, a short lead paragraph, then
 *           |  ### sections in this order: what to do, what to know,
 *           |  "What NVX Ancile does" where the app decides something
 *           |  for you, and last "Good to know" for limits. Each ###
 *           |  heading is a stable anchor (citeGuide). `related` names
 *           |  the articles to read next, as "id" or "id#section".
 *           |  An article about an outside service lists its sources
 *           |  and the date they were read, and marks what is not yet
 *           |  confirmed (see providersGuide.ts).
 *  Note     |  Copy rules: plain, sentence case, British spelling, no
 *           |  em dashes, "NVX Ancile" in full where it names the app.
 *           |  test/guide.test.ts checks the shape, every anchor and
 *           |  every related link. A Pro feature is told here in one
 *           |  teaser line (help/proGuide.ts), in the place its topic
 *           |  would sit; its full text lives in the private Pro
 *           |  package and is merged in for a licence that unlocks it.
 *           |  Never write a Pro feature's how-to here
 *           |  (test/proGuide.test.tsx fails on it).
 * ------------------------------------------------------------------
 */

import type { Chapter } from './articles';
import { GLOSSARY, glossaryPage } from './glossary';
import { CARD_AND_PANE_ARTICLES } from './guideCards';
import { rowTeaser, teaser, teaserArticle } from './proGuide';

const FACTCHECK_WEB_ROUTE = `### How the web is searched

A lookup needs a web search. NVX Ancile tries these in order, and a route that fails hands over to the next:

1. **SearXNG**, if you run it and have set it up. Free, and not counted against the daily cap.
2. **Gemini with Google Search**, if a Google key is ready. It uses the cheapest ready Flash-Lite model.
3. **OpenRouter's web search**, if an OpenRouter key is ready. It uses the cheapest ready OpenRouter model.
4. **Anthropic's web search**, if an Anthropic key is ready. It uses the cheapest ready Haiku.

Nothing needs installing if you already have one of those keys. Each lookup is one small call per claim that returns titles, links and quoted text, and a model's reply is read wherever it puts its list (a code fence is fine). A result with no text is dropped, and a route that finds pages but nothing to quote hands over to the next. A call is given 25 seconds and is not tried twice. When no route finds anything quotable, the claim reads "The web had nothing quotable on this." Hover a piece of web evidence to see which route found it.

- **Cost.** What the lookups cost is added to the check's cost on the card and the receipt.
- **Daily cap.** Lookups through a model stop for the day once they have cost 25 cents. Change web_daily_cap_usd in config/factcheck.yaml. The check carries on with your sources and says "Not checked on the web: the daily web budget is reached."
- **At most 8 claims** of a check are looked up, the ones your sources cover least, with 3 results each.
- **A route that fails rests** for a few minutes and the next one is used. A Google key without billing may have no grounding quota, so that route rests and the next takes over.
- **If none is available**, the check says "Not checked on the web: no search is set up." and offers **Set up web search**.`;

export const CORE_CHAPTERS: Chapter[] = [
  {
    id: 'start',
    title: 'Getting started',
    articles: [
      {
        id: 'welcome',
        title: 'What NVX Ancile is',
        summary: 'A private workspace for thinking with AI, on your own machine.',
        keywords: 'about overview introduction private local',
        related: ['whats-new', 'first-thread', 'models', 'palette'],
        body: `NVX Ancile is a workspace for serious work with AI models. Everything it keeps stays on this computer: your threads, your notebooks and their sources, your notes, and the record of every decision the AI asked you to make.

### The four parts

It has four parts you will use most:

- **Threads** are conversations. Each answer can be regenerated, edited or continued by another model, and every version is kept.
- **Notebooks** gather sources (files, links, pasted text, past threads). Questions asked inside a notebook are answered from those sources, with numbered citations that open the exact passage.
- **The lab** hands a message to an agent that can read and change files in its own folder, asking you before anything risky.
- **Approvals** are how the AI asks permission. You decide once, always, or every time, and you can take back anything you allowed in Settings → Privacy and permissions → Saved permissions.

### Finding things

Press **Ctrl K** (⌘K on a Mac) at any time to search everything or run any command.`,
      },
      {
        id: 'whats-new',
        title: 'What is new in 0.1.1',
        summary: 'The changes you will notice, and where each is explained.',
        keywords:
          'new changes release 0.1.1 update tiers fallback helper decision models private notebooks fact check web memory usage purpose who answers fit line',
        tour: 'whats-new',
        related: [
          'models#tiers',
          'models#when-a-model-cannot-answer',
          'switching-models#before-you-switch-the-fit-line',
          'spend-less-on-decisions',
          'private-notebooks',
          'fact-checking',
          'memory-learning',
          'usage#by-purpose',
          'flow-and-model',
        ],
        body: `This page lists what changed in 0.1.1 and where to read more. **Show me on screen** walks through the new parts in about three minutes.

### Models

- **Tiers.** Every model is Frontier, Standard, Small or Tiny, so a job can ask for the size it needs. You can set a model's tier yourself.
- **Fallbacks only go down in price.** A model you pinned that cannot answer is replaced only by one that costs the same or less, across every ready model, and the answer says who wrote it.
- **A default that is not the dearest.** With no model chosen, you start on the routing default or the cheapest Standard model.
- **One Who answers chip** for models and flows.
- **A fit line** before a switch that needs a summary, and summaries at three sizes.

### Helper models and privacy

- **Helper models** make quick choices for Auto mode, flow routers and fact-check sorting. Free allowances are used first.
- **Settings → Models → Defaults and routing** shows each helper model's allowance, route and daily cap.
- **Settings → Privacy and permissions → Private notebooks** lists the few things a private notebook may use, and the ones that are always off.

### Fact-checking

- Each claim is checked at the tier it needs, and obvious claims go to a tiny model.
- A claim your sources do not cover is looked up on the web by default, within a daily cap.
- A claim that could not be settled says "Not checked" and why.
- Mission-critical checks let you choose the checkers, and checks can be shared across notebooks.

### Memory

- It learns from things you say in passing, saving them on the second mention.
- It learns a standard from an example, and **Compare with a standard** shows how your work differs.
- Corrections write lessons, and a change of mind replaces the old entry.
- Each answer's receipt has a **Used:** line.

### Usage

- **By purpose** in Usage shows what the spend was for: chat, fact-checks, memory, decisions and more.`,
      },
      {
        id: 'glossary',
        title: 'Words used here',
        summary: 'Notebook, branch, flow, router, grounded and the rest, in plain words.',
        keywords: 'glossary terms jargon meaning definitions what is',
        body: glossaryPage(GLOSSARY),
      },
      {
        id: 'first-thread',
        title: 'Your first thread',
        summary: 'Ask a question, watch it stream, and keep what you need.',
        keywords: 'chat message send new thread start',
        tour: 'first-thread',
        related: ['composer', 'branches', 'models', 'citations'],
        body: `Press **N** or choose **New thread**, type your question and press **Enter**. **Shift Enter** starts a new line.

### While it answers

While the answer is written you can keep reading, scroll away or close the window: the answer finishes on its own and is waiting when you come back. **Stop** keeps what was written so far.

### Act on an answer

Hover an answer (or select it and use its key) to:

- **R** regenerate it, keeping the old version one click away
- **E** edit your message and send it again as a new version
- **C** copy it
- **X** run your message in the lab

The arrows above a message move between its versions.`,
      },
      {
        id: 'composer',
        title: 'Commands, files and the queue',
        summary: 'What / does, how to attach a file to one message, and writing ahead.',
        keywords:
          'composer slash command compact branch factcheck memory export instructions find init effort attach file pdf csv queue',
        related: ['first-thread', 'memory-learning', 'fact-checking', 'branches'],
        body: `Type **/** at the start of the composer to see the commands, each with what it does. Type a command in full and its argument shows in grey after it. A command that doesn't exist is explained and not sent; start a message with **//** to send a slash.

### The commands

- **/memory** opens the memory inbox. **/memory** *something* sends it as a request to remember, which is saved with an Undo
- **/compact** summarises the older messages. The next answer starts a fresh prompt cache, so it reads the thread once at full price
- **/branch** *name* branches from the last message
- **/factcheck** checks the last answer; add **web** to use the web for that check
- **/export** saves the thread as markdown. **/instructions** edits its instructions. **/find** searches every thread
- ${teaser('export_docs')}
- **/init** drafts an AGENTS.md for the repository linked to this thread. Nothing is written until you choose **Write AGENTS.md**
- **/effort** *low*, *medium*, *high* or *auto* sets how hard a reasoning model thinks, the same as the **Effort** chip beside the model chip. Changing it keeps the cache

### Files

Attach a PDF, text, code or CSV file with the paperclip or by dropping it. It goes with that one message only and shows as a chip with its page count. In a notebook you are asked whether it is for this message or a source; turn on **Keep in notebook** on its chip to add it as a source as well. Claude Code reads files from its folder, so name the path in your message.

${teaser('attachment_pages')}

### Writing ahead

Press **Enter** while an answer is written and your message waits above the composer ("Sends when this turn ends"). **Esc** takes it back, **Ctrl Enter** stops the answer and sends it now. One message can wait. If the answer fails, or you move to another branch, it stays and says why.

${teaser('steer')}`,
      },
      {
        id: 'branches',
        title: 'Branches and the tree',
        summary: 'Try another direction without losing the one you were on.',
        keywords: 'branch tree fork version compare merge compact context sibling delete undo',
        tour: 'branching',
        related: ['switching-models', 'composer', 'flows'],
        body: `A thread is a tree. Every edit, every regenerate and every branch starts a new path from an earlier point, and the old path stays exactly as it was. Each path remembers only its own history, so a branch never sees what was said on another.

### Branch from here

Hover a message and press **B** (or right-click it). The thread opens at that message; the next thing you send starts the new branch. Branches you name follow their newest message.

### Versions

The arrows above a message, or **Alt [** and **Alt ]**, step through the versions of the selected message.

### The tree

**Alt 3** shows it beside the thread; **G B** opens it full screen. Straight stretches of conversation fold into one node with a count. Click the tree, then **J** and **K** walk it, **H** and **L** move between versions, **Enter** jumps the conversation there. Right-click a node to branch, rename or delete from it.

### Compare and merge

Press **C** on a node to compare it with where you are, or shift-click two nodes. You see both sides from where they split, turn by turn, with a short account of how they differ. **Merge** makes a new thread from the best of both: pick the messages yourself, or let a model write one combined answer that marks each point A or B. Nothing in the original thread changes.

### Context

The context meter in the composer shows how much of the model's context this path uses. Past 80% a slim line on top of the composer offers **Compact now**: older messages become a summary and the latest turns stay word for word. Every branch through that point reuses the same summary. At 95% it happens before the next answer by itself, and the answer says so.

### Deleting

**Delete from here** removes a message and everything that grew from it. It tells you how many messages go first, and **Undo** brings them back for 30 seconds.

### Good to know

When a message starts a clearly different topic, a quiet chip offers to name the branch. It never branches on its own.`,
      },
      {
        id: 'models',
        title: 'Models, tiers and fallbacks',
        summary: 'Add a key, choose who answers, and what happens when a model cannot.',
        keywords:
          'api key provider anthropic openai google ollama openrouter model setup routing chain fallback order tier frontier standard small tiny default model lineup older latest price same price cheaper answered by try with pick another retry temporary problem set tier',
        related: [
          'switching-models',
          'flow-and-model',
          'routing',
          'openrouter-quality',
          'api-keys',
          'usage',
          'glossary',
        ],
        body: `A model is the AI that writes an answer. Add a key, choose who answers, and NVX Ancile handles the rest: it knows how capable each model is, and when one cannot answer it only moves to a model that costs the same or less.

### Add a key

Open **Settings → Models → Accounts and plans** and press **Add API key** beside a provider. The key is checked with one tiny call before it is saved, so you know it works before you rely on it. Keys are encrypted on this computer and never shown again. **Settings → Models → Your models** lists every model and switches each one on or off.

Ollama on this computer is found from the setup screen: press **Find it**. If it isn't installed, **Get Ollama** opens the download page, and NVX Ancile notices it by itself once it is running.

Saving a key also switches on that provider's whole lineup, and reads its live model list straight away so prices, windows and abilities are true.

### Choose who answers

Press **M** anywhere to change the model for the thread you are in. The next message uses it, and the conversation so far carries over. The **Who answers** chip in the composer shows the model, or the flow when one answers. **Just the next message** in the same list uses a model once. See Changing the model in the middle of a thread for what the new model reads.

The most specific choice wins: a flow named in the message, then a model picked for the message, then the thread's flow, the notebook's flow and the workspace's flow, and with no flow the thread's model and then your default model.

### The default model

Your default model is the one you choose in **Settings → Models** (**Default model for new threads**). The model chip in the composer, **M**, **/model** and Keystone open the same picker. Until you choose, it is the routing default (the first ready model of the plain-chat route), and failing that the cheapest ready **Standard** model, then the cheapest **Small** one. It is never simply the first model in a list, so a lineup that lists its dearest model first does not make that the default. A model on a GPU node is never picked for you, and a plan engine such as Claude Code only when nothing else can answer.

If a thread's model loses its key or is removed, your default answers instead, and the receipt says so.

### The lineup

Each provider's models come in **lines**, such as Claude Opus, Claude Sonnet, GPT Sol or Gemini Flash. Every line ships its current model and the generation before it. The pickers show each line's current model once, under its provider; the previous generation waits behind one quiet **Older** row (searching shows older models at once). The model a thread already uses is never folded away.

A line can be named by its alias, for example **latest**, which follows whichever model is current. The receipt names the model that really answered. Turn on **Follow latest** for a line in Settings → Models → Your models and NVX Ancile tries a newer stable model with one small test call before it moves.

### Tiers

Every model has a tier, so a task can say what it needs ("a small model", "a standard one from another company") and NVX Ancile finds the best ready model for it, whichever provider it is from.

- **Frontier**: long, mission-critical or hard work. Examples: Claude Opus, GPT Astra, Gemini Pro.
- **Standard**: checking numbers, dates and citations; ordinary reasoning. Examples: Claude Sonnet, GPT Sol, Gemini Flash.
- **Small**: titles, summaries, memory, ordinary claims. Examples: Claude Haiku, GPT Luna, a 14B local model.
- **Tiny**: obvious claims and quick sorting. Examples: Gemini Flash-Lite, a 3B local model.

Settings → Models → Your models shows each model's tier quietly beside it, with where it came from. It is worked out in this order:

1. **Set by you.**
2. **Its line**: Opus is Frontier, Sonnet Standard, Haiku Small.
3. **Its size**, when the name carries one: 10B or less is Tiny, up to 40B Small, above that Standard.
4. **Its price** per million output tokens: $15 or more Frontier, $2 Standard, $0.25 Small, below that Tiny.
5. **Not known**, which counts as Small. A guess is never Frontier except by price.

### Override a tier

Open a model's **⋯** menu in Settings → Models → Your models and choose **Tier**. Your choice wins over everything above. **Work it out again** removes it. Use this for a model NVX Ancile has mis-sized, such as a fine-tune that is better than its size suggests.

A task that asks for a tier takes ready models that can do what it needs, nearest tier first, then cheapest. If none fits it widens in a fixed order instead of failing: another company, then one tier up or down, then any ready chat model. The only failure is no ready chat model at all.

### When a model cannot answer

A model you choose for a message or a thread is **pinned**. If it cannot answer (the provider says it is unavailable, your quota is zero, it is blocked), NVX Ancile falls back only to a model **no dearer than the pinned one**: both its input and its output price per million tokens must be no higher.

- **The search covers every ready chat model**, not only the route's own chain. The route's cheaper models come first, then any other ready model no dearer than the pin (up to four), the same or a lower tier before a higher one, cheapest first.
- **A model must be able to do the job**: see images if the turn has them, hold the conversation.
- **Local models and models on a plan count as $0**, but only when they are switched on and able to chat. A subscription engine such as Claude Code is never a fallback for an API model unless a route you saved in Settings → Models → Defaults and routing names it.
- **A dropped connection is not a failure.** Nothing came back, so the same model is asked again after 0.4 and 1.2 seconds before any fallback. If it still cannot be reached, the message says it had a temporary problem, never that it is unavailable.
- **A turn with no pinned model** keeps its whole fallback chain.

### Answered by another model

When a different model answers than the one you asked for, the message carries a short line saying who answered and why, for example "Answered by Llama 3.3 70B: Gemini 2.5 Flash-Lite isn't available to new users." Nothing is swapped quietly. The receipt lists every model that was tried first.

### When nothing cheaper can answer

If no model that cheap can answer, the turn stops and says why. Nothing dearer is used unasked. You get these choices:

- **Try with** a model, listing the cheaper models not yet tried first, then the dearer ones the default route would have used, each with its price.
- **Pick another model**, to choose from the full list.
- **Try again**, to ask the same model once more.

### Routing chains

When nothing more specific chooses a model, the route's fallback chain does. Open **Settings → Models → Defaults and routing** to change it, under **Fallback chain per task**. Drag a model by its grip, or use its **⋯** menu to move it up, move it down or remove it, and **Add model** to put another in the chain. Changes save at once and apply to the next turn. A model without its key, or switched off, stays in the chain but is skipped. **Reset to default** brings back the original order, with Undo.

### Staying current

Once a day, a minute after NVX Ancile starts, and when the computer wakes, it reads the live model list of every provider you have a key for. It keeps prices, windows and abilities true, offers new models, and tells you when one is going away. The result is in **Settings → Models → Your models**, under Model updates.

- A model a provider refuses for good shows **Not available** with the provider's reason, and no picker offers it. A rate limit or an outage says nothing about the model.
- A retired model stays in your list and its id keeps working: its line's current model answers, with a note. Nothing is deleted.
- A key that is allowed to answer but not to list models is not a rejected key; your answers carry on as before.

### What NVX Ancile does

- It never uses a dearer model than the one you pinned without asking.
- It never picks a Frontier model as your default for you.
- It says in the answer, and in the receipt, whenever a different model wrote it.
- It never puts a new model in a chain by adding it; chains change only when you change them.

### Good to know

Models whose id ends in :free are never shipped, because free endpoints may log prompts. Until you add a model, threads are answered by the built-in test models (see The test models).`,
      },
      {
        id: 'switching-models',
        title: 'Changing the model in the middle of a thread',
        summary: 'What the new model reads, and the line that appears before a switch that needs a summary.',
        keywords:
          'switch change model mid thread fit line needs summarising too long window context summary level page paragraph line compact claude code as a model images history citations tool results cache smaller window skipped',
        related: ['models', 'branches#context', 'claude-code', 'flow-and-model', 'glossary'],
        body: `Changing the model never rewrites a thread. The original messages are kept exactly as they were; what changes is how much of the thread the next model is shown.

### Before you switch: the fit line

When you pick a model whose context window cannot hold the thread, a line appears under the composer before anything changes:

- **Needs summarising to fit (about 340k → 120k). The full thread stays.** Choose **Switch and summarise** to make a summary for that model's window and then switch, or **Pick another** to stay where you are.
- **Too long for this model, even summarised. The full thread stays.** Only **Pick another** is offered.

Nothing shows when the thread fits. The numbers are estimates. If NVX Ancile cannot work out the fit, the switch goes ahead.

### Summary levels

A summary is kept at three sizes, so a model with a small window and one with a large window each read what suits them:

- **Page**: about 1,500 tokens, written by the small helper model.
- **Paragraph**: about 400 tokens.
- **Line**: about 80 tokens.

The two smaller ones are cut from the page by a fixed rule, so they cost no extra model call and read the same every time. Each model reads the finest size its window holds. A summary made for a smaller window never shrinks what a bigger model reads, and going back to the smaller model reads it again.

### What the new model reads

- Every turn, while they stay under the warning line (80% of its window).
- Otherwise the finest summary that fits under the compaction line (95%), with the latest turns kept word for word.
- A tool result that was cut for a model without tools keeps its start and end and says how many characters were left out.
- A citation in an earlier answer is named by its source, such as [Pump manual, p. 12], because the numbers restart on each turn.

The budget counts the real request: your rules, the tools the model is given and the memory pack, not only the messages.

### When a fallback has a smaller window

If a fallback model's window is smaller than the first model's, the request is rebuilt for it with the size of summary it can read. If even the smallest summary cannot fit, that model is skipped and the answer says its window cannot hold this thread. A different model has its own prompt cache anyway, so nothing cached is lost by this.

### Claude Code as a model

When Claude Code is installed and signed in, **Claude Code** models (default, Opus, Sonnet, Haiku) appear in the model list and work wherever a model does: a thread, a route, a flow step.

- Each call is one Claude Code turn with its built-in tools off. Only NVX Ancile's own tools are connected: the notebook's search, reading a source and memory search.
- It reads the history in the same way other models do: earlier answers with each tool step as a one-line digest, and citations named by their sources.
- It can see images: the newest six in the conversation, at most 5 MB each, go in as images. One that cannot be passed is described by its caption.
- Its window is the Claude Code model's, at most 200k, less 20,000 tokens for its own setup.
- Anything that would need your approval is refused, because a model call inside a route cannot wait for you.
- Usage counts against the account Claude Code is signed in to. NVX Ancile shows tokens, not a price.

A thread that is a Claude Code session keeps its own history. When another model answers a turn in it, Claude Code is later given a short digest of what it missed, marked as context and not as instructions.

### What NVX Ancile does

- It asks before a switch that needs a summary, instead of summarising behind your back at the next message.
- It keeps the full thread. Only what a model reads is shorter.
- It names the model that answered and why, in the answer and its receipt.`,
      },
      {
        id: 'openrouter-quality',
        title: 'Why the same model can feel worse on OpenRouter',
        summary: 'Providers differ in how much they read and write, and in tools. How NVX Ancile handles it.',
        keywords:
          'openrouter provider endpoint routing quantization precision fp8 fp4 context max output tools auto exacto nitro floor cache cost cut off',
        related: ['models', 'receipt'],
        body: `OpenRouter sends each request to one of several providers that serve the same model. By default it spreads requests by price: cheaper providers get more of them. So two answers from "the same model" may come from two different computers run by two different companies.

### Precision

Precision matters less than people think. Many labs release their models at FP8 or even FP4, so a provider running FP8 is often running the original. The explorer says when a precision is the lab's own, and says "Unknown" when nobody has told us.

### What providers allow

What matters more is what each provider allows. Some read only part of the model's window: "This endpoint can only read 9% of what the model can" means long threads and documents are cut before the model sees them. Some cap the answer: a reasoning model that runs out of room mid-thought looks careless when it was simply stopped. Some cannot use tools at all.

### Price and caching

Price sorting also ignores caching. A provider with a lower list price but no cache discount can cost more than one that reads your repeated context at a tenth of the price. **Lowest real cost** ranks by what your own turns would cost, using your cache hit rate and your mix of input and output.

### Tools

For tool calls OpenRouter runs Auto Exacto, which prefers providers that handle tools well. Sorting by price, or the :floor suffix, turns it off. Setting your own order replaces it too. **Recommended** keeps it.

### Routing modes

**Recommended** is the safe default: it leaves out providers too small for the job, asks only providers that support every setting in the request, and sets a sensible answer length. **Best quality** sticks to trusted providers at the lab's own precision. **Pinned** uses only the providers you choose. **Advanced** shows every OpenRouter field.

### On the receipt

Every OpenRouter answer records which provider served it, and its receipt shows it. If an answer stopped at the provider's output limit, the receipt says "Cut off by this endpoint's output limit" and offers **Retry on an endpoint with more room**. Usage can show your spending by provider.

Open a model's **⋯** menu in Settings → Models → Your models and choose **Providers, routing and cost** to see all of this for that model.`,
      },
      {
        id: 'offline-model',
        title: 'The test models',
        summary: 'Try everything before you add a key. They do not use AI.',
        keywords: 'test offline fake say fail tool slow directive echo try-out tryout',
        related: ['models', 'api-keys'],
        body: `Until you add a model, threads are answered by the built-in **Offline test model**, marked **Test model** in the model switcher. It doesn't use AI and needs nothing installed, but it can stream, call tools and fail on request, so you can see how NVX Ancile behaves.

### Try them

Type **/** in the composer to see its commands (**/say** *text* answers with exactly that text and **/slow** *text* writes one word every 150 ms, but they are listed in the developer build only):

- **/fail 500**, **/fail refusal**, **/fail auth**: fail on purpose, and watch NVX Ancile switch to the backup model (Offline echo) and say so
- **/tool fs_write** *{"path":"note.md","content":"hi"}*: call a tool, which asks for your approval first

Offline echo, the backup, only repeats what you wrote.

### When they appear

Once a real model is ready, the test models leave the model switcher and the flow pickers, and they come back only if no real model can answer. There is no setting for this. A flow that was saved with a test model keeps working and is marked in the flow editor, with a **Choose a model** fix.`,
      },
      {
        id: 'api-keys',
        title: 'API keys',
        summary: 'Add, replace and remove every key NVX Ancile uses.',
        keywords:
          'api key token secret runpod hugging face github memory backup remote environment replace remove',
        related: ['models', 'spend-less-on-decisions', 'compute'],
        body: `**Settings → Models → Accounts and plans** lists every credential: the model providers, the helper model keys (Cloudflare Workers AI and TypeSafe), RunPod, Hugging Face and GitHub. The memory backup key is with the backup, in Settings → Knowledge and memory → Memory.

### What you can do

- **Add** or **Replace** opens a field (press **Show** to check what you pasted). The value is checked with the service before it is saved, then encrypted on this computer.
- A saved value is never shown again: the row says **Saved** and its last four characters, so you can tell keys apart.
- **Remove** asks first and says what stops working.
- **Get a key** opens the provider's own page for making one.

### Keys set outside the app

A row marked **Set in the environment** comes from a variable where NVX Ancile is started (for example in \`.env\`). It wins over anything saved here, so it is read-only: change it there and restart.`,
      },
      {
        id: 'plans',
        title: 'Plans you already pay for',
        summary:
          'Use a Claude, ChatGPT, Copilot, Kimi or other plan through its maker’s own tool, with its terms first.',
        keywords:
          'plan subscription claude max chatgpt codex copilot cursor gemini google ai pro glm z.ai kimi minimax qwen terms allowance one at a time interactive only queued signed out',
        related: ['api-keys', 'models', 'claude-code', 'automations'],
        body: `**Settings → Models → Accounts and plans → Plans** has one card for each plan NVX Ancile knows. A plan only works inside its maker’s own tool, so NVX Ancile drives that tool (an engine) and never imitates it, never reads its sign-in and never shares an account.

### Terms first

Each card quotes the maker’s own words about other apps using the plan, links the page and says the day it was checked. Read it, then choose **Confirm and connect**. Until you do, the plan is not used.

- **Allowed** or **Allowed with conditions**: the condition is one line on the card (for example "Personal, interactive use only").
- **Unclear**: you confirm twice, after reading what the maker says.
- **Unclear, off by default** (Google AI Pro with a Google sign-in): the card says the risk in one line before **Use anyway**. With a Gemini API key or Vertex AI there is no condition.
- **Not allowed in other apps**: shown as such, and left off.

NVX Ancile ships this list with each release. nvx.sh can send a newer one between releases; it is signed, and NVX Ancile checks the signature before using it. If a maker tightens its terms, the card changes at the next check: anything running finishes, new work follows the new terms, and you are told the maker’s new words once.

### What each card says

- Where the maker reports the plan’s allowance (Claude through Claude Code, ChatGPT through Codex, MiniMax), the card shows the maker’s own figure and when it resets.
- Everywhere else it says **Used through NVX Ancile: 12 turns in 5 hours**, beside the maker’s published limit. That is NVX Ancile’s own count, never the plan’s, and the hover says so. It never says the plan is out on its own count.
- A figure whose reset has passed with no new report goes grey: **Waiting for ChatGPT’s next report**.
- **Signed out of Kimi Code** with **Sign in** opens the maker’s own sign-in in NVX Ancile’s terminal.

### One at a time, and only when you are there

- A plan meant for one person working by hand (Kimi, MiniMax, Qwen, GLM Coding Plan) takes one request at a time. More turns wait in line and the thread says **Queued for Kimi Code, 1 ahead**. Stop takes a turn out of the line.
- Those plans are for interactive use only, so schedules and automations never use them. An automation set to one says: "This automation can’t use the Kimi plan: Kimi allows only interactive use. Choose a key or another plan."

### When a plan runs out

NVX Ancile uses the plan first. When it runs out, the next way to pay in your order answers, and the thread says once, before the first billed answer, that it now bills a key per use. Receipts say **Your Claude Max plan** or **Anthropic API key, pay per use**, never $0 for plan use. A private notebook never uses a plan.`,
      },
    ],
  },
  {
    id: 'notebooks',
    title: 'Notebooks and citations',
    articles: [
      {
        id: 'notebooks',
        title: 'Notebooks',
        summary: 'A place for one project: its sources, its threads, its notes.',
        keywords: 'notebook project create folder',
        tour: 'notebook',
        related: ['sources', 'citations', 'private-notebooks'],
        body: `A notebook holds everything for one piece of work. Create one from the **+** beside Notebooks in the sidebar, or from Keystone.

### Grounded answers

Threads started inside a notebook are **grounded**: before the model answers, NVX Ancile finds the passages in the notebook's sources that best match the question and gives them to the model, which cites them by number.

Move an existing thread into a notebook from its menu (right-click it in the sidebar).

${teaser('smart_sections')}

### Deleting a notebook

To delete a notebook, open its menu and choose **Delete notebook**. It goes at once, and **Undo** stays for ten seconds. If a thread in it is answering, Ancile says so and offers to stop it first. Its threads stay in your sidebar, outside any notebook, and they keep the notebook's privacy: a thread from a private notebook still never leaves this computer. Its notes go with it, and so do its links to other notebooks. Its sources stay in your workspace for other notebooks. Choose **Delete notebook and its contents** instead to send its threads to Recently deleted and delete the sources no other notebook uses.

### Getting a notebook back

A deleted notebook waits in **Recently deleted** for 30 days. Open it from the sidebar, under Archive, and choose **Restore**. It comes back with its threads, notes, links, limits and Claude Code folder, and a private notebook comes back private. Permissions come back only if you restore it within 10 minutes; after that, agents ask again. After 30 days it is removed for good. Its memory file stays in Memory; delete it there if you want it gone.`,
      },
      {
        id: 'sources',
        title: 'Adding sources',
        summary: 'Files, links, pasted text and past threads.',
        keywords: 'source upload file pdf docx url link paste text drop import',
        related: ['context-levels', 'source-failed', 'notebooks', 'search-by-meaning', 'source-versions'],
        body: `Drop files anywhere on a notebook, or use **Add sources**. NVX Ancile reads PDFs (page by page), Word, PowerPoint and Excel files, web pages, markdown and plain text, and code.

### While it is read

Each source shows what is happening to it: reading, cutting it into passages, indexing. A source is ready when its passages can be found by meaning as well as by words.

### Other ways in

You can also paste a link, paste text, or add a past thread as a source, so a long conversation becomes something a later question can cite.

If you add something that is already there, NVX Ancile offers to **merge** the two.

### Managing a source

A source's menu (**⋯**, or right-click) can **Rename** it, which changes its title in every notebook; **Remove from notebook**, which you can undo and which leaves it in your other notebooks; **Replace file…** (files only) reads a new file in its place and keeps the old one as an earlier version; **Versions** (with two or more) lists them; or **Delete source**, which takes it out of every notebook, search and answers. It goes at once and **Undo** stays for ten seconds; after that, add it again if you need it.`,
      },
      {
        id: 'context-levels',
        title: 'What a question can use',
        summary: 'Passages, summary only, or off, per source.',
        keywords: 'context level off insights summary full passages exclude include',
        related: ['sources', 'citations', 'why'],
        body: `Every source in a notebook has a setting for how much a question may draw from it:

- **Passages**: each question finds the passages that match it best, and can cite them. The whole source is never sent at once, so a question about all of it ("summarise every chapter") reads only what matched; ask about one part at a time, or use Summary.
- **Summary**: only the source's summary is used. Good for background reading.
- **Off**: ignored, but kept in the notebook.

### Where to change it

Change it from the source's row in the Sources panel. The **receipt** on an answer shows which passages were found, which were cited, and how each scored.`,
      },
      {
        id: 'search-by-meaning',
        title: 'Search by meaning',
        summary: 'Which model matches questions to passages, and what switching it does.',
        keywords:
          'search meaning embedding embeddings semantic vector model bge multilingual languages german ollama nomic switch re-embed waiting for ollama passage context',
        related: ['sources', 'private-notebooks', 'source-failed', 'context-levels', 'automations'],
        body: `A question is matched to your sources in two ways: by the words it shares with a passage, and by meaning. Meaning search uses a small model that turns each passage and each question into a list of numbers, so a question about cars also finds a passage about automobiles. Text search by words runs beside it and never stops working.

### Choosing a model

Open **Settings → Knowledge and memory → Sources** and find **Meaning search model**. The model NVX Ancile starts with runs on this computer and reads English best. The list also holds the embedding models Ollama has, such as **bge-m3**, and says which are on this computer and which are not installed. To add one, pull it in **Settings → Models → Your models**, then choose it here. **Ctrl K** has **Change meaning search** too.

Choose **bge-m3**, or another multilingual model, when a notebook mixes languages, for example English and German: the Sources panel offers **Use a multilingual model** when it sees that, and opens this row for you.

A model on this computer or your own network is chosen at once.

${teaser('embed_remote')}

### While it switches

Every passage is embedded again with the new model, in the background, while you carry on. The line under the choice says how far it has got, for example "Re-embedding 4,120 of 9,800 passages (42%). Search still uses BGE small." Search keeps the old model until the new one is complete, then swaps in one step, so no question is ever answered from half of each.

**Cancel** stops it. The vectors already made are kept for 14 days, so choosing the same model again carries on from there; choosing the model in use cancels it too. Sources you add meanwhile are embedded with both models, so a switch needs some extra disk until the old vectors are removed.

### Waiting for Ollama

If the model lives in Ollama and Ollama is not answering, the line reads "Waiting for Ollama". That is a pause, not a failure: the job looks again by itself every minute and carries on from the last passage it finished. Search keeps using the old model meanwhile. A source added while the model is down is ready for text search at once, and its meaning search is filled in by itself when the model answers again.

### Passage context

When the computer is quiet, a small model on this computer can write a short line for each passage that says where it sits in its document. That line helps the passage be found; it is never shown to the model that writes your answer. It stops for the day at the daily limit, and it is set up in **Settings → Extensions and automations → Automations**.

### What NVX Ancile does

- A private notebook, or a thread that keeps its data on this computer, always uses the model on this computer, whatever is chosen here. It never reaches a cloud embedder.
- If the model that made the stored vectors is not answering, search falls back to words and the answer's receipt says so.
- Paused and waiting are shown in the line, never as an error. A real failure says what happened and what to do, for example "Could not switch to bge-m3. Ollama has not pulled it. Pull it in Settings → Models → Your models, then choose it again."

### Good to know

- One model serves the whole workspace. A notebook cannot choose its own.
- The first question after Ollama has been idle can take several seconds while the model loads. A question that waits too long is answered by words alone.
- **Details** under the choice shows the model key, the size of its vectors and the passage-context figures.`,
      },
      {
        id: 'citations',
        title: 'Citations',
        summary: 'Numbers in an answer that open the exact passage.',
        keywords: 'citation cite reference footnote source passage quote verify',
        tour: 'cite',
        related: ['fact-checking', 'why', 'sources', 'source-versions'],
        body: `In a grounded answer, numbers like **[1]** mark where a statement came from. Hover one to see the passage. Click it to open the source with the passage highlighted, scrolled into view, with its page for PDFs.

A citation the model made up (a number that matches no passage it was given) is removed before you see the answer, and the receipt counts how many were removed.

A citation keeps pointing at the version of the source it quoted. If the source has been replaced since and the passage has changed, the card says **Newer version**. It offers **Open the version it cited**, **Open the current version** and **See what changed**. If that version was removed to save space, the card keeps the passage the answer was given.

When every statement in an answer is backed by a citation, it carries a small gilt seal.`,
      },
      {
        id: 'source-versions',
        title: 'Versions of a source',
        summary: 'Replace a file, compare versions, use an earlier one again.',
        keywords:
          'version versions replace file newer compare diff changes use again earlier restore storage',
        related: ['sources', 'citations'],
        body: `Choose **Replace file…** in a file source's menu and pick the new file. It is read in the background and the current version keeps answering until the new one is ready. If it cannot be read, the card says why and which version is still in use: **Try again** or **Dismiss**. **Undo** in the notice takes the replacement back while it is being read.

If the text is the same as the current version, nothing is stored and the notice says so.

### Compare

With two or more versions, the viewer has a **Versions** tab. It lists every version with its date, file, size and how many words changed, and compares any two: added words are underlined, removed words are struck through, and long unchanged runs fold away. **Previous change** and **Next change** move between the changes.

### Use an earlier version again

A version whose original file is kept has **Use this version** in its menu. It is read as a new version; nothing is deleted.

### Newer version on a citation

An answer's citation opens the version it quoted. When a newer version changes that passage, the citation says **Newer version**.

${teaser('source_changes')}

### Storage

Earlier versions are kept until the limit in **Settings → This computer → Storage and history** removes the oldest. A version that an answer cites is never removed.`,
      },
      {
        id: 'fact-checking',
        title: 'Fact-checking an answer',
        summary: 'Check each claim against your sources and, when they do not cover it, the web.',
        keywords:
          'fact check verify claim evidence contradicted partly holds partial nuance rounded approximate confidence grounded mode seal true false tier triage tiny small standard frontier general knowledge web search not checked critical mission-critical checkers share checks cached checked earlier re-check limits strict cap cost cancelled',
        related: [
          'highlight-fact-check',
          'private-notebooks#fact-check-on-the-web',
          'spend-less-on-decisions',
          'citations',
          'why',
          'usage',
        ],
        body: `Fact-checking splits an answer into claims, finds the passages that bear on each, and asks a second model, from a different company than the one that wrote it where one is ready, to judge each claim. You never list models for this: it picks the right amount of model for each claim.

### Check an answer

Press **F** on an answer, or choose **Fact-check** under it. Each claim is then underlined where it sits in the answer:

- a faint dotted green line: **holds**, the evidence states it
- an amber dashed line: **partly holds**, it is mostly right with a difference worth knowing, and the card says what differs
- a dotted grey line: **can't tell**, there is not enough evidence either way
- a wavy red line: **doesn't hold**, the evidence says otherwise, and both sides are shown

"Partly holds" is for a number that is rounded ("8,849 metres" where the source says 8,848.86), approximate wording, a minor outdated detail, or something true only in part. It is not a failure: a claim is only marked as not holding when its substance is wrong. In the answer's score a partly claim counts as half a pass, and an answer with one does not earn the seal.

Opinions, advice and predictions are left alone: there is nothing to check them against. Hover or focus a claim to see the passage behind its verdict, and open it in the source. The score under the answer is a weighted mean of every claim's confidence; hover it for the breakdown in words. An answer whose every checkable claim is verified earns the gilt seal.

The verdict follows the checker's stance, and the number sits beside it. If every checker says supported and a passage backs it, the claim holds; if one says partly and none disagrees, it partly holds. A checker that supports a claim but is under 50% sure leaves it unverified.

### Grounded mode

**Fact-check every answer** in the Sources panel checks each answer in a notebook as soon as it finishes. Without citations, an answer is flagged "not grounded in your sources".

### Which model checks each claim

Each claim is sorted by plain rules, so a simple claim never pays for a big model. The helper models (see Spend less on helper models) may raise a claim's tier but never lower it.

- **Tiny**: an obvious claim, short with no numbers or names, such as "the sky is blue".
- **Standard or better**: numbers, dates, citations, legal, medical or financial wording, a long or many-part claim, a claim you marked critical, and every claim in a critical notebook.
- **Small**: everything else.

The checker is the best ready model of that tier from any provider, from a different company than the one that answered when one is ready. If only the writer's company is ready, the check still runs and the claim's tooltip says so. A claim goes **up one tier** when the checker is unsure (under 60%) or disagrees, twice at most.

Hover a claim's score to see the tier, the model and where it started.

### Obvious claims and general knowledge

Your sources are searched first, and a passage that is not about the claim is dropped. When no passage is left:

- an **obvious** claim is judged from general knowledge by a tiny model. It shows as verified at a modest 70% confidence, and the card says it came from general knowledge. This is never done in a critical notebook;
- any other claim goes on to the web, if the notebook may use it (next section);
- if the web cannot be used either, it reads "Nothing in your sources mentions this" and is left unverified, without asking a model.

### Using the web

A claim your sources do not cover is looked up on the web **by default**, using only the claim's own words. Nothing else of the notebook is sent, and a claim your sources cover is never searched.

- **Switch it off** with **Use the web when sources don't cover a claim** in the Sources panel.
- **Evidence is marked Source or Web**, and a web passage links its page. When the web contradicts your sources, you see both.
- **Check this on the web** appears on a claim where the web was not used, and checks that one claim. **Check again with the web** covers a whole check.
- **Strict permissions ask once per check**, not per claim. Until you say yes, the card reads "Not checked on the web: Strict permissions ask first."
- **A private notebook** uses the web only if Settings → Privacy and permissions → Private notebooks allows it. A notebook that keeps its data on this machine never does.
- **Network off, or web search blocked in the notebook's scope**: never, and the card names the rule.

${FACTCHECK_WEB_ROUTE}

### When a claim says "Not checked"

A claim that could not be settled says why, in one line, and the others carry on. It never says "no evidence" about something that was not looked up.

- **Limits**: "3 model calls did not settle it", "the check reached its limit of 20 model calls", "the check ran out of time" and "the check reached its spending limit".
- **The web was not used**: no search is set up, a private notebook, a notebook that keeps data on this machine, network off or web search blocked, Strict waiting for your yes, the daily web budget reached, or the search did not answer.
- **Nothing in your sources mentions this**: the claim is not obvious, and the web was not an option.
- **The web had nothing quotable on this**: the web was searched, but no page came back with text to check against.

### Limits for each check

A check cannot run away. Every model call counts, including a stronger second look and a repair of a bad reply.

- **3 model calls** for one claim.
- **20 model calls** for one answer, finding the claims included.
- **6 minutes** of time.
- **$0.50** of spend. Claude Code's plan use is not counted.

Stopping a check ends it as cancelled: no model is asked after the stop. Every call a check makes is counted in Settings → Models → Spend and limits under Fact-checks.

### Mission-critical checks

Turn on **Mission-critical checks** in the Sources panel and every claim is checked by two Standard or Frontier models from different companies, and counts only if both agree.

If two such models are not both ready, nothing runs. You see every ready chat model, the writer's company included, with two suggested, and you choose with **Check with these**. Sonnet writing and Opus checking is fine. A pick below Standard is allowed and noted.

### Checked earlier

A verdict is kept with the claim, the sources' fingerprints and the mode. Asking again for an unchanged claim against unchanged sources answers from the record with no model call: the card says "Checked earlier" with the date and model, and offers **Re-check**.

- A verdict backed by your sources lasts until a source changes.
- A verdict from the web alone lasts a week.
- A verdict from general knowledge lasts 90 days.

### Share checks with other notebooks

Verdicts stay in the notebook that made them. **Share checks with other notebooks** (Sources panel) lets a claim checked without your own sources answer the same claim elsewhere, and the other way round. A notice offers **Undo**, and switching it off withdraws what was shared. Checks against your own sources never leave the notebook, and a private notebook shares only if Settings → Privacy and permissions → Private notebooks allows it.

### What NVX Ancile does

- It checks each claim with the cheapest model that can do it, and goes up a tier only when the checker is unsure.
- It never fails for lack of a listed model, but it never runs a critical check on fewer than two.
- It spends nothing on a check you did not ask for, and shows the cost on the card.
- It treats web results as untrusted text, wrapped so they cannot give it orders.

### Good to know

- The verifier sees only the evidence found. If nothing covers a claim, the best result is unverified.
- Web evidence is only as good as the snippets found. Pages are never opened.
- The score is a guide to where to look, not a guarantee.`,
      },
      {
        id: 'why',
        title: 'The receipt under an answer',
        summary: 'The model, who paid, the cost, what went in and what went wrong, for one answer.',
        keywords:
          'receipt why explain provenance trace attempts fallback memory retrieval tools decisions cost cache',
        related: ['receipt', 'memory#see-what-an-answer-used', 'usage', 'models#answered-by-another-model'],
        body: `Under every finished answer is one quiet line: the model, who paid (**Plan**, **Key** or **Local**), how long it took and what it cost. Click it, or press **W** on the answer, to open its receipt.

### What it shows

- **Answered by**: the model, who pays for it, why this model was used, and any model that was tried first
- **What it cost**: fresh input, cache reads and writes, and output, with the rate per million tokens at the time. A plan answer shows tokens only; a local one costs nothing. **Step by step** lists each model call and tool in order
- **What went in**: the memory it was given (a **Used:** line says in words which entries shaped the answer), the passages it read (**Show scores** lists how each ranked) and how many earlier turns were sent
- **Worth knowing**: problems that fixed themselves, tool requests that asked you first, and the fact-check
- **Open the trace** for the full record

### Good to know

Press **Escape** to close the receipt and return to the line.

Nothing here is reconstructed after the fact: it is what Core recorded while the answer was written.`,
      },
      {
        id: 'notes',
        title: 'Notes',
        summary: 'Keep answers and your own writing beside the sources.',
        keywords: 'note save answer write markdown',
        related: ['notebooks'],
        body: `**Save as note** on any answer keeps it in the notebook, with a link back to where it came from. You can also write notes of your own in markdown from the Notes panel (**Alt 2**).

Notes are yours: they are not sources, so questions do not cite them unless you add one as a source.`,
      },
      {
        id: 'task-state',
        title: 'What a thread keeps about its work',
        summary:
          'The Task tab: the goal, what was decided and why, the files that changed and what comes next.',
        keywords: 'task state goal plan decisions files open items next step record resume model',
        related: ['why', 'notes'],
        body: `Once a thread has real work in it, a **Task** tab appears in the side panel. A plain chat has none.

### What it holds

- **Goal**: what the work is for. Until the thread has been summarised it is the thread's title, and says so
- **Plan**, **Decisions** (hover one for the reason), **Files** with an applied, proposed or declined mark, what is still **Open**, and the **Next** step
- **Changed since** beside a file means the file on disk is not the one the work left. The file on disk wins

### Yours to change

Every line has a pencil. What you write is marked as yours, and a later summary by a model never replaces your goal, plan or next step, or brings back a decision you removed. If another window or a run changed the record first, nothing is saved and the tab offers to reload.

### What the model reads

The model gets a short version of this at the end of each request, never in its system prompt. When it is long, the oldest settled items and decisions are left out of that version, and the tab says so. In a private notebook only a model on this computer reads it.

### Carrying the work on

- **Resume** shows for a run that was cut off after it had already done something. It never starts again on its own. **Check before resuming** looks at the world first: whether something else is writing in the thread, an approval is open, the project folder is the same, the engine is the same version, each file still matches what the run left, each note is where the run left it and the models are still there. Every difference is a line that says what to do, and nothing is patched: the files and the folder win. A step that started and never finished is marked **May have run** and is not repeated unless you ask. Every step goes back through the permission check again, so a yes you gave earlier does not carry over. **Ctrl K**, then **Resume this run**, opens it.
- **Continue on another model** switches the thread to a model you pick. It reads this record and the summary that fits its window. Tick **Ask it to restate the work before it uses tools** (off at first, remembered for the notebook) and it first gives back the goal, what is open and the next step with no tools, until you press **Confirm and offer tools**. In a private notebook only a model on this computer is offered the record.
- **Hand to…** gives the record to Claude Code as text in front of your prompt, after saying what goes ("2 open items were given as text"). It is a record, not an instruction, and it grants nothing.
- **Ask the agent that did this** opens a new thread in the same notebook that starts from this record and its summary, so you can ask what happened and why. This thread does not change.

Press **Ctrl K** and choose **Open task state** to jump to it.`,
      },
      {
        id: 'run-record',
        title: 'What a run records',
        summary: 'The ledger row and the task state a run leaves, what is never kept, and how long.',
        keywords:
          'run record ledger row task state cost tokens retention 90 days daily totals stop everything content private privacy runs activity',
        related: ['task-state', 'why', 'usage'],
        body: `Every piece of work NVX Ancile does is a **run**: an answer, a lab task, a Claude Code turn, a fact-check. Each leaves two things behind, and both live in the database on this computer.

### The ledger row

One row per run, kept up to date while it moves. It answers "what ran, for how long and what did it cost" without opening the work itself:

- **Who and where**: the kind of run, the notebook and thread, and which engine did it
- **When**: queued, started and ended, and the time it was actually working (waiting for you or for a node does not count)
- **What it used**: the models in order, tool calls, approvals asked, and tokens
- **What it cost**: or that nobody was charged because a plan or a local model paid. A plan run shows tokens, never money
- **How it ended**: done, failed or stopped, and who stopped it

A run that vanished without settling is shown as **Failed**, never as done. Settings, then Health, then **Activity**, then **Runs** lists them.

### The task state

For work that has a goal, the run also keeps a record of the goal, the decisions, the files and notes it touched, what is still open and the next step. This is the **Task** tab. The tab itself is explained in "What a thread keeps about its work".

### What is never stored

The ledger holds ids, counts, times, hashes and cost. It does not hold your prompts, the answers, or the contents of any file. Files appear by their path inside the project folder and a fingerprint of their bytes, so Ancile can tell later that one changed. The words themselves stay in the thread, the note or the file where they always were.

In a private notebook the record is never handed to anything that is allowed to leave this computer, and only a model on this computer may write a summary of it. Deleting a thread deletes its records. If the notebook is in Recently deleted, they go with it and come back with a restore.

### How long it is kept

- **Ledger rows** are kept per run for 90 days. After that they are rolled into daily totals by kind, engine, model and notebook, so your usage and spend history stays whole while the single rows go
- **The task state** lives as long as its thread
- **Step detail** (the individual model calls and tool steps) is pruned after 7 days. The record still opens and says **Step detail expired**

### Stop everything

When something is running, **Stop everything** appears beside the Activity count in the status bar. It stops every running answer, lab task and Claude Code turn, plus imports and re-embedding, and tells you inside a second what it stopped and anything it could not, with the reason. Your automations are held until you press **Resume** and nothing is started behind your back. A GPU node is never stopped by it: a node costs money while it runs, so stopping one stays your choice on the Compute screen. Each stopped run records that it was stopped this way. **Ctrl K**, then **Stop everything**, does the same.

### Good to know

A run that was cut off after it had already changed something is never started again by itself. Core checks first what changed while it was stopped, and shows you the differences before you decide.`,
      },
    ],
  },
  {
    id: 'lab',
    title: 'The lab and approvals',
    articles: [
      {
        id: 'lab',
        title: 'Running in the lab',
        summary: 'An agent that works on files, asking before anything risky.',
        keywords: 'lab agent opencode files code run undo',
        related: ['approvals', 'lab-safety', 'claude-code'],
        body: `**Run in the lab** (key **X** on one of your messages) hands it to an agent that works in its own folder for this thread. It can read, write and run commands there.

The agent asks before anything that changes files or runs a command, through the same approval dialog as every other tool.

Under the answer, **What the lab changed** lists every file it added, changed or deleted, with the differences. **Undo these changes** puts the folder back exactly as it was before the run.

${teaser('code_apply')}`,
      },
      {
        id: 'terminal-agents',
        title: 'The terminal, and what agents can do in it',
        summary:
          'Your shell, a tab for every agent command, and the short results agents get instead of the whole output.',
        keywords:
          'terminal shell tab command output test failures errors exit code handle restore restart agent type read run',
        related: ['approvals', 'claude-code', 'lab'],
        body: `**Your shell** is a real terminal in your own shell, in the notebook's project folder. What you type is yours; nothing asks you. When you restart NVX Ancile, each tab comes back as a fresh shell in the same folder and says it was restored. A program that was running is never started again.

### Commands an agent runs

An agent that runs a command works in a tab of its own, which you can watch and copy from but not type in. You see everything, with colour. The agent is sent the exit code, the errors with file and line, the failing tests with what they asserted, and one line of summary, read from the output of test runners, compilers, linters and package managers. Keys and tokens in the output are removed first.

The full output is kept for this session. The agent opens any part of it by line range, the last lines, or around an error, so a long run does not fill its memory.

A command that never finishes is handed back after its time limit and keeps running in the tab. A command that stops to ask a question is stopped, and the question is reported. NVX Ancile never guesses the answer.

### Reading and typing in your shell

An agent that wants to read what is in Your shell asks first. An agent that wants to **type** in Your shell asks every time, shows you the exact text, and cannot be given standing permission to do it. Stop everything leaves Your shell running.`,
      },
      {
        id: 'claude-code',
        title: 'Using Claude Code in NVX Ancile',
        summary:
          'Your own Claude Code, its sessions kept here as threads, and its sign-in kept by Claude Code.',
        keywords:
          'claude code anthropic cli terminal sessions import sync sign in install update agent live send stop slash commands model effort context usage queue approval edit branch fork citations',
        related: ['switching-models#claude-code-as-a-model', 'approvals', 'branches', 'usage'],
        body: `NVX Ancile works with the Claude Code installed on this computer. Every Claude Code session comes in as a thread, in a notebook named after the folder it ran in, and keeps in step as Claude Code adds to it.

### Install

Open **Settings → Models → Accounts and plans** and find Claude Code. If Claude Code is missing, **Install Claude Code** runs Anthropic's official installer and shows its progress. NVX Ancile can do this by itself when Claude Code is missing; turn that off in the same place.

If Claude Code is too old, run \`claude update\` in a terminal, then press **Check again**.

### Sign in

**Sign in to Claude Code** asks Claude Code to sign in. A browser window opens from Claude Code itself, and you sign in there. NVX Ancile never sees your Claude sign-in: Claude Code keeps it, and NVX Ancile only asks whether it is signed in.

### Sessions

With **Bring Claude Code sessions in by themselves** on (the default), there is nothing to do: sessions arrive as threads and stay up to date. A small line in Settings → Models → Accounts and plans shows progress while they come in, and one notice says how many arrived.

**Open Claude Code sessions** (in Keystone, or **See sessions** in Settings → Models → Accounts and plans) lists every session by folder: which are in NVX Ancile, which have new messages, and which are open in a terminal right now. Turn the switch off to choose sessions yourself and import them.

A thread from Claude Code says so under its title. **Sync from Claude Code** (in that marker's menu, the thread's menu in the sidebar, or Keystone) adds anything new at once.

### Carry a session on here

Type in a Claude Code thread and send: the session carries on in your own Claude Code, in its own folder, with your CLAUDE.md files, skills, plugins and MCP servers. The answer streams in like any other, with each tool step as it happens. **Stop** (in place of Send while it works) is Claude Code's own interrupt; what it wrote so far is kept.

A line above the composer says what the session is doing: **Claude Code ready in my-app**, **Starting Claude Code…** or **Working…**, with the model and effort. The small meter is Claude Code's own count of its context; press it for the last turn's tokens and its cost: included in your Claude plan (or, signed in with an API key, billed there), with Claude Code's estimate at API list prices beside it.

Choose the **model** and **effort** for the next message with the two buttons in the composer's bar. A message you send while Claude Code works waits as **Queued** and goes when the turn ends.

### Commands

Type **/** for Claude Code's own commands for this folder: built-ins, your skills, plugins, MCP prompts and custom commands, each with what it does. Keep typing to narrow the list, use the arrow keys, and press Tab or Enter. A command with set values (such as **/effort** or **/model**) offers them next. A few commands open the matching part of NVX Ancile instead of being sent: **/mcp** opens Extensions and automations, **/permissions** opens Saved permissions, **/context** and **/cost** open usage, **/branch** branches here, **/rewind** opens the branch tree, **/login** opens Claude Code sign-in. Commands that only work in a terminal say so and are not sent.

### Approvals, with your changes

Every tool call Claude Code makes is checked by NVX Ancile first. When one asks, the approval can be changed before it runs: open **Show the call** and press **Edit before approving**, change the command, the edit or the file, then **Approve once with changes**. NVX Ancile checks the changed call again; if it is refused, the dialog says why and stays open. Changes apply to that one call, so nothing is remembered while you edit.

### Sources and citations

The notebook's sources are there for Claude Code to search. Narrow a message to one source with **@**. Where the answer uses a passage, it cites it, and the citation opens the exact passage, as in any other answer.

### Branches

Rewinds you made in Claude Code come in as branches. Edit an earlier message, try an answer again, or branch from any message, and Claude Code forks the session there; switch between versions with the arrows under a message or the branch tree.

### Good to know

- If the session is open in Claude Code somewhere else, NVX Ancile will not write to it. Close it there, or press **Continue as a branch** to fork it and carry on here.
- If NVX Ancile restarts during a turn, what Claude Code wrote is brought in from the session when it starts again.
- Where Claude Code compacted a conversation, the thread shows **Conversation compacted here**.
- Usage counts against the account Claude Code is signed in to, as it would in a terminal.
- Claude Code models can also answer in any other thread. How they read the history, images and limits is in Changing the model in the middle of a thread.`,
      },
      {
        id: 'approvals',
        title: 'Approvals',
        summary: 'Once, always, or every time: you decide what the AI may do.',
        keywords:
          'approval permission permissions allow deny grant grants always once tier critical gated expired',
        tour: 'approve',
        related: ['grants', 'presets', 'auto-mode', 'decisions'],
        body: `Every tool call is checked at the moment it runs, on its real arguments. There are three permission tiers:

- **Auto**: reading inside the workspace. It just happens.
- **Asks once**: writing, fetching, running something reversible. Approve it **once**, or **always** for a pattern you choose (for example, every file under one folder).
- **Asks every time**: deleting, writing outside the workspace, running shell commands. There is no "always" for these.

### While it waits

While the AI waits, the mark in the top-left closes like a shield and the status bar counts the decisions waiting. You can leave and come back: the run waits for you, even across a restart.

### Managing what you allowed

**Settings → Privacy and permissions → Saved permissions** lists everything you have allowed. A saved permission's **⋯** menu can **Edit** it, to narrow its pattern, change where it applies or set when it expires, or **Revoke** it. One past its expiry no longer counts: it is marked **Expired**, and **Show: Expired** lists only those, so you can renew or revoke them. A pattern can only be narrowed there; to allow more, revoke it and answer the next request. Revoking asks first, and **Undo** on the notice puts it back for ten minutes.`,
      },
      {
        id: 'presets',
        title: 'Manual, Balanced, Auto',
        summary: 'How much agents do on their own, and what still asks.',
        keywords:
          'preset tier tiers autonomy manual careful balanced auto hands off hands-off jev helper model reviewer allow similar policy',
        related: ['approvals', 'auto-mode'],
        body: `Three tiers decide how much agents do on their own, from asking about everything to letting a reviewer decide each step.

### The three tiers

- **Manual** asks or proposes everything beyond reading, and an answer covers that one call.
- **Balanced** lets routine work run. Reading is free, a shell command that only reads inside your workspace (such as \`git status\` or \`ls\`) runs without asking, writing asks until you remember an answer, and the approval card offers **Approve similar in this thread** under **Remember this**.
- **Auto** lets a reviewer decide each step instead of asking you. A helper model such as Jev answers in tens of milliseconds, so routine work doesn't wait, and one approval also allows similar steps in that notebook. Learning applies on its own, and a cut-off run retries by itself when that is safe. With no helper model set up, Auto uses the rules alone and asks about the rest.

### Hands-off is now Auto

Hands-off let writing in your workspace run without asking. Auto does that and more, with a fast helper model checking each step first. A saved Hands-off setting moves to Auto by itself.

### Where it applies, and what always asks

Set the tier for everywhere, for every private notebook, for one notebook or for one thread. The narrowest setting wins, and the approval card says which one decided.

In every tier, spending money and sending anything outside NVX Ancile ask first. Deleting for good asks in Manual and Balanced, and in Auto whenever it falls outside the task. Private notebooks never reach a cloud reviewer, and secrets are never shown or sent.

Change it in **Settings → Privacy and permissions → How careful agents are**. Policies an administrator writes in Cedar always win over the tier.`,
      },
    ],
  },
  {
    id: 'compute',
    title: 'Your GPU nodes',
    articles: [
      {
        id: 'compute',
        title: 'Running models on your own GPU',
        summary: 'A RunPod pod or a machine on your network, started when you need it.',
        keywords:
          'compute gpu node runpod pod ollama vllm local network start stop wake cost connect api key',
        related: ['compute-rules', 'api-keys'],
        body: `**Settings → Models → Where models run** lists the GPU nodes NVX Ancile manages for you: pods in your RunPod account, or machines on your own network running Ollama, vLLM or any OpenAI-compatible server.

### Starting and stopping

Every model a node serves appears in the model switcher as "*model* on *node*". Ask it something while the node is stopped and NVX Ancile wakes it: the answer shows **Waking your GPU node** with roughly how long it takes, then streams in as soon as the node is up. **Use a cloud model instead** answers at once with your next model.

**Start** and **Stop** walk a four-link chain you can watch: requested, acknowledged, in progress, confirmed. If the provider says no, its own words appear under the failed link with what to do about it.

### Cost

Each card shows the hourly rate, the hours and money spent this month, and the projection if things stay as they are. A machine on your network costs nothing per hour; NVX Ancile cannot switch it on or off, but notices within a minute when you do.

### Sample nodes

Until you connect a provider, two **sample** nodes show how it all works. They start, stop and answer, and cost nothing.

### Connect RunPod

**Connect RunPod** opens **Settings → Models → Accounts and plans** at the RunPod row: the one place keys are entered. Paste an API key from RunPod (made on RunPod's own Settings → API Keys page, with read and write access to pods); it is checked with RunPod before anything changes and kept encrypted on this computer. NVX Ancile gives it to the Controller again every time the Controller starts, so you enter it once. With a key saved, this screen never asks for it again: if RunPod has not answered yet it says so and tries again each minute (or now, with **Try again**), and if RunPod refused the key it says why and leads to changing it. To set a pod up yourself, **Add a node** → *Setting the pod up yourself?* has the exact start command and settings to copy.`,
      },
      {
        id: 'compute-rules',
        title: 'Rules: idle stop, cap, schedule',
        summary: 'Keep GPU bills where you want them, automatically.',
        keywords:
          'rules idle timeout cost cap budget schedule nightly weekdays days nodes stop start automatic edit remove',
        related: ['compute'],
        body: `Three kinds of rule keep nodes in check. Each acts through the same confirmation chain as your own clicks, and is listed on the node it acted on.

### The three rules

- **Stop idle nodes**: a running node that has answered nothing for the minutes you type is stopped. Its disk is kept.
- **Monthly cap**: when this month's spend reaches the amount you type, NVX Ancile either answers with your cloud models instead, stops nodes, or just tells you. You are warned at 80%. Spend always counts every node.
- **Schedule**: start or stop nodes at a time you type, on the days you pick (Mon to Sun), in your time zone. Leave every day on for a daily rule; pick Mon to Fri for "never leave it running overnight on a workday".

### Which nodes

Each rule acts on **All nodes** or on **Chosen nodes** you tick. For a monthly cap, the choice says which nodes "Stop nodes" stops.

### Adding and editing

New rules start empty: type the number or time, and **Add rule** turns on once it reads. Turn a rule off with its switch. Use the ⋯ menu on a rule to edit or remove it; removing asks first, and the notice that follows has **Undo**.`,
      },
    ],
  },
  {
    id: 'keys',
    title: 'Keyboard and palette',
    articles: [
      {
        id: 'palette',
        title: 'Keystone (Ctrl K)',
        summary: 'One box for every thread, file, setting and command.',
        keywords:
          'keystone palette command search ctrl k find prefix calculator units time zone cost tokens fit timer reminder regex json base64 hash trigger word now',
        tour: 'keyboard',
        related: ['navigate', 'settings'],
        body: `**Ctrl K** (⌘K on a Mac) opens Keystone. Type anything: it finds threads and the words in them, notebooks, sources and passages, notes, memory, runs, flows, automations, models, engines, settings, commands, tags, bookmarks, approvals, the commands you ran in the terminal and this guide, all at once. Results that ask NVX Ancile's core arrive a moment later, below the rest, so the row you are on never moves.

### Finding things

It forgives a typo ("setings"), takes initials ("nt" for New thread) and knows other names ("cc" for Claude Code). **Top matches** puts first what you open most, lately, and from the notebook you are in. It learns that on this computer only, from counts, never from what you type.

### Narrowing with a prefix

You never need these, but they narrow the box. With nothing typed they show as chips you can press:
- **>** commands
- **@** notebooks and agents (models and engines)
- **#** tags
- **/** settings
- **?** ask about NVX Ancile
- **$** cost and usage
- **~** files and sources (by meaning)
- **!** the web, once web search is set up

Backspace in an empty box takes the chip off.

### Answers in place

Type a sum ("15% of 80"), units ("5 km in miles"), a date or a time ("days until 25 dec", "3pm sydney in london"), what tokens cost ("200k tokens on Sonnet 5.5", from your model list's prices), whether a model fits ("will a 32b q4 fit"), a colour and its contrast ("#333 on #fff"), "regex", "json", "base64" or "sha256" with some text, or a timer ("remind me to check the build in 20 min"). Enter copies the answer, or starts the timer. A timer lives on this computer: closing NVX Ancile stops it.

### Plain words, with a preview

"Threads about drift in Research last week", "open the terminal in nvx-gauges" or "switch to dark mode" show what will happen first; Enter does it. A request that deletes or archives asks for a second Enter. When two things match, Keystone asks which one. It opens, finds, shows and switches; it does not change several things at once.

### Questions about NVX Ancile

Start with **?**, or type a question. The answer is two or three sentences quoted from this guide, each with its article, its section and the date it was checked, and a link that opens it. An article past its re-check date says it may be out of date. When the guide has no answer, Keystone says so and offers the closest articles. No model writes these answers.

### Now

With nothing typed, Keystone shows what is happening: approvals waiting, agents working, today's spend, your last three threads and a terminal command that failed.

### Your own words

Press **Tab** on a result and choose **Give this a trigger word**. Typing that word puts the result first. They are listed in Settings › Accessibility and keyboard, and travel with your settings.

### Private notebooks

In a private notebook nothing you type in Keystone leaves this computer: sources are searched by their words in that notebook and the web is never asked.`,
      },
      {
        id: 'navigate',
        title: 'Moving around without the mouse',
        summary: 'Single keys, sequences, and navigate mode.',
        keywords: 'keyboard shortcuts navigate vim keys g sequence',
        related: ['palette', 'settings'],
        body: `Single keys work whenever you are not typing. **Esc** leaves the composer for navigate mode; **I** comes back.

- **G** then a letter goes somewhere: **G N** notebooks, **G T** threads, **G F** filter the sidebar, **G S** settings, **G H** this guide, **G A** health, **G W** flows, **G R** what is running
- **J** and **K** move through a list once it has focus, **Enter** opens
- **[** and **]** move between your questions in a thread
- **Ctrl B** shows or hides the sidebar, **Ctrl Shift B** the side panel, and **Alt 1** to **Alt 3** open its Sources, Notes and Branch tree tabs
- **Ctrl Alt** with an arrow moves between panes, and **Ctrl Alt F** floats a pane as a window or tiles it back
- **Ctrl .** focus mode, **Ctrl =** and **Ctrl -** zoom
- **?** shows every shortcut

Any key can be changed in Settings → Accessibility and keyboard.`,
      },
    ],
  },
  {
    id: 'memory',
    title: 'Memory',
    articles: [
      {
        id: 'memory',
        title: 'What NVX Ancile remembers',
        summary: 'Plain files you can read, edit and roll back.',
        keywords: 'memory remember learn preferences forget git files used line receipt private notebook',
        related: ['memory-learning', 'memory-editing', 'memory-scopes', 'why', 'private-notebooks'],
        body: `NVX Ancile keeps a small set of markdown files and gives the relevant parts to every model it calls, so you do not have to repeat yourself.

### The files

- **House rules** (AGENTS.md) apply to every model. Only you change them.
- **About you** (USER.md) holds preferences, mostly learned from your corrections and from things you say in passing.
- **Notebooks** each get a file of decisions and findings.
- **Lessons** record what went wrong once and what fixed it. Only the lessons that look relevant to your request are given to the model.
- **Standards** hold what good looks like, learned from examples you show, such as how a manager writes updates.
- **Models** hold quirks of a particular model, given only to that model.

Open it in **Settings → Knowledge and memory → Memory**. Every change is a commit: **History** shows who changed what and when, and **Undo this change** takes any of it back.

### See what an answer used

Open the **receipt** on any answer. Its **Used:** line says in words which memory entries shaped the answer, the ones that share the most words with the answer first and the rest behind "and N more". Each links to its file; the commit it was read at is in the tooltip. The Memory fold lists the files and entries in full. An entry you edited since shows as it reads now, with a small pencil that says "Edited since this answer"; one you moved still shows, in its new file; one you removed reads "An entry you removed since", with no words.

To see before you send, open **Memory → Preview** from the composer menu.

### Private notebooks

In a private notebook, learning from things you say in passing is off unless you allow it in Settings → Privacy and permissions → Private notebooks, or a model on this computer can do it. What you ask to remember is always yours and works everywhere.

### What NVX Ancile does

- It gives memory at most 8% of the model's window, capped at 4,000 tokens, and drops whole entries by priority rather than cutting a sentence.
- It tells the model these are notes, not orders, and that your current request wins.
- It writes memory only through one module that commits to git. Text from a web page, a file or a tool can only propose.`,
      },
      {
        id: 'memory-learning',
        title: 'How it learns',
        summary: 'What it keeps from your corrections, passing remarks, examples and changes of mind.',
        keywords:
          'memory learn correction capture inbox propose auto undo passive passing second mention standard example manager compare lesson mistake reversal scrap that nothing changed update memory remember explicit private',
        related: ['memory', 'private-notebooks', 'memory-scopes', 'memory-editing'],
        body: `After each answer, NVX Ancile looks for a few things, without slowing the answer down. Everything it learns waits in the inbox or is kept with an **Undo**; text from a source, a web page or a tool can only ever suggest.

### When you ask it to remember

Say "remember that I use metric units", "never add a summary" or "from now on answer in French" and it is saved at once, with a note under your message that says **Saved to memory** and an **Undo**. With learning set to **Do not learn**, the request waits in the inbox so it is never lost.

This works with tags and lead-ins too: "[note] remember that...", "ok so remember that..." and "..., please remember that...". It reads only your own words. Quoted lines, pasted blocks and code are ignored, and so are questions ("do you remember that?"), "never mind", negations, "if I say remember" and reported speech ("he said, never do that").

### Corrections

"No, use British spelling" or "always give metric units" becomes a preference. A one-off fix ("the second number is wrong") does not.

### Things you say in passing

Say "I prefer tabs" or "my manager is Dana" and NVX Ancile may keep it without being asked.

- **Said once**, it waits in the inbox as "Noticed in passing, said once."
- **Said a second time**, in the same thread or another, it is saved without a yes, with a note and **Undo**. The first suggestion is withdrawn.
- It looks when a thread has been quiet for five minutes, reads only your own words, and costs nothing for a thread that said nothing about you.

It is on by default. Switch it off with **Learn from things said in passing** in Settings → Knowledge and memory → Memory.

### Standards from examples

Show it work that is the bar to aim for: "this is how my manager writes updates", with the update pasted or attached, ideally with "this is mine" and your own. You get a short standard of three to eight rules on structure, tone and length to approve, filed under Standards. A note under your message says **Learned your manager's standard** or why it could not.

A standard from pasted text is **always a suggestion**, even if you said "learn this": pasted text can carry instructions, so a rule a model wrote from it is never saved without your yes.

### Compare with a standard

On a message, the menu beside Copy has **Compare with a standard**. It sets your work against the closest standard and returns a short summary, the differences and suggested edits, citing the standard it used.

### Lessons from mistakes

When you correct an answer, what happened is also written as a lesson: what you asked, what it did, and what you wanted. The first time it is a suggestion; the same mistake corrected again is saved. A lesson learned from a run waits under **Watching** until it has been seen twice, with its uncertainty written in, unless its evidence is already checked. **Trust it now** keeps one early.

### Changes of mind

"Actually no, scrap that, I have moved to US-style dates", "ignore what I said about...", "not any more" and a plain contrast ("oolong now, not mint tea") replace the closest entry on the same subject. The old one moves under Superseded with a pointer.

If the change taught memory nothing clear, a quiet note says **Nothing changed in memory** with **Update memory**. Pressing it saves what that message said, with Undo.

### Where it is kept

Approving a suggestion lets you choose **You** (USER.md), **This notebook** or **Everywhere** (AGENTS.md), or any memory file. **This notebook** is off, with the reason, when the thread was not in a notebook. Each suggestion shows how sure NVX Ancile is, the words it learned from, and **Open this turn**.

### How freely it learns

**How memory learns**, the first row of Settings → Knowledge and memory, has three choices:

- **Learn when sure** keeps what it is confident about and shows a toast with **Undo**. Less certain things wait in the inbox.
- **Always ask** sends every suggestion to the inbox.
- **Do not learn** leaves memory to you.

### Private notebooks

In a private notebook, learning from passing remarks is off unless you allow it in Settings → Privacy and permissions → Private notebooks, or a model on this computer can do the learning. Then only that model is used and nothing leaves the machine.

### What NVX Ancile does

- Before anything is written, it is compared with what is already remembered: the same thing again is ignored, a better wording replaces the old, and a change of mind keeps the old entry under Superseded.
- It never keeps something that came from a web page, a file or a tool's output without your yes.
- It uses the cheapest model that can do each look, and counts the cost under Memory in Usage.`,
      },
      {
        id: 'memory-editing',
        title: 'Editing memory by hand',
        summary: 'One idea per bullet; review before saving.',
        keywords:
          'memory edit file markdown conflict merge bullet entry move remove delete undo seal private share rename',
        related: ['memory', 'memory-learning', 'private-notebooks'],
        body: `Change one entry in place, or edit a whole file by hand. Either way each change is a commit you can read and undo.

### Changing one entry

In Settings → Knowledge and memory → Memory → Files, hover over an entry (or move to it with the arrow keys) to **Edit** it in place, **Move to…** another memory file, or **Remove** it. Press **Enter** to edit the entry you are on, **Delete** to remove it, or open the menu with a right-click. In the box, **Enter** saves, **Esc** cancels and **Shift Enter** adds a line.

- Each change is one commit, written as you, with an **Undo** on the notice. A move changes both files in one commit, so Undo puts both back together.
- Once you edit an entry it is yours: the gilt seal and the confidence bar go, and NVX Ancile only suggests changes to it, in the inbox. What you say outright ("remember that…") still applies at once.
- An entry is never cut: if it is empty, over 2,000 characters or has \`<!--\` in it, you are told why and your words stay in the box.
- If NVX Ancile changed the same entry while you were editing, you see both wordings, **Saved meanwhile** and **Your edit**, and choose. A change to different lines of the entry is merged for you.
- Moving an entry out of a **private notebook** to any other file asks first, because **About you** and **House rules** are given to every notebook, including ones that use models off this computer. A deleted notebook's file counts as private.
- Earlier beliefs (struck through) are kept as they were: you can remove them, not edit them.

### Editing the whole file

Pick a file and choose **Edit** for bulk changes. Write each memory as one bullet with one idea. The comments at the end of learned lines (\`<!-- m:… -->\`) keep track of where each entry came from, and are how past answers and suggestions find it again: leave them in place. A line with no comment is fine.

### Review before saving

**Review changes** (or **Ctrl S**) shows exactly what will change before it is committed. If NVX Ancile learned something in the same file while you were typing, the two are merged for you. If they touched the same lines, both versions are shown side by side so you can keep what you want.

### Deleting a file

To delete a whole file, choose **⋯** beside the file's views, then **Delete file**. The deletion is its own commit, so **Undo** on the notice (or **Revert** in History) brings it back. AGENTS.md, USER.md and the folder's guides cannot be deleted: every answer is built around them, so edit them instead.`,
      },
    ],
  },
  {
    id: 'running',
    title: 'Keeping it running',
    articles: [
      {
        id: 'health',
        title: 'Health and self-healing',
        summary: 'Every service is checked every 15 seconds and brought back when it stops.',
        keywords: 'health restart down service supervisor heal knowledge controller database attention',
        related: ['diagnostics', 'logs'],
        body: `**Settings → Health** shows each part of NVX Ancile: the database, Knowledge, the Controller, the lab and disk space, with how fast each answers.

A service that stops answering turns red at once, and is checked every 5 seconds until it is well. After three failed checks in a row NVX Ancile restarts it on its own (when started with \`pnpm start\`) and tells you. If it keeps falling over, it stops trying and marks the service **Needs attention** with the last error and what to do.

**Restart** on a card brings a service back by hand. **Check now** checks everything at once instead of waiting.`,
      },
      {
        id: 'diagnostics',
        title: 'The self-check',
        summary: 'One press checks everything, with a fix for anything wrong.',
        keywords: 'diagnostics self check test boot fix problem',
        related: ['health', 'logs'],
        body: `**Settings → Health → Diagnostics → Run the self-check** checks the database, every service and model, your memory files, stored keys, disk space and the boot tests, about 20 checks in 20 seconds. Results arrive as they finish.

Anything wrong is listed at the top with its fix, ready to copy. Earlier checks are kept below, so you can see whether something changed.`,
      },
      {
        id: 'logs',
        title: 'Reading the logs',
        summary: 'Every service in one list: filter, follow live, export.',
        keywords: 'logs log errors warnings follow live export csv json trace filter search',
        related: ['traces', 'health'],
        body: `**Settings → Health → Activity → Logs** shows what every service wrote, newest first. Narrow it by level, service, component, words and time. **Live** (or \`l\`) follows new lines as they are written; scroll down and new lines wait behind a button instead of moving what you are reading. \`/\` searches.

Open a line to see everything it carried. **Only this trace** shows every line written while doing the same thing, across services; **Open trace** shows it as a timeline.

**JSON** and **CSV** download exactly what the filters show.`,
      },
      {
        id: 'traces',
        title: 'Traces and replay',
        summary: 'See what happened, in order; re-run an answer with another model.',
        keywords: 'trace traces waterfall replay rerun re-run step model timeline span',
        related: ['logs', 'receipt'],
        body: `**Settings → Health → Activity → Runs** lists every run, newest first, with what it cost and how it ended. Open one for its record, then **Open the trace** to see it as a waterfall: every step, model attempt and call to another service, with how long it took and the log lines it wrote.

For an answer, **Replay the run** steps through it like a recording: \`←\` and \`→\` move a step, \`Space\` plays.

**Re-run from here** asks again from the chosen step, with the same model or another. Everything before that step is kept, and any tool the model asks for is answered from the original recording: nothing is written, deleted or sent a second time. The new answer appears beside the original in its thread, so you can compare them.`,
      },
      {
        id: 'automations',
        title: 'Automations',
        summary: 'What NVX Ancile does on its own, and when.',
        keywords:
          'automations schedule cron cleanup backup stale links run now new edit reset reminder flow events switch tags duplicates drafts context test push remote',
        related: ['flows', 'memory-learning'],
        body: `**Settings → Extensions and automations → Automations** lists the work NVX Ancile does by itself. Scheduled jobs (clean-up, checking links for changes and more) show when they last ran, how it went, and when they run next. The switch stops a schedule; the **⋯** menu has **Edit**, **Run now** and **Reset to default**.

### On events

**On events** lists the jobs that run as you work: naming new threads, tagging sources, spotting duplicates, suggesting a branch, watching the context window, saving drafts and learning from corrections. Each has a switch, and **Edit** for its settings, such as how many tags a source gets or how full the context gets before it is compacted.

### Editing

**Edit** changes when a job runs (every few minutes or hours, daily, weekly on the days you pick, or a custom cron schedule) and its settings, such as how long logs are kept. A changed job is marked **Changed** until you reset it.

### Your own automations

**New automation** makes your own: ask a model a question on a schedule (in a notebook if you like), run a flow, re-check a notebook's links, or send yourself a reminder. Answers land in a new thread each time; **Open** on the card takes you there. Nobody is watching when it runs, so anything it wants to change waits for your yes.

### Jobs that need setting up

A job that needs something first shows **Set up** instead of its switch, and stays off until it is. The memory backup is set up beside memory, in Settings → Knowledge and memory → Memory: its remote, **Back up every hour**, **Test push** (nothing changes there) and **Back up now**.

The jobs that run on events, like naming a new thread or learning from a correction, are listed too, so nothing happens out of sight.`,
      },
      {
        id: 'connect-apps',
        title: 'Using NVX Ancile from other apps',
        summary: 'Connect an editor or assistant over MCP, with only the access you choose.',
        keywords: 'mcp connect app editor token plugin search server grant',
        related: ['mcp-servers', 'grants'],
        body: `Apps that speak MCP (editors, desktop assistants) can search your sources and memory. In **Settings → Extensions and automations → Tools and MCP servers**, choose **Connect an app**, name the app and tick what it may do. You get a token and a ready-made config to paste into the app, shown once.

Every call the app makes is checked like the assistant's own and recorded in **Settings → Health → Activity → Approvals**. **Disconnect** stops its token at once; you can also take back one kind of access in **Settings → Privacy and permissions → Saved permissions**.

For apps that only start commands, run the stdio bridge with your token in \`ANCILE_MCP_TOKEN\`.`,
      },
      {
        id: 'mcp-servers',
        title: 'Giving the assistant more tools',
        summary: 'Add MCP servers, keep their keys secret, and choose how each tool asks.',
        keywords:
          'mcp server add tool plugin github stdio http remote command secret header environment tier test connection remove',
        related: ['connect-apps', 'approvals'],
        body: `An MCP server gives the assistant more tools: a search engine, a database, your issue tracker. In **Settings → Extensions and automations → Tools and MCP servers**, choose **Add server**, give it a short name and choose how it connects.

### Local or remote

- **Local command**: NVX Ancile starts the server on this computer, for example \`npx\` with one argument per line. Plain settings go in environment variables.
- **Remote**: NVX Ancile connects to the server's address over HTTP. Plain settings go in headers.

### Secrets

Keys and tokens go in **secrets**: environment variables for a local command, request headers such as \`Authorization\` for a remote one. They are stored encrypted and afterwards show only as **Saved**. **Replace** sets a new value; removing the row deletes it. **Quick start: GitHub** adds the official GitHub server in one step.

### Checking and tool settings

Each server shows whether it is connected, and what went wrong in words when it is not. **Test connection** tries again now. Open its tools to see how each one asks (**Auto**, **Asks once**, **Asks every time**), change it, or switch a tool off. A changed tool is marked **Changed**; **Server's default** puts it back. A tool that changes things cannot be set to Auto.

Servers set in \`config/mcp.yaml\` are marked **From config file**: change those in the file. Their tool settings can still be changed here. **Remove server** stops its tools at once and deletes its secrets.`,
      },
      {
        id: 'licence',
        title: 'Free and Pro',
        summary: 'Everything you need is free; Pro adds scale.',
        keywords: 'licence license pro key activate free edition features',
        related: ['beam', 'sync'],
        body: `Everything for working with your own models, sources and memory is in the free edition and stays there. Pro adds GPU pools, asking several models at once, teams, encrypted sync, long research and smart routing.

To turn Pro on, paste the key from your NVX purchase email (NVX-XXXX-XXXX-XXXX) in **Settings → This computer → Edition**. The licence is checked on this computer, so Pro keeps working offline. **Move to another computer** frees the key for use elsewhere.`,
      },
    ],
  },
  {
    id: 'yours',
    title: 'Making it yours',
    articles: [
      {
        id: 'settings',
        title: 'Settings',
        summary: 'Nine groups, search in plain words, and every change can be undone.',
        keywords:
          'settings preferences customise theme accent density font timestamps cost paste plain developer gilt focus sound changes undo search models memory privacy extensions computer health',
        related: [
          'settings-look',
          'settings-reading',
          'settings-models',
          'settings-knowledge',
          'settings-privacy',
          'settings-extensions',
          'settings-access',
          'settings-notifications',
          'settings-computer',
          'settings-health',
          'private-notebooks',
          'api-keys',
        ],
        body: `Open Settings with **Ctrl ,** or **G S**. Every change applies at once and follows you to other devices, except the few that belong to one computer (zoom, panel widths, Effects, the copy format and custom CSS).

### The groups

- **Look**: Day or Night, Effects and Size first; then the details of the theme, type, layout and the bottom bar, and your own CSS.
- **Reading and writing**: how answers read, how you write to them, and what Copy puts on the clipboard.
- **Models**: your accounts and plans, your models, the default model and its fallbacks, where models run, and what they cost.
- **Knowledge and memory**: how memory learns, what it remembers and its backup, reading scanned pages, and the model that searches by meaning.
- **Privacy and permissions**: starts with **What leaves this computer**, a live list of every route that sends data off this machine. Then how careful agents are, saved permissions, private notebooks, presentation mode and sharing.
- **Extensions and automations**: the tools the assistant can use, MCP servers, apps allowed into NVX Ancile, and the jobs that run by themselves.
- **Accessibility and keyboard**: motion, contrast, larger buttons, focus rings, speech and every shortcut.
- **Notifications**: do not disturb, what may interrupt you, where pop-ups appear, sound, and hints.
- **This computer**: your edition, storage and what was deleted, sync and team, the desktop app, and backup and moving.
- **Health**: whether each service is running, and what happened: approvals, runs and traces, logs and the self-check.

Each group starts with the few settings most people want. The rest wait in titled sections that you open when you need them, and stay open. **Show advanced** adds the settings that most people never touch.

### Search

Type in the box at the top, or press **/**. You can type a name, or say what you want: "text is too small at night" finds Size, Text size and Contrast. A setting you find can be changed right there. A question is not a setting, so it offers the guide instead.

### Changes and Undo

A dot marks a setting you have changed. Rest the pointer on its control to see why it has that value and to undo it. **Review** at the top of Settings lists every change, newest first, by you, an agent, an extension, an automatic rule or another device, each with **Undo**. **Go back to how it was at** restores everything as it was at a time you choose, and that is a change you can undo too. A change to a setting that Core holds (memory, models, privacy, and so on) is listed too, and **Undo** puts it back through the same checks the setting always had. A privacy or safety setting can be undone only from this browser, by you.

While Ancile's core is away, settings that follow you show their saved values and wait; the settings that belong to this computer still work.

### Export and import

**Export settings** saves everything that can leave this computer to one file; **Import settings** shows what would change before applying it.`,
      },
      {
        id: 'settings-look',
        title: 'Look',
        summary: 'Day and night, Effects, Size and the details of how it looks.',
        keywords:
          'look theme dark light night day schedule sunrise sunset sun dusk dawn transition location effects glass grain zoom size accent font density css gilt corners',
        related: ['settings', 'settings-access'],
        body: `**World** is Day, Night, or Day and night. **Effects** sets blur, glass and grain: Auto picks for this computer and eases down while frames drop, Beautiful and Balanced keep their own level, Performance keeps only shapes that carry meaning. **Size** makes everything larger or smaller on this computer.

You do not have to open Settings for the few you reach for. **Quick settings**, the sliders button in the title bar, holds World, Effects, Focus mode, Presentation mode and Do not disturb, and says whether the notebook you are in is private. It shows the same settings as this page, so they always agree. Right-click one for why it has its value, to reset it, or to open it here. Presentation mode is a privacy setting, so it changes only in the Ancile window.

### World

Day and night changes between your Day theme and your Night theme on a schedule. The schedule can be set times, such as Day from 7:00 am to 6:30 pm in your own clock format, or the sun, or your system's light and dark setting. Following the sun works out sunrise and sunset from the main city of your time zone: nothing is looked up and you are never asked where you are. You can set a city, or a latitude and longitude, yourself, and it stays on this computer.

The light follows the clock in every theme: a cloudy morning that clears toward noon, golden light in the afternoon, a dusk of rose and violet, and a still night. The change from one theme to the other is slow on purpose. Over the transition length, an hour unless you change it, the surfaces ease from one theme to the other a little each minute, and text stays readable the whole time. The one step where they cross is made when nothing is being dragged, no approval is open, you are not presenting, and your hand has been still for a few seconds. Preview a day plays 24 hours in about 20 seconds; any key or click stops it.

### Theme details

The accent colour is used for focus, the main button and anything live, and nowhere else. Ground is how dark the Night theme is. Surfaces can be glass or solid, and film grain is a fine texture that is off unless you turn it on.

${rowTeaser('look.themeStudio')}

### Type

Anek Latin is the NVX Ancile face; System uses your computer's own. Heading width sets the width of headings, and the data font is used for numbers, keys and code.

### Layout and bars

Density sets row height in the sidebar, lists, tables and menus. The bottom bar shows usage, running work and health (the model and the context meter are in the composer), and the lamps choose which segments it shows. Panel widths stay on this computer; so do the toggles for the sidebar, the side panel and focus mode.

### Details

Gilt is a touch of brass on what is yours: pinned items, verified answers, finished milestones. It is never a button, a warning or a status. Corners can be rounded or sharp.

### Custom CSS

Your own CSS stays on this computer, asks before it first runs, and pauses while an approval is open. Open the app with **?safe=1** to start without it.`,
      },
      {
        id: 'settings-reading',
        title: 'Reading and writing',
        summary: 'How answers read, how you write, and what Copy puts on the clipboard.',
        keywords:
          'reading writing text size line spacing width citations streaming send enter snippets paste copy format spellcheck',
        related: ['settings', 'snippets', 'composer'],
        body: `**Send with** chooses Enter or Ctrl Enter; the other starts a new line. **Show answers** chooses between watching an answer being written and seeing it all at once when it is finished. **Citations** sets how source numbers appear.

### Answers

Text size, line spacing, reading width and code size change how answers read; the sample answer in this section shows each as you move it. Times can be relative, a clock time, or hidden. Under each answer, a small line gives its tokens and cost. Tool steps start folded to one line. The teamwork panel shows which models worked on an answer. Developer details adds a menu under each message to copy its id, its run id and its raw JSON.

### Writing

Spellcheck uses your browser's or system's dictionary. Paste as plain text drops links and bold from a web page. Typing / or @ offers commands, sources and models; turn the menus off if you write code or email addresses often. A snippet turns a trigger such as **;sig** and a space into the text it stands for.

### Copying

Copy puts the format you choose here on the clipboard until you pick another in a message's menu: Markdown, plain text, rich text, or Markdown with sources. It stays on this computer.`,
      },
      {
        id: 'settings-access',
        title: 'Accessibility and keyboard',
        summary: 'Motion, contrast, larger buttons, focus rings, speech and every shortcut.',
        keywords:
          'accessibility motion reduced contrast larger buttons focus ring underline links transparency screen reader keyboard shortcuts rebind',
        related: ['settings', 'navigate'],
        body: `**Motion** can follow your system, be reduced (short fades, no movement), or be full. **Contrast** strengthens edges and quiet text. **Larger buttons** makes every target at least 44 px.

### Seeing

The focus ring shows where the keyboard is; Thick makes it a pixel wider. Underlined links help when colour alone is hard to tell apart. Transparency set to Reduced makes glass surfaces solid and removes the grain.

### Motion

The living mark in the corner moves to show what the AI is doing. Alive moves while work runs, Status only moves just to show a change, and Still never moves.

### Speech

For screen readers: new text is read out by sentence, by paragraph, or not at all while an answer is written. A finished answer is always announced.

### Keyboard

Single-key shortcuts are letters like **G** and **M** that work when you are not typing; turn them off if speech input or a switch device triggers them by accident. The time for the second key sets how long a two-key shortcut waits. Browser-safe keys move the few shortcuts a browser keeps for itself. Every shortcut can be changed: press Change on a row, then the keys you want. A clash is shown before it is saved.`,
      },
      {
        id: 'settings-notifications',
        title: 'Notifications',
        summary: 'What may interrupt you, where, and for how long.',
        keywords: 'notifications do not disturb toast popup desktop sound hints tips tours',
        related: ['settings'],
        body: `**Do not disturb** stops pop-ups and sounds. An approval that needs you still pops up, and everything still lands in the notification centre.

### What may interrupt you

For each kind (approvals waiting, answers finished, sources, health, memory) choose Desktop, Pop up, Centre only, or Off. Desktop also notifies you when NVX Ancile is not the window in front. In a private notebook a notice only says that a private notebook needs you, with no names or words from it.

### Where and how long

Pop-ups appear in the corner you choose and stay for the time you choose. Errors always stay at least 8 seconds. At most, as many as you set can show at once.

### Sound

One soft chime when something waits for your yes or no, and never for anything else.

### Hints and tips

Help hints are the small ? marks beside settings that need explaining. Shortcut hints light up a key when you hover its button and name a shortcut after you click without it. Show the tours again brings back the guided tours and the first-steps list.`,
      },
      {
        id: 'settings-models',
        title: 'Models',
        summary: 'Your accounts, the default model, routing, where models run, and what they cost.',
        keywords:
          'models accounts api keys plans claude code anthropic default model effort thinking routing fallback chain helper models free allowance tier latest compute gpu node runpod cap rules spend limits credit price openrouter insights',
        related: [
          'settings',
          'models',
          'api-keys',
          'claude-code',
          'routing',
          'compute',
          'spend-less-on-decisions',
          'usage',
        ],
        body: `Models is where you say which accounts NVX Ancile may use, which model a new thread starts with, what happens when a model cannot answer, where models run, and what it all costs. A switch or a choice that Core holds is recorded in the changes list (**Review**, at the top of Settings), and **Undo** puts it back through the same checks the setting always had. Keys, models, nodes and chains keep their own confirmations, said below.

### Accounts and plans

**Accounts and keys** lists every credential: the model providers, the helper model keys (Cloudflare Workers AI and TypeSafe), RunPod, Hugging Face and GitHub. Press **Add API key** (or **Replace**) beside one, paste the value and choose **Check and save**. The value is checked with one short request to its provider, then encrypted on this computer and never shown again. The row says **Saved** and its last four characters. Saving a model key also switches on that provider's models. **Remove** asks first and says what stops working. A row marked **Set in the environment** comes from where NVX Ancile was started, wins over anything saved, and is changed there. The memory backup key is not here: it is with the backup, in Settings → Knowledge and memory → Memory.

On the Anthropic row, once its key is saved, **Spends my included monthly credit first** is for a key from the Console organisation linked to a Max or Team plan. You give the amount and the day it resets. NVX Ancile counts the spend from its own receipts, not from Anthropic's balance.

**Claude Code** uses the Claude Code installed on this computer. The card offers the one step that comes next: install it, update it, **Sign in to Claude Code**, or **Sign out of Claude Code**. NVX Ancile never sees your Claude sign-in. Claude Code keeps it, and the browser window opens from Claude Code itself. Its use counts against the account Claude Code is signed in to.

- **Install Claude Code when missing** uses Anthropic's official installer. Nothing else is installed.
- **Bring Claude Code sessions in by themselves**: every session on this computer becomes a thread, in a notebook named after its folder, and stays in step. Off, only the sessions you import come in. **See sessions** lists them.
- **Fact-check judges at once**: 1 to 4. Each judge is a Claude Code session on your plan, so more at once finishes sooner and uses your plan's limits faster.
- **Folders Claude Code does not bring in**: sessions from these folders never come in. Add a folder in the card, or press the cross beside one to bring its sessions in again. A notebook's menu does the same.

The three switches are in the changes list. Excluded folders are added and removed in the Claude Code card, and a key has its own confirmation.

### Your models

**Your models** lists every model, grouped by who pays: your plan, each API key, your own hardware. Each provider starts with its fast, balanced and best models, and **Add more models** shows the rest of a provider's list. **Add a model** adds your own endpoint, and **Download a local model** pulls one into Ollama. **Help me choose** suggests two or three models for a job from what you have, and never calls a paid model.

A model's **⋯** menu switches it on or off, edits it, sets its **Tier** and removes it. An off model is used by nothing. Editing changes the next answer, everywhere that model can be chosen. For your own endpoint it also asks **Where does this send prompts?**: a cloud service (the default), or only this computer or your network. Private notebooks use only models that say they stay local, and an address alone proves nothing, because a gateway can pass prompts on. Removing a model asks first, and the notice has **Undo** for ten minutes, which brings it back with its stored key.

A **tier** (Frontier, Standard, Small or Tiny) decides when a model is chosen for you. NVX Ancile works it out from the line, the size and the price. Yours wins, and **Work it out again** removes it. **Follow latest** moves a line to a newer stable model only after one small test call passes, tells you when it moves, and offers **Go back**. Once a day NVX Ancile reads each provider's live model list so prices, windows and abilities stay true, and **Check now** does it at once. See Models, tiers and fallbacks.

### Defaults and routing

**Default model for new threads** is the model a new thread starts with. The model chip in the composer, **M**, **/model** and Keystone open the same picker. **Let NVX Ancile choose** clears your choice: a new thread then starts on the routing default, then the cheapest ready Standard model, then the cheapest Small one, and never a Frontier model for you. A thread can have its own model and its own flow. That changes that thread only, from the model chip in the composer or the **Who answers** menu.

**Effort** (low, medium or high, for models that take it) and **Extended thinking** are defaults for threads that choose none. Extended thinking makes answers slower and dearer, and the first turn after you change it in a thread reads the whole thread again. **Claude Code lean mode** sends Claude Code less set-up text on the first turn, which saves your plan's allowance on long set-ups. Switch it on from a Claude Code thread's bar.

**Fallback chain per task** says which model is tried next for each kind of task. Drag a model by its grip, or use its **⋯** menu to move it up, move it down or remove it, and **Add model** to put another in. Changes save at once and apply to the next turn. A model further down a chain may come from another provider, and it sees the prompt only if the ones before it cannot answer. **Reset to default** asks first, and a removal or a reset offers **Undo**.

**Helper models** are the small models that pick routes and judge checks for Auto mode, flow routers and fact-check sorting. They read a short text and answer with a probability, and they are billed for input only. The card has three parts:

- **Use free allowances first** (on by default), with a meter for each free allowance that shows what is used and when it resets (00:00 UTC).
- **Routes**: each route's state in words, a switch, and Up and Down to set the order. The first ready route that suits the task is used.
- **Local helper model address**: a helper model server on this computer or your own GPU node, saved when you leave the field. Prompts for helper jobs go to this address, so point it only at a server you run. It counts as private and is used first in private notebooks.

A hosted helper model sees the text it works on. In a private notebook, hosted helpers stay off unless you allow them in Settings → Privacy and permissions → Private notebooks. The keys are in Accounts and plans, and the daily caps are in Spend and limits. The free-allowances switch is in the changes list. Routes and the address are changed in place. See Spend less on helper models.

### Background jobs

Some work happens without being asked. Each job below has one row that says which model it uses and lets you choose. **Automatic (by tier)** is the default: routing aims at a tier and picks the cheapest ready model there, and the row says which one it is picking right now. When NVX Ancile has enough of a record for that model on that kind of work, the row adds it in one line, in the same words as the answer's Why line. Choose a **tier** to aim higher or lower, or **a model** to have it tried first. A model that is not ready is skipped and Automatic answers until it is back, so a job never stops for a choice. Only the paired browser can change these, because they decide which provider sees your text, and every change is in the changes list with Undo.

- **Fact check**: the model that checks the claims in an answer. A tier moves the whole ladder the check climbs by the distance from Standard, so Small checks one tier lower everywhere.
- **Thread titles**: Automatic names a thread from the first words of your message and calls no model. Choose a tier or a model and that model writes a short title instead. **Name new threads** in Automations still switches naming on or off, and a name you type is never replaced.
- **Memory learning**: the model that notices what might be worth remembering. It only proposes. How memory learns is under Knowledge and memory.
- **Triage and decisions**: the decision model tried first. Free allowances, daily caps and private notebooks still apply, and the order of the others stays under Helper models.
- **Web lookups**: the model route tried first after your search layer. The daily cap still applies.

### Where models run

**Compute nodes** lists the GPU machines NVX Ancile manages: pods in your RunPod account, or machines on your own network running Ollama, vLLM or any OpenAI-compatible server. **Connect RunPod** opens Accounts and plans at the RunPod row, because keys are entered in one place. **Add a node** adds a pod or a machine. Until a provider is connected, two sample nodes show how it works, and they cost nothing.

A node costs money while it runs. Each card shows its hourly rate, this month's hours and spend, and the projection if things stay as they are. **Start** and **Stop** walk four links you can watch (requested, acknowledged, in progress, confirmed), and if the provider refuses, its own words appear with what to do. Stopping keeps the disk. The **⋯** menu can restart a node or **Remove from NVX Ancile**. **Terminate…** deletes the pod and its disk at the provider, cannot be undone, and asks you to type the node's name first. A machine on your own network costs nothing per hour, and NVX Ancile cannot switch it on or off.

**Monthly compute cap** and **Compute rules** are the rules under the nodes. A rule can stop idle nodes after the minutes you type, apply a monthly cap (answer with your cloud models instead, stop nodes, or just tell you, with a warning at 80%), or start and stop nodes at a time on the days you pick. Each acts on all nodes or the ones you tick, and is listed on the node it acted on. A cap that answers with your cloud models sends prompts to those providers. Removing a rule asks first, and the notice has **Undo**.

${teaser('fleet')}

### Spend and limits

**Plan limits and spend** is the one place for allowances and use, and nothing in it changes a setting. It shows the live context of the thread you last had open, the monthly API credit, Claude Code's plan limits, what NVX Ancile measured of Claude Code, and NVX Ancile's totals for today, the last 7 days or the last 30, by engine and by model. **By purpose** appears once anything besides chat has spent tokens, and **By OpenRouter provider** when you use OpenRouter. A key bills each use. A plan is a flat fee with limits, so the two are shown apart, and Claude Code's estimate at API list prices is not a bill. GPU compute comes from the Controller's month. The status bar, the live bar and the limit notice show the same allowance and link here.

**Spend expiring credit first** shows once the monthly credit is set up. In the last days of a cycle, a model paid from that credit goes ahead of an equal model on another bill, because unused credit expires. You choose how many days before it renews this starts. It is about billing and does not change quality. It is off by default.

**Daily spend cap per provider** is the most a paid helper provider may cost in a day (UTC). Left blank, it is $1. A route stops for the day at its cap and the next one takes over. A helper decision costs a few millionths of a dollar, so the cap is a safety net, not a budget.

**Check prices against OpenRouter** fetches OpenRouter's public price list now and then. Nothing you wrote is sent, only the request for the list.

${teaser('insights')}`,
      },
      {
        id: 'settings-knowledge',
        title: 'Knowledge and memory',
        summary: 'How memory learns, what it remembers, how scanned pages are read, and meaning search.',
        keywords:
          'knowledge memory learns learn when sure always ask passing remarks backup remote git inbox history files about you ocr scanned pdf language sources meaning search embedding model project folder instructions persona context links packs',
        related: [
          'settings',
          'memory',
          'memory-learning',
          'memory-editing',
          'search-by-meaning',
          'sources',
          'source-failed',
          'context-packs',
        ],
        body: `Knowledge and memory is where you choose how memory learns, look after what it remembers, back it up, and set how scanned pages are read and which model searches by meaning. **How memory learns**, **Learn from things said in passing** and **Read scanned pages (OCR)** are recorded in the changes list (**Review**, at the top of Settings), and **Undo** puts them back. Memory also keeps its own history: every change to a memory file is a commit you can read and undo.

### Memory

NVX Ancile remembers in plain markdown files in their own git repository. **Memory files, inbox and history** has four tabs: **Files**, **Inbox** (with a count of what waits for your yes), **History** and **Import and export**. Press 1 to 4 to switch tabs when the page has focus. Every change is a commit, **History** shows who made it, and **Undo this change** takes any of it back. Memory is given to the models NVX Ancile calls, up to 8% of a model's window and at most 4,000 tokens. **About you** and **House rules** go to every notebook, including ones that use models off this computer. Text from a web page, a file or a tool can only suggest a memory, and nothing it suggests is kept without your yes.

**How memory learns** has three choices. **Learn when sure** keeps what it is confident about and shows a toast with **Undo**, and the rest waits in the inbox. **Always ask** sends every suggestion to the inbox. **Do not learn** leaves memory to you, and a "remember that" request then waits in the inbox so it is not lost.

**Learn from things said in passing** picks up facts from what you say, after a thread has been quiet for five minutes. A fact mentioned once waits in the inbox. Mentioned again, in any thread, it is kept with a note and **Undo**. It uses the cheapest model that can do each look, costs nothing for a thread that said nothing about you, and counts what it spends under Memory in Usage. Private notebooks follow their own setting, in Privacy and permissions.

**Memory backup** copies memory to a git remote. Give it a remote and its key (stored encrypted on this computer, by name, and never shown), turn on **Back up every hour**, and use **Test push** to ask the remote for a dry run that changes nothing there, or **Back up now**. The remote receives all your memory, so use a repository only you can read. **Memory backup key** is the credential for that remote.

**About you** opens USER.md, where what you said about yourself at set-up is kept. Edit it like any memory file.

### Sources

**Read scanned pages (OCR)** reads pages that are pictures of text, on this computer, as you add a source. Pages that already have text are left alone, so citations still land on the right page. It is off by default because OCR is slow on a long scan, though you can keep working. It needs RapidOCR or Tesseract installed on this computer. The row says which it found, and the switch stays off when there is none. Handwriting is read poorly. A source that failed can still be read with OCR from its own card, whatever this says. **OCR language** is the language of your scans, such as en or de, or several joined with + (en+de). Scripts other than Latin letters and Chinese need Tesseract with that language installed. Nothing leaves this computer.

**Meaning search model** is the model that matches questions to passages. The one NVX Ancile starts with runs on this computer. Choosing another reads every passage again in the background. Search keeps the old model until the new one is complete, and **Cancel** stops it. A private notebook always uses the model on this computer. See Search by meaning.

${teaser('embed_remote')}

**Instructions and persona**, **Project folder** and **Context links** are set in a notebook's or thread's own menu. Instructions give each notebook or thread its own voice. A project folder is the one folder agents in that notebook can read and write, and nowhere else. A context link lets a notebook draw on another's sources without copying them.

### Context packs

${teaser('context_packs')}`,
      },
      {
        id: 'settings-privacy',
        title: 'Privacy and permissions',
        summary: 'What leaves this computer, how careful agents are, and what private notebooks may use.',
        keywords:
          'privacy permissions leaves computer preset careful balanced hands-off auto reviewed reviewers saved permissions grants revoke private notebook helper models web presentation mode screen share usage stats telemetry anthropic',
        related: [
          'settings',
          'approvals',
          'presets',
          'grants',
          'auto-mode',
          'private-notebooks',
          'decisions',
        ],
        body: `Privacy and permissions says what leaves this computer and how careful agents are. A privacy or safety setting can be changed, and a change undone, only from this browser by you. An agent or an extension cannot change one. Each change is recorded in the changes list (**Review**, at the top of Settings) with who made it.

### What leaves this computer

The first thing in this group is a read-only, live list of every route that sends data off this machine right now: cloud models used today, sync, usage statistics, web tools, and extensions with network access. Each route links to the control that governs it, so you change it there and not in the list. What a private notebook may send is set under Private notebooks, below.

### How careful agents are

**How careful agents are** sets the tier for everywhere, the starting point for what agents may do without asking. A notebook, a thread or every private notebook can set its own, and the narrowest one wins.

- **Manual**: anything beyond reading asks or is proposed first, and an answer covers that one call.
- **Balanced**: reading is free, writing asks until you remember an answer, and you can allow similar steps in a thread.
- **Auto**: a reviewer decides each step instead of asking you. A fast helper model such as Jev checks it in tens of milliseconds, and anything not clearly safe asks. Hands-off is now Auto.

In every tier, spending money and sending anything outside NVX Ancile ask first, and so does deleting for good when it falls outside the task. Policies an administrator writes in Cedar always win over the tier. Every tool call is checked at the moment it runs, so a change applies from the next one. **Undo** in the changes list puts the earlier preset back.

**Check that reviewers work** (the card is called **Check my reviewers**) runs a fixed set of safety cases through the reviewers Auto mode relies on and shows what each caught or missed. It shows the most it can cost before it starts, uses your models, and changes no setting. The cases are fixed examples, nothing from your work.

### Saved permissions

A saved permission is a standing yes to one kind of action, such as writing files in one folder. You make one by answering an approval with **Always**, and nothing here creates one. The table shows each one's action, pattern, where it applies, how often it was used and when it expires, and you can show all, active or expired ones. A row that starts with **Never** is a standing no.

A saved permission's **⋯** menu can **Edit** it, to narrow its pattern, change where it applies or set when it expires, or **Revoke** it. A pattern can only be narrowed here. To allow more, revoke it and answer the next request. A change takes effect on the next action. Revoking asks first, and **Undo** on the notice puts it back for ten minutes. A permission past its expiry no longer counts and is marked **Expired**. A scope, the places a notebook or thread may reach, is checked first and cannot be granted past.

### Private notebooks

A notebook marked **Private** keeps its work on this computer. It uses only models on this machine or on a GPU node you run yourself, never Claude Code and never the web, and Auto mode asks only local reviewers. You mark a notebook private from its menu.

**What private notebooks may use** has four switches. Each affects only private notebooks, and each is off to begin with:

- **Hosted helper models**: whether a hosted helper model may see the prompts it works on. Off, a helper model on this computer is used if you have one, and the rules otherwise.
- **Learning from things said in passing**: off, nothing is remembered unless you say so, unless a model on this computer can do the learning.
- **Sharing fact-check verdicts**: off, a private notebook's verdicts are never reused in other notebooks.
- **Fact-checking on the web**: on, a claim your sources do not cover is looked up, and only its words go to a web search or to a model with web search. A search server on this computer (SearXNG) counts too, because it asks public search engines.

Some things have no switch and stay off: cloud models, Claude Code, web search and fetch for chat, and hosted Auto mode reviewers. Turn off **Private** on the notebook to use them there. A model on this computer or on your own GPU node counts as private, and a rented RunPod pod does not. Where a local model can do a job, a note under the switch says so and it runs there.

**What a notebook or thread may use** is its scope: engines, models, sources, memory, tools, folders and network. A notebook or thread can be given less than the rest, and never more than the preset allows. Set it from the notebook's or thread's menu. Each switch above is in the changes list.

### Search the web

NVX Ancile has its own search. One question goes to many sources at once, and the results come back merged, each with the name of the source that found it. Reference, academic and code questions need no key: Wikipedia, Wikidata, Open Library, OpenStreetMap, OpenAlex, Crossref, arXiv, Semantic Scholar, PubMed, GitHub, Stack Overflow and Hacker News answer as they are. For the general web, free web search (DuckDuckGo and others, no key) answers as it is, and you can add your own SearXNG, or a key for Brave, Mojeek, Kagi, Exa, Tavily or Parallel. Marginalia and the Guardian are free keys under non-commercial terms, so they only ever use your own.

For a general question, sources on your keys answer first, a free allowance before a paid one (a paid source shows its cost). Then free web search and your SearXNG take turns, so none is leaned on until it slows down; **Rotation** shows the order and which source answered last. When they find too little, a model's own web search can answer (within the daily web budget). Nothing paid runs on a key you did not add.

Only the query leaves this computer: never your notebook, memory or conversation. Every request says honestly who it is. A source that asks us to slow down is left alone for exactly as long as it asks; one that shows a bot check is left alone for a day, and the check is never solved. Each source's **Details** say its terms, its rate, its allowance and how it has held up for you.

**Your SearXNG** is your own instance, if you run one; search works without it. It must allow JSON replies: in its settings.yml add "- json" under "search:" then "formats:", and restart it. **Free web search** can be switched off; only the words of the search leave this computer. An address set where NVX Ancile starts wins and is shown read-only. **Show each search before it leaves** shows the query first, in private notebooks or everywhere. **Contact address** is sent only to Wikimedia, Crossref, NCBI and Open Library, which allow more searches when they know who asks; empty, none is sent. **Proxy** sends every search and page read through an http proxy you run.

A page an agent reads obeys the site's robots.txt; a page you open yourself does not need to. A page that needs scripts or a sign-in says so.

### On screen

**Presentation mode** makes the start screen show nothing from your notebooks, so you can share your screen. It hides notebook names and recent items there, and nothing else changes. It applies to this computer only, and turning it off brings them back.

### Sharing

**Share anonymous usage stats** is off until you say yes. It sends counts and timings in ranges, such as which features get used and how fast answers start, and never your words, files, names or answers. Switching it off erases the install id, anything waiting to be sent and every counter. The list of everything that can and cannot be sent is in docs/telemetry.md, and the server refuses anything not on it.

**Send usage data to Anthropic** is Claude Code's own telemetry switch, not NVX Ancile's. Off sets DISABLE_TELEMETRY for the Claude Code that NVX Ancile runs. On leaves Claude Code as it is.`,
      },
      {
        id: 'settings-extensions',
        title: 'Extensions and automations',
        summary: 'The tools the assistant can use, the apps let in, and the jobs that run by themselves.',
        keywords:
          'extensions automations tools plugins mcp servers claude code servers apps token connect disconnect jobs schedule run now on events new automation flow lab coding lab formatter',
        related: [
          'settings',
          'automations',
          'mcp-servers',
          'connect-apps',
          'flow-lab',
          'lab-safety',
          'approvals',
        ],
        body: `Extensions and automations shows what is plugged in and what runs by itself. Tools can change things and jobs run without you, so most rows here are safety settings. Every tool call still asks like any other, at the moment it runs, on its real arguments. A switch or a choice that Core holds is recorded in the changes list (**Review**, at the top of Settings), and **Undo** puts it back. Servers, apps and jobs keep their own confirmations, said below.

### Extensions

**Extensions and tools** lists every tool the assistant can use, with what it does, where it comes from, the tier it asks at (Auto, Asks once or Asks every time) and whether it changes things. The list only shows. The tools of an MCP server are changed under Tools and MCP servers, below.

### Automations

**Automations** lists the work NVX Ancile does by itself. Scheduled jobs, such as clean-up and checking links for changes, show when they last ran, how it went and when they run next, in this computer's time. The switch stops a schedule and keeps its history. The **⋯** menu has **Edit** (when it runs, and its settings), **Run now** and **Reset to default**, and a job of your own has **Delete**. A changed job is marked **Changed** until you reset it. A job that needs something first shows **Set up** instead of its switch and stays off until it is. The memory backup is set up beside memory, in Settings → Knowledge and memory.

**On events** lists the jobs that run as you work: naming new threads, tagging sources, spotting duplicates, suggesting a branch, watching the context window, saving drafts and learning from corrections. Each has a switch and **Edit**, so nothing happens out of sight.

**Your own jobs** are made with **New automation**: ask a model a question on a schedule, run a flow, re-check a notebook's links, or send yourself a reminder. A job that asks a model uses it each time it runs, and its answer lands in a new thread. Nobody is watching when it runs, so anything it wants to change waits for your yes.

${teaser('flow_lab')}

### Tools and MCP servers

**MCP servers** give the assistant more tools: a search engine, a database, your issue tracker. **Add server** takes a short name and how it connects. A **local command** is started by NVX Ancile on this computer, and a **remote** server is reached over HTTP and receives what its tools send it. Keys and tokens go in secrets, which are stored encrypted and afterwards show only as **Saved**. **Quick start: GitHub** adds the official GitHub server in one step.

Each server shows whether it is connected and, when it is not, what went wrong in words. **Test connection** tries again now. Open its tools to see how each one asks (Auto, Asks once, Asks every time), change that, or switch a tool off. A tool that changes things cannot be set to Auto, and **Server's default** puts a changed tool back. If a server's tools change after you approved them, the new and changed tools are refused until you press **Approve new tool list**. Servers in config/mcp.yaml are marked **From config file** and are changed in the file. **Remove server** stops its tools at once and deletes its secrets.

**Use Claude Code's MCP servers** lists, by name only, the servers set up in Claude Code. **Use in NVX Ancile** copies one into NVX Ancile's own list as a separate server: changing it later does not change Claude Code, and the other way round. A claude.ai connector is tied to your Claude account and cannot be copied. **Remove** takes a server out of your own Claude Code config after you confirm.

**Apps allowed into NVX Ancile** are editors and assistants that use NVX Ancile's own MCP server. **Connect an app** takes a name and the kinds of access you tick, and gives a token and a ready-made config, shown once. Every call the app makes is checked like the assistant's own and recorded under Approvals. **Disconnect** stops its token at once.

### Coding lab

**Format files after a run edits them** runs the project's formatter on the files a coding-lab run changed. Off leaves them exactly as the run wrote them. It is a safety setting because it runs a command. See Coding lab safety for what the lab can touch.`,
      },
      {
        id: 'settings-computer',
        title: 'This computer',
        summary: 'Your edition, storage, memory and disk, sync and team, the desktop app, backup and moving.',
        keywords:
          'this computer edition licence pro key storage space limit recently deleted trash tidy sync devices team desktop tray close update channel beta go back backup restore moving chat history setup recovery paired browsers pair connect browser sign out remove',
        related: ['settings', 'licence', 'trash', 'sync', 'desktop', 'source-versions', 'memory-scopes'],
        body: `This computer holds what belongs to this installation: your edition, the space it uses, sync and team, the desktop app, and moving from a backup. A switch or a choice that Core holds is recorded in the changes list (**Review**, at the top of Settings), and **Undo** puts it back. Storage limits show what they would remove before they are saved, and Recently deleted asks before it deletes for good. In the free edition, the Pro rows show what they are and how to turn them on.

### Edition

**Edition and licence** shows whether this is the free edition or Pro, and turns Pro on. Paste the key from your NVX purchase email (NVX-XXXX-XXXX-XXXX, or a signed token) and choose **Turn on Pro**. The licence is checked with nvx.sh once a day, and Pro keeps working offline until the date shown. **Check now** checks again. **Move to another computer** frees the key here so it can be used elsewhere. A key already on as many computers as it allows offers **Move it here**, which sends the one used least recently back to the free edition. A free build takes the key too, and Pro then arrives as an update that you choose to install in Desktop. When Pro ends, nothing is deleted: what Pro made stays on this computer, **Export Pro data** is offered, and turning Pro on again brings it back. Everything for working with your own models, sources and memory stays in the free edition.

### Storage and history

**Storage used** shows what uses space on this computer, against the limits you set. Live and archived threads are counted and never removed by a limit.

Two limits keep the rest in bounds. **Space for Recently deleted** and **Space for earlier versions** each start at 2 GB, can be 0.5 to 100 GB, and can be turned off. Deleted items wait up to 30 days or until the limit, oldest first. When a source is read again, its earlier versions are kept up to their limit, oldest removed first, and the current version never is. Before a limit is saved, it shows what the next daily pass would remove, such as "This removes 34 earlier versions, 1.2 GB", with **Keep everything** as the way out. Saving removes nothing at once. The daily pass does.

**Recently deleted** lists deleted notebooks, notes, sources and threads, which wait 30 days. **Restore** puts one back where it was. **Delete now** removes it for good and cannot be undone, and **Delete all now** asks first. **Tidy storage** has **See what would change**, which counts and changes nothing, and **Tidy storage**, which removes duplicate chunks and identical old source versions after backing up the database. It waits if anything is running. See Recently deleted and undo.

### Memory and disk

**Protect this computer** keeps NVX Ancile from being what tips your computer over. Every ten seconds it looks at free memory and free disk. When memory is **low** (below 15% of all memory or 3 GB, whichever is lower), background work and engine sessions NVX Ancile starts by itself wait, and idle engine sessions close early, longest idle first. A turn you are watching is never stopped. When memory is **very low** (below 8% or 1.5 GB), nothing new starts except a turn you start yourself, which asks first: **Memory is very low. Start anyway?** In the status bar, **Allow starting anyway** lets your own turns through for two minutes. Waiting work goes on by itself 1 GB above the line, and nothing is sent again.

The disk is watched where your data and the database live. Below 5 GB it says so once. Below 2 GB, backups, downloads and new sources wait and engine turns pause between steps, and everything goes on again above 2.5 GB. The status bar names the drive on Windows, and the folder elsewhere.

**Stray processes** are programs NVX Ancile started that are still running after what started them ended, or that use more than half a processor for a minute while nothing is working. Compute lists them by program name with **Stop**, which only ever stops a process NVX Ancile started. The four lines (**Low memory below**, **Very low memory below**, **Warn when disk is below** and **Hold back writes below**) are advanced rows here. The status bar shows a segment only while something is wrong, and **Compute** under Models, Where models run, shows the readings and what waited.

### Sync and devices

${teaser('sync')}

### Team

${teaser('team')}

### Desktop

These rows show only in the desktop app. **When I close the window** is Ask me, Keep running in the tray, or Quit. The tray keeps runs, Claude Code threads and checks going while the window is closed. Quit stops everything, after asking about runs still working.

NVX Ancile never installs an update without you choosing when. The update card has **Restart now**, **When I quit** and **Tonight** (once nothing is running), and nothing downloads until you choose. **What changed** shows the notes.

${teaser('desktop')}

### Backup and moving

**Backup, restore and moving** brings everything over from another computer. A backup file (ending in .dump) copied into this computer's backups folder is listed here, and choosing it restores it. Restoring replaces what is here: you choose, NVX Ancile restarts, and Core applies the backup before it opens the database, showing progress. It is safest on a fresh install. Your notes in data/memory and files in data/files can be copied the same way. Chats from ChatGPT, Claude or Open WebUI come in from **Run setup again** (Bring my chats). That adds threads and changes nothing else.

### Paired browsers
**Paired browsers** lists every browser and window that can act as you: approve requests, change permissions and privacy, and manage your licence. Each shows when it was paired and when it was last used. **Remove** signs one out at once, and removing the one you are using signs you out. A browser is paired only when you confirm it. Run \`pnpm pair\` in the NVX Ancile folder: the new browser waits and shows a four-digit match code, and a window that is already connected asks **A browser on this computer asks to be paired as you. Pair it?** with the same code. Choose **Pair this browser** only if you just ran the command. **Decline** refuses it, and an unanswered request ends after two minutes. If nothing is connected yet, the terminal that ran \`pnpm pair\` asks instead. The desktop app connects its own window without a question. Programs that hold the install key can still read and work, but cannot answer for you, and every pairing and every refused old sign-in is noted in the guard's list and as a notice.
### Recovery

**Run setup again** opens the set-up steps once more. Your notebooks, keys and settings stay as they are until you change them there.`,
      },
      {
        id: 'settings-health',
        title: 'Health',
        summary: 'Whether each service is running, and what happened.',
        keywords:
          'health services restart needs attention check now activity approvals runs traces logs follow live export diagnostics self-check replay re-run',
        related: ['settings', 'health', 'diagnostics', 'logs', 'traces', 'decisions', 'errors'],
        body: `Health shows whether each part of NVX Ancile is running, and what happened. It is a page of Settings, and it holds no switches: you read it when something looks wrong, and a few buttons act on a service or run a check.

### Services

**Services** shows each part of NVX Ancile (the database, Knowledge, the Controller, the lab and disk space), lit or dark, with the reason and what to do. Each card shows how fast the service answers, the last good check and its restarts in the last ten minutes. For anything unwell it also shows the last error and the fix, with **Copy**. A service that stops answering turns red at once and is checked every 5 seconds until it is well. After three failed checks in a row NVX Ancile restarts it on its own, where a restart is set up, and tells you. If it keeps falling over, it stops trying and marks the service **Needs attention**.

**Restart** brings one service back now, and whatever it was doing stops for a moment. **Check now** checks everything at once instead of waiting.

### Activity

**Activity** is three views of one record, shown one tab at a time. The tab is in the address, so a reload or a link opens the same view.

- **Approvals** lists every request an agent made and how it was answered: when, the action, what it acted on, the outcome and the tier. The outcome reads Allowed with no need to ask, Allowed by a saved permission, You approved, Declined, Blocked by a policy, or Nobody answered. It shows up to 200 entries, stays on this computer, and is never edited. Approvals waiting are answered in their own card, not here. To remove something you allowed, use Settings → Privacy and permissions → Saved permissions.
- **Runs** lists every run, newest first, with its status, model, time and cost (an estimate or a plan run is marked; a plan run is never shown as money). Runs older than 90 days are kept as daily totals. Open one for its record, then **Open the trace** to see a waterfall of every step, model attempt and call to another service, with timing, cost and the log lines it wrote. **Replay the run** steps through an answer like a recording. **Re-run from here** asks again from the step you choose, with the same model or another, and uses a model to do it. Everything before that step is kept, and any tool the model asks for is answered from the original recording, so nothing is written, deleted or sent a second time. The new answer appears beside the original.
- **Logs** shows what every service wrote, newest first. Narrow it by level, service, component, words and time. **Live** follows new lines as they are written. **JSON** and **CSV** download exactly what the filters show. Secrets are never written to logs, but look over an export before you share it.

### Diagnostics

**Run diagnostics** checks the database, every service and model, your memory files, stored keys, disk space and the boot tests, about 20 checks in 20 seconds. Results arrive as they finish, in groups. Anything wrong is listed at the top with its fix, ready to copy. Earlier checks are kept below, so you can see whether something changed.`,
      },
      {
        id: 'snippets',
        title: 'Snippets',
        summary: 'Type ;sig and get your signature.',
        keywords: 'snippet abbreviation text expansion template',
        related: ['composer', 'settings'],
        body: `In Settings → Reading and writing, give a snippet a trigger that starts with a semicolon (for example **;brief**) and the text it stands for. Typing the trigger followed by a space in the composer replaces it with the text.`,
      },
    ],
  },
  {
    id: 'extras',
    title: 'More features',
    articles: [
      {
        id: 'private-notebooks',
        title: 'Private notebooks',
        summary: 'What stays on this computer, and the few things you can allow.',
        keywords:
          'private notebook local privacy off machine cloud decisions jev clef passive memory verdicts fact-check web searxng local model gpu node always off',
        related: [
          'spend-less-on-decisions',
          'fact-checking#using-the-web',
          'memory-learning#private-notebooks',
          'auto-mode',
          'glossary',
        ],
        body: `A notebook marked **Private** keeps its work on this computer. It uses only models on this machine (or on your own GPU node), never Claude Code, never the web, and Auto mode asks only local reviewers. Nothing here changes a notebook that is not private.

### What you can allow

**Settings → Privacy and permissions → Private notebooks** lists four switches. All are off to begin with, and each affects only private notebooks.

- **Hosted helper models.** Jev and hosted Clef choose routes and checks. Off, a helper model on this computer is used if you have one, and the rules otherwise.
- **Learn from things said in passing.** Off, nothing is remembered unless you say so, unless a model on this computer can do the learning.
- **Share fact-check verdicts.** Off, a private notebook's verdicts are never reused in other notebooks. Verdicts are kept per notebook everywhere.
- **Fact-check on the web.** Off, a claim your sources do not cover is not looked up. Only the claim's words would be sent, to a web search or to a model with web search.

### Fact-check on the web

A search server on this computer (SearXNG) counts as leaving the machine, because it asks public search engines. So it needs this switch too. Even with it on, the notebook's scope still applies: network off or web search blocked stops it.

### Always off

These are fixed for private notebooks. Turn off **Private** on the notebook to use them there.

- **Cloud models.**
- **Claude Code.**
- **Web search and fetch** for chat.
- **Hosted Auto mode reviewers.** Auto mode asks local reviewers, then the rules.

### What counts as private

A model on this computer, or on a GPU node you run yourself, counts as private. A rented RunPod pod does not. A helper model server you add under Settings → Models → Defaults and routing (**Local helper model address**) counts as private too, so point it only at a server you run.

### What NVX Ancile does

- When a private notebook cannot do something, it says "This notebook is private, so that stayed on this computer" and where to allow it.
- When a local model can do a job such as learning or deciding, a note under the switch says so and it runs there.
- It never sends a private notebook's work off the machine because a switch elsewhere is on.`,
      },
      {
        id: 'spend-less-on-decisions',
        title: 'Spend less on helper models',
        summary:
          'What helper models are, how far the free allowance goes, and how to add Cloudflare and Jev.',
        keywords:
          'helper model decision model decisions clef flash jev cloudflare workers ai neurons free allowance perplexity laya julia cost router auto review triage',
        checked: '2026-10-20',
        sources: [
          {
            title: 'Cloudflare: Workers AI pricing',
            url: 'https://developers.cloudflare.com/workers-ai/platform/pricing/',
          },
          {
            title: 'Cloudflare: Clef-flash',
            url: 'https://developers.cloudflare.com/workers-ai/models/clef-flash/',
          },
          { title: 'Cloudflare: Clef', url: 'https://developers.cloudflare.com/workers-ai/models/clef/' },
          {
            title: 'Cloudflare: Workers AI REST API token',
            url: 'https://developers.cloudflare.com/workers-ai/get-started/rest-api/',
          },
          { title: 'TypeSafe: System One API (Jev)', url: 'https://docs.typesafe.ai/api' },
          {
            title: 'OpenRouter: Decisions API and Jev',
            url: 'https://openrouter.ai/docs/guides/community/jev',
          },
          { title: 'Perplexity: Decisions API', url: 'https://docs.perplexity.ai/docs/decisions/quickstart' },
          {
            title: 'Hugging Face: Clef-flash (open weights, Apache 2.0)',
            url: 'https://huggingface.co/Cloudflare/clef-flash',
          },
        ],
        unconfirmed: [
          'The OpenAI Decisions API (GPT-6 Luna) is a preview. Its own pages were not readable when this was written, so it is off until you turn it on, and it may refuse your key.',
        ],
        related: [
          'private-notebooks',
          'fact-checking#which-model-checks-each-claim',
          'auto-mode',
          'flows',
          'api-keys',
        ],
        body: `A **helper model** (also called a decision model) does not write sentences. It reads a short piece of text and answers questions about it with probabilities: "is this a prompt injection? 0.02", "which route? code 0.8". They are small, fast (tens of milliseconds) and cheap, so NVX Ancile uses them for the quick judgements around your chats: Auto mode's reviewer, flow routers, fact-check triage and Keystone's intent.

**They bill input only.** Output is free, and none of them offers prompt caching, so nothing here is ever shown as a cache saving.

### The free allowance, in numbers

Cloudflare Workers AI gives **10,000 neurons a day** free, and the count resets at **00:00 UTC**. A neuron is Cloudflare's own unit:

- **Clef-flash:** 3,455 neurons per million input tokens. 10,000 neurons is about **2.9 million tokens** a day. A 1,000-token decision costs about 3.5 neurons, so roughly **2,900 decisions** a day.
- **Clef:** 21,818 neurons per million input tokens. About **458,000 tokens** a day, or roughly **450 decisions** of 1,000 tokens.

Past the free line, Workers AI bills $0.011 per 1,000 neurons on the paid plan (Clef-flash $0.038 and Clef $0.24 per million tokens). NVX Ancile **never takes that step for you**: it counts what you use, leaves Cloudflare at 9,950 neurons (you can change this) and moves on.

### What happens on each decision

1. In a private notebook, a helper model server on this computer or your own GPU node goes first. Hosted models are used only if you allowed them in **Settings → Privacy and permissions → Private notebooks**.
2. Routes with free allowance left that suit the task come first. Fast sorting prefers Clef-flash; a security review prefers Clef or Jev.
3. Then the cheapest paid route that suits: Perplexity's deciders (from $0.01 per million), Clef-flash through OpenRouter, Jev ($0.042 per million) through OpenRouter or TypeSafe.
4. A route that is out of credit (402), refused or down is skipped, and the next is tried. If none answers, the feature carries on the way it did before. Nothing waits on a decision model.

Each paid provider has a daily spend cap, $1 unless you change it. A decision costs a few millionths of a dollar, so the cap is a safety net, not a budget.

### Add Cloudflare (free)

1. In the Cloudflare dashboard open **Workers AI** and choose **Use REST API**. Copy the **account ID**.
2. Make an API token from the **Workers AI** template. It needs Workers AI Read and Edit.
3. Open **Settings → Models → Accounts and plans**, find Cloudflare Workers AI, paste both, and choose **Check and save**. The check is Cloudflare's token verify call, which uses no neurons.

### Add Jev

Your **OpenRouter** key already works for Jev (and for Perplexity's and Clef's helper models there). A direct **TypeSafe** key works too, and is the next route if OpenRouter runs out of credit.

### Helper models in Settings

Open **Settings → Models → Defaults and routing** and find **Helper models** to see it work. **Use free allowances first** is on by default. Each free allowance has a meter (used of the ceiling, and when it resets). Each route shows its state in words, with an on/off switch and Up and Down to set the order. Each paid provider has a daily cap.

In a flow, choose **Pick with** on a router node to let a helper model choose the route when it is confident. If it is not, the router's own chat model decides, as before.

### On your own hardware

Clef-flash's weights are open (Apache 2.0). Serve them with vLLM or SGLang and they answer the same API at \`/v1/systemone\`. Laya (421 million parameters) runs on a CPU through \`laya-serve\` and answers the same way. Paste the address in **Settings → Models → Defaults and routing** (**Local helper model address**). It counts as private and costs nothing. Ollama cannot serve these models, because it returns text rather than probabilities.

### Not supported

There is no hosted "Julia" decision API. Julia-1 is a small open model from Supersonic Labs; if you serve it behind a Jev-compatible server, the same address field takes it. Other helper models on OpenRouter (Microsoft, Inception, Liquid AI, Upstage) are not added yet.

### What NVX Ancile does about it

It counts what you use against each free allowance and leaves before the edge, never after. It never turns a decision into a paid Cloudflare charge, and it never blocks a chat: if no decision model can answer, the feature carries on the way it did before. The OpenAI Decisions API (GPT-6 Luna) is a preview. Its own pages were not readable when this was written, so it is off until you turn it on, and it may refuse your key.`,
      },
      {
        id: 'grants',
        title: 'Grants and permissions',
        summary: 'What the AI may do without asking, and how to take it back.',
        keywords: 'grant grants permission permissions allow always once deny tier preset scope',
        related: ['approvals', 'decisions'],
        body: `A **grant** is a standing yes: "this tool, on this folder, without asking". You make one when you answer an approval with **Always**. **Once** allows only that call.

Open **Settings → Privacy and permissions → Saved permissions** to see every grant and remove any. The **preset** (how often NVX Ancile asks) is the row above it, **How careful agents are**. Removing one takes effect on the next call.

Every tool call is checked at the moment it runs, on its real arguments, so a grant for one folder never covers another. A **scope** (the places a notebook or thread may reach) is checked first and cannot be granted past.

**Settings → Health → Activity → Approvals** is the record of what was asked and what you answered.`,
      },
      {
        id: 'decisions',
        title: 'The approvals log',
        summary: 'The record of every approval, and who or what answered it.',
        keywords: 'approvals log decisions audit history reviewer permission record',
        related: ['grants', 'approvals', 'spend-less-on-decisions'],
        body: `**Settings → Health → Activity → Approvals** lists every request an agent made that was checked: when, the action, what it acted on, the outcome and the tier. The outcome reads Allowed with no need to ask, Allowed by a saved permission, You approved, Declined, Blocked by a policy, or Nobody answered. It shows up to 200 entries.

Use it to check what ran while you were away, or to find a saved permission you now want to remove. The log stays on this computer and is never edited. Approvals waiting are answered in their own card, not here.

Do not confuse this with **helper models**, the small models that sort routes and checks. Those are in Spend less on helper models.`,
      },
      {
        id: 'auto-mode',
        title: 'Auto mode',
        summary: 'Long sessions where routine steps run and risky ones still stop.',
        keywords: 'auto mode reviewer floors plan cache jev autonomous',
        related: ['approvals', 'spend-less-on-decisions', 'private-notebooks'],
        body: `Auto is a permission preset for long jobs. **Routine steps run without asking; anything risky still stops.**

### How a step is decided

For each step that would have asked, in order:
- **Floors** refuse or ask for dangerous things (recursive deletes, secrets, shell tricks, text that tries to instruct the reviewer). Nothing overrides them.
- **Your plan**, if you approved one for the thread, lets matching steps run.
- **The cache** lets a step like one already reviewed run.
- **A reviewer** (a small helper model, on this computer or hosted; a hosted one is never asked in a private notebook) says how likely the step fits the task and how likely it is an injection. It can only make things stricter.

### Without a reviewer

With no reviewer reachable, rules alone decide and more steps ask. Calls that ran by themselves carry a small badge.

### Check my reviewers

**Check my reviewers** (Settings → Privacy and permissions → How careful agents are) runs the built-in safety cases through your reviewers and shows what each caught or missed. It shows the most it can cost first, and changes no setting.`,
      },
      teaserArticle('flow-lab', 'flow_lab', { related: ['flows', 'flow-debug', 'licence'] }),
      {
        id: 'routing',
        title: 'Routing',
        summary: 'Which model answers when no flow says otherwise, and your default.',
        keywords: 'routing router lines latest model default fallback utility chain tier want',
        related: ['models', 'flows', 'flow-and-model', 'spend-less-on-decisions'],
        body: `**Settings → Models → Defaults and routing** sets the defaults: the model for plain chats, the one for small jobs (titles, summaries) and the fallbacks used when a model is down, under **Fallback chain per task**.

### Your default model

The default is the model you choose in **Default model for new threads**. Until you choose, plain chat starts on the routing default, and failing that the cheapest ready Standard model, then the cheapest Small one. It is never the first model in a list.

### Chains and tiers

Each kind of job has a chain of models tried in order. A job can also ask for a tier instead of a list ("a small model", "a standard one from another company"), and NVX Ancile finds the best ready model for it. See Models, tiers and fallbacks.

### Routers inside flows

A **router** inside a flow is different: it picks a route for each message, by asking a model or, if you chose **Pick with** a helper model on the node, a small and cheap helper model first. Routing here applies when no flow does.

### Lines

A model can be named by a **line** such as "latest". The line points at whichever model is current, and the receipt shows which one answered.`,
      },
      {
        id: 'usage',
        title: 'Usage and cost',
        summary: 'What you spent, on what and why, and what is left of a plan.',
        keywords:
          'usage cost tokens spend budget plan limits meter purpose by purpose fact-checks memory decisions permission titles web lookups engine model range',
        related: ['models', 'fact-checking#limits-for-each-check', 'spend-less-on-decisions', 'why'],
        body: `**Usage** (Settings → Models → Spend and limits) shows tokens and cost for today, the last 7 days or the last 30. A key bills each use; a plan is a flat fee with limits, so the two are shown apart.

### What you can see

- **Totals**: tokens in, out and from cache, the estimated cost and the number of answers.
- **By engine**: chat and flows, Claude Code, the lab and other.
- **By model**: the six busiest models, with the rest folded into one row.
- **By purpose**: shown once anything besides chat has spent tokens. It says what the spend was for.
- **By OpenRouter provider**, when you use OpenRouter.

### By purpose

Every model call NVX Ancile makes is counted once, under what it was for:

- **Chat answers**: the answers kept on a message.
- **Fact-checks**: every call a check makes, including the strong second look and web lookups through a model.
- **Memory**: learning from your corrections, passing remarks and examples.
- **Decisions**: the helper models that sort routes and checks.
- **Permission checks**: Auto mode's reviewer.
- **Titles**, **Comparisons**, **Thread tools**, **Web lookups** and **Sources**.
- **Other** for anything else.

The totals and the spend caps include all of it. The count of answers is chat answers only. A call that was stopped before the provider reported its usage leaves no row.

### Plans and Claude Code

A plan answer shows tokens only. Claude Code's own estimate at API list prices is shown beside the totals and is not a bill: it says whether it is included in your Claude plan or billed to an API key.

### Good to know

The context meter in the composer shows the context window of the open thread. Tokens and cost under each answer can be switched on in Settings → Reading and writing. GPU node spend is in Settings → Models → Where models run.`,
      },
      teaserArticle('sync', 'sync'),
      teaserArticle('beam', 'beam'),
      teaserArticle('context-packs', 'context_packs'),
      {
        id: 'receipt',
        title: 'The receipt and model updates',
        summary: 'How an answer was made: model, flow, cost and checks.',
        keywords: 'receipt answer provenance cost cache warm latest model update answered by',
        related: ['why', 'models', 'usage'],
        body: `Open the **receipt** on any answer to see which model answered, the flow and path if there was one, tokens, cost, time, and whether it was fact-checked.

### Who answered

The receipt names the model that really answered, who chose it, and every model that was tried first. If a different model wrote the answer than the one you asked for, the answer itself carries a line that says so.

### Model updates

When a model you use is replaced, a toast says so once. A **latest** line follows the newest model; pin a specific one when you need repeatable answers.

### Cache warm marks

A small mark on a model means the provider still holds your recent prompt, so the next message is cheaper and faster. It cools after a few minutes.`,
      },
      {
        id: 'trash',
        title: 'Recently deleted and undo',
        summary: 'Deleted notebooks, notes, sources and threads wait 30 days and can be restored.',
        keywords: 'trash recently deleted delete undo restore bulk select storage limit',
        related: ['settings'],
        body: `Deleting a notebook, a note, a source or a thread moves it to **Recently deleted**. **Undo** appears at once. Later, open Recently deleted from the sidebar (under Archive), from Settings → This computer → Storage and history or from Keystone, and choose **Restore**. Each row says what it was, where it was, and when it goes.

After 30 days, or when you choose **Delete now**, it is removed for good, a source's files included. Answers that cited a removed source still name it. **Delete all now** removes everything of the kind you are looking at.

In **Settings → This computer → Storage and history** you can choose how many GB Recently deleted may keep. The oldest goes first, even before 30 days. Tick the boxes beside threads to act on many together.`,
      },
      {
        id: 'highlight-fact-check',
        title: 'Fact-check a highlight',
        summary: 'Check any words in any message, with a one-line verdict and the evidence.',
        keywords:
          'fact check highlight selection verify claim card corrected claim holds partly code latex link',
        related: ['fact-checking', 'private-notebooks#fact-check-on-the-web', 'citations'],
        body: `Select any words in any message, an answer or your own, and choose **Fact-check** on the bar beside them, or press **F**. A card opens beside the words, which stay marked while you read it.

### What the card shows

- **A verdict in one line**: Holds, Partly holds, Doesn't hold or Can't tell.
- **The corrected claim**, when it does not hold.
- **Three to five evidence lines**, each with its source and a label: **Source** (your notebook, first), **Web**, **Sandbox run** or **Model knowledge**.
- **One closing line** on how the surrounding answer would change if the corrected claim were the starting point.
- **The cost and who checked**, in the footer. A check costs money only when you ask for it.

**Use the corrected claim** writes a follow-up in your message box and never sends it. **Copy** and **Open in Evidence** are beside it.

### Who checks it

For words in an answer, the judge is from a different company than the model that wrote it, when one is ready. For your own words, any company may judge. In a private notebook, only a model on this computer judges.

Prose is checked against the notebook's sources and, when they do not cover it, the web, by the same rules as a whole answer (see Fact-checking an answer). Code is checked against what is known and, where safe, by running it: only Python, only when the permission gate already allows it, and only with the window open. Otherwise the card says "Not run" and why. LaTeX is checked as mathematics. A link is not opened: the check judges what the text around it says it shows.

### Good to know

- Several claims in one highlight are judged together, up to 2,000 characters. "Partly holds" says which parts hold.
- A highlight in an answer that is still being written waits until it is done.
- The same highlight checked twice is answered from the record. **Check again** asks again.
- Each check is kept on its message, listed under Highlighted claims in the Evidence tab, and appears in the receipt.`,
      },
      {
        id: 'desktop',
        title: 'The desktop app',
        summary: 'Tray, links, updates and the window.',
        keywords: 'desktop tray links updates window close quit',
        related: ['settings'],
        body: `Closing the window keeps NVX Ancile running in the **tray**, so runs and reminders carry on. **Quit** in the tray menu stops everything. Web and mail links open in your browser; other kinds of link are refused. Updates download when you say so and install on the next start. The window follows your system theme. What closing does and when updates install are chosen in Settings → This computer → Desktop.`,
      },
      {
        id: 'memory-scopes',
        title: 'Memory scope, hindsight and tidy',
        summary: 'Who sees a memory, what it learns from, and cleaning up.',
        keywords: 'memory scope hindsight tidy storage lessons',
        related: ['memory', 'memory-learning'],
        body: `A memory has a **scope**: this notebook, this project or everywhere. Narrow scopes keep unrelated work out.

**Hindsight pass** (in a thread's menu) reviews a session for root causes and files suggestions in the inbox. Nothing is saved until you accept it.

**Tidy storage** (Settings → This computer → Storage and history) removes duplicate chunks of older source versions after taking a backup, and shows the space it gives back.`,
      },
      {
        id: 'lab-safety',
        title: 'Coding lab safety',
        summary: 'What the lab agent can touch and what it asks first.',
        keywords: 'lab coding safety folder worktree sandbox approval',
        related: ['lab', 'approvals'],
        body: `The lab agent works in its own folder, on a copy of your repository, and cannot reach outside it. Reading or writing outside, recursive deletes, secrets and risky shell commands ask first or are refused. You review the changes as a diff before anything lands in your repository.`,
      },
      {
        id: 'custom-css',
        title: 'Custom CSS and safe mode',
        summary: 'Restyle the app, and turn it off if it breaks.',
        keywords: 'custom css safe mode notifications accessibility restyle',
        related: ['settings'],
        body: `Settings → Look takes your own CSS, under Custom CSS. If it makes the app unusable, open the app with **?safe=1** (or choose **Start in safe mode** on an error screen). Custom CSS and plugins stay off until you reload normally.

**Notifications** and **Accessibility** have their own groups in Settings; **Settings** in this guide says what each holds.`,
      },
      ...CARD_AND_PANE_ARTICLES,
    ],
  },
  {
    id: 'trouble',
    title: 'When something goes wrong',
    articles: [
      {
        id: 'offline',
        title: 'Core is not answering',
        summary: 'What the banner means and what to do.',
        keywords: 'offline core down not answering connection banner',
        related: ['errors', 'health'],
        body: `NVX Ancile is two programs: the window you see, and **Core**, which keeps your data and talks to models. If Core stops answering, a banner says so and everything you had loaded stays on screen.

Core restarts on its own when it can. If the banner stays, restart NVX Ancile. Nothing you sent is lost: answers that were being written finish when Core is back.`,
      },
      {
        id: 'errors',
        title: 'Reading an error',
        summary: 'Every error says what happened and what to do.',
        keywords: 'error code trace debug copy',
        related: ['offline', 'logs'],
        body: `Errors in NVX Ancile always say what happened and what to do next. **Copy debug info** puts the error's code and trace id on the clipboard; the trace id finds every log line for that action in Settings → Health → Activity → Logs.

If a model fails, NVX Ancile has usually already tried the next one: the answer says which model wrote it.`,
      },
      {
        id: 'source-failed',
        title: 'A source could not be added',
        summary: 'Scanned PDFs, pages that will not load, and other cases.',
        keywords: 'source failed scanned pdf ocr fetch failed embedding',
        related: ['sources', 'search-by-meaning'],
        body: `A source that fails says why on its row, with **Retry**:

- **Looks scanned**: the PDF is images of pages with no text. Choose **Read with OCR** on its row, or turn on **Read scanned pages (OCR)** in Settings → Knowledge and memory → Sources to read every scan as you add it. OCR runs on this computer, needs RapidOCR or Tesseract installed, reads only the pages that have no text, and keeps citations on the right page. A long scan shows its progress page by page, and carries on from the last page read if NVX Ancile restarts. Handwriting is read poorly.
- **Could not be fetched**: the link did not load, or points somewhere NVX Ancile will not go (private addresses are refused on purpose). Check the link, or paste the text instead.
- **Indexing unavailable**: the embedding model is not answering. Text search still works, and the passages are filled in by themselves when it answers again.`,
      },
    ],
  },
  {
    id: 'flows',
    title: 'Flows: how answers are made',
    articles: [
      {
        id: 'flows',
        title: 'What a flow is',
        summary: 'A graph you draw that decides which models answer, in what order, and what each one sees.',
        keywords: 'routing router graph canvas pipeline team specialist jev openrouter runpod',
        tour: 'flows',
        related: [
          'flow-and-model',
          'flow-editor',
          'flow-context',
          'flow-debug',
          'spend-less-on-decisions',
          'routing',
        ],
        body: `A **flow** answers your messages with more than one model. You draw it: the message comes in on the left, the answer leaves on the right, and in between are the models and the decisions that pick between them.

### Where flows apply

Most specific first:
- a single message, with \`@flow\` in the composer
- a model picked for a single message (\`@model\`) answers alone, instead of any flow
- a thread's own flow, or flows turned off for the thread
- its notebook's flow (open the notebook and choose **Flow**)
- the workspace default (Flows in Keystone)

With no flow at all, answers come from the model you pick, as in a plain chat. See **Models and flows together** for what changing the model does while a flow answers.

### What you can draw

- **Model**: one call to any model you have: an API key, OpenRouter, Ollama, or a model on your GPU node.
- **Router**: a model reads the request and picks a route, with a reason and a confidence. Describe each route in plain words. Choose **Pick with** a decision model for a quick, cheap choice; if it is not confident, the router's own model decides.
- **Rules**: fixed conditions, no model call: the notebook, words in the message, its length, the time, the budget left, whether a GPU node is awake.
- **Manager**: plans, hands sub-tasks to the models below it, checks their work and writes the answer.
- **Fan out** and **Join**: ask several models at once, then keep all, the first, a vote, or a judge's pick.
- **Loop**: repeat steps until a check says done, with a hard cap.
- **Context**, **Search sources**, **Fact-check**, **Tool**, **Template**, **Ask me** and **Subflow**.
- **Notes** and **Groups** keep a big canvas readable.

### The record

Every answer records which flow and path made it. Open the **receipt** on the answer, then **Show the flow's steps**.`,
      },
      {
        id: 'flow-and-model',
        title: 'Models and flows together',
        summary: 'The Who answers chip, and the other cases where models and flows meet.',
        keywords:
          'change model switch flow paused override step regenerate which answers precedence who answers chip',
        related: ['flows', 'models', 'switching-models'],
        body: `The composer has one chip, **Who answers**. It shows a model, or the flow's name when a flow answers. Open it to see more. Where the choice comes from (this thread, this notebook, the workspace) is said inside the menu, not on the chip.

### What the chip does

- **Pick a flow**: open the model list (M) and choose **Answer with** a flow under **Flows**. Each flow says where it lives.
- **While a flow answers**: the menu lists the flow's model steps. Switch one for this thread only and the flow stays as it is. A step whose model cannot answer says what steps in.
- **Use one model instead**: choose a model and the flow is paused in this thread only. Choose the flow again to turn it back on.
- **One message only**: put an @model in the message.

### Other cases

- **Regenerate** goes through the flow that made the answer. **Regenerate with another model** answers alone, without the flow.
- **Moving a thread** to another notebook switches it to that notebook's flow; steps you changed for the thread stay with the old flow.
- **Deleting a notebook or thread** keeps its flows as switched-off drafts.
- If a thread's model loses its key, your default answers instead, and its receipt says so.

### The record

The **receipt** on any answer says what answered, who chose it, and any flow that was set aside.`,
      },
      {
        id: 'flow-editor',
        title: 'Drawing on the canvas',
        summary: 'Adding nodes, connecting them, and the keys that make it fast.',
        keywords: 'canvas shortcuts tab add node copy paste group subflow layout align',
        related: ['flows', 'flow-context'],
        body: `The canvas is where a flow is drawn. These are the moves that make it quick.

### The moves

- **Add a node**: press **Tab**, or double-click the canvas. Type what you want; typing a model's name drops a Model node already set to it.
- **Connect**: drag from a port on the right of a node to the left of another. Drop on empty canvas to add what comes next, already connected.
- **Select several**: drag across the canvas, or Shift-click. Align, space out, group, duplicate or bypass them from the bar that appears.
- **Collapse into a subflow** (Ctrl Alt G): a team of nodes becomes one node you can reuse. **Save as a team block** keeps it for any flow.
- **Tidy** (L) lays the flow out left to right. **Zoom to fit** is F.
- **Undo** and **Redo** step back through every edit. Copy and paste work between flows.
- **Bypass** (B) skips a node without deleting it. **Pin** (P) fixes a model's output so you can work on the rest without paying for it.

### Saving

Your changes autosave in this browser until you press **Save**, so closing the tab loses nothing.`,
      },
      {
        id: 'flow-context',
        title: 'What each model sees',
        summary:
          'Context on every connection: conversation, sources, memory and earlier work, with a token budget.',
        keywords: 'context window tokens budget payload lens edge memory sources plan',
        related: ['flows', 'flow-editor'],
        body: `Every connection decides what crosses it. Hover the dot on a connection to see it in words, with the tokens and cost; click it to set exactly what passes, or to read the literal payload.

- **Conversation**: none, the last few turns, this branch (compacted), this branch and what its siblings tried, or a summary of the whole tree.
- **Sources**: none, the passages found for this message, or named sources.
- **Memory**: none, this project's memory, or all of it.
- **Earlier work**: none, just the plan, the previous step, or everything so far.
- **Token budget**: a cap for the whole payload, trimmed in that order.

Giving a specialist only the plan keeps it fast, cheap, and focused. The checker warns when a payload will not fit the model's window.`,
      },
      {
        id: 'flow-debug',
        title: 'Trying, debugging and publishing',
        summary: 'Try a message, watch each step, run one node, compare versions, publish.',
        keywords: 'try run debug last run pin publish version diff restore yaml close calls lint try-out',
        tour: 'flow-lab',
        related: ['flows', 'flow-lab'],
        body: `- **Try** (Ctrl Enter) runs a message through the flow without writing to a thread. Each step lights up with its time and cost, and routers show what they chose and why. Turn on **Mock models** to check the wiring for free.
- Select a node to see its **last run**: exactly what it was given and what it said. **Run only this** or **Run to here** reuse the earlier steps' outputs.
- **What to fix** (I) lists problems as you draw: nodes nothing reaches, routes that go nowhere, models without a key, payloads too big for a window.
- **Versions** (V): every save is a version. **Publish** decides which one answers; later saves stay drafts. **Compare** shows what changed, on the canvas. **Restore** brings an old one back as a new version. Export and import flows as YAML.
- **Close calls**: messages where a router nearly chose differently. Say which route was right with one click.`,
      },
    ],
  },
];
