# Flows

A flow decides how a message is answered: which models take part, what each one is given, and how their work becomes one answer. You draw it as a graph. With no flow, the default model answers on its own, which is fine for most chats. Add a flow when you want different models for different kinds of work.

## A first flow in five minutes

1. Open a notebook and choose the **Flow** tab.
2. Press **New flow** and pick **Router to specialists**. You get: your message → a Router → a coder, a maths model and a generalist → the answer.
3. Click the Router. In the side panel, change its model and rewrite its routes in plain language. Each route is an edge label plus a sentence saying when to take it.
4. Click each specialist and choose its model: an API model, an OpenRouter model, or `node/<model>` on a GPU node. [Models](models.md) explains how to add them.
5. Press **Try a message** (`Ctrl Enter`), type something like "fix this regex", and watch the route light up. Turn on **Mock models** to run it with stand-in answers, which costs nothing.
6. Press **Versions** (`v`) and publish. Then, in the notebook's list of flows, choose **Use this flow**. Every new message in the notebook now goes through it.

Under each answer, the **Teamwork** fold shows the flow working live: each node as it runs, the Router's choice and its reason, and the hand-offs. The Why panel (`w`) names the path afterwards.

## The nodes

| Node | What it does |
|---|---|
| Input | Your message entering the flow |
| Model | One call to one model, with a role, tools (still asked about under your permissions) and fallbacks |
| Router | A model that reads the request and picks a route by its labels; below its confidence threshold it takes the default route |
| Rule | A condition with no model call: keywords, attachments, length, time, budget left, whether a GPU node is awake |
| Manager | Plans, hands parts to workers along its edges, reads what they return, and writes the answer; it may ask again, up to its round limit |
| Parallel and Join | Run several branches at once, then keep all, the first, a vote, or the one a judge picks |
| Context | Changes what the next node sees (see below) |
| Retrieve | Searches the notebook's sources |
| Fact-check | Checks a draft claim by claim before it is shown |
| Tool | Calls a tool or an MCP server as a step |
| Template | Builds text from earlier outputs |
| Human | Stops and asks you, then carries on |
| Loop | Repeats a part until a condition holds, with a limit |
| Subflow | Another flow used as one node |
| Output | What you see as the answer |
| Note and Group | Labels for you; they do nothing when the flow runs |

## What each node sees

Every edge says what crosses it, so a small model on a cheap GPU gets only what it needs. Click an edge to set:

- **Conversation:** none, the last few turns, the whole branch, a short summary, the other versions of this answer, or a summary of the whole tree.
- **Sources:** none, the passages retrieved for this message, or sources you name.
- **Memory:** none, the memory pack, or only this notebook's memory file.
- **Upstream:** only the plan, the previous node's output, or everything so far.
- **Budget:** a token limit for all of it, trimmed in that order.

The context lens on the canvas shows what a node will receive before you run it.

## Which flow answers

The most specific choice wins:

1. `@flow` on the message.
2. A model picked for the message (`@model`, or **Just the next message**): it answers on its own, instead of any flow, for that one message.
3. The thread's own flow, or flows turned off for the thread.
4. The notebook's flow.
5. The workspace's flow.

With no flow, the thread's model answers, or your default.

### Who answers

The composer has one chip, **Who answers**. It shows one name: a model, or the flow when one answers. Where the choice comes from (this thread, this notebook, the workspace) is said inside its menu, not on the chip.

- **No flow answering.** The chip opens the model list (`m`, or Ctrl+K then `@`). Under **Flows** it also lists the flows you can pick, each with where it lives. Choose **Answer with Flow 1** and the chip shows the flow's name. Choose a model and it shows the model.
- **A flow answering.** The chip opens a menu. Each model step of the flow is listed and can be switched **for this thread only**; the flow itself is untouched, and **Use the flow's choice** puts a step back. A step whose model cannot answer (key missing, switched off, not downloaded) says so and names the fallback that steps in. **Use one model instead** opens the model list; choosing a model pauses the flow in this thread only, and other threads in the notebook keep it. **Use another flow**, **Open the flow editor**, **Turn the flow off in this thread** and **Wake it now** (for a sleeping GPU node) are in the same menu. To turn a paused flow back on, choose it again under **Flows**.

There is no "this message, this thread or the flow" question. For one message only, put an `@model` in the message.

### Edge cases

- **Regenerate** a flow's answer and it goes through that flow again (**Same route** repeats its decisions). **Regenerate with another model** answers alone, without the flow. If the flow was deleted, regenerate answers the way the thread answers now.
- **Moving a thread** to another notebook switches it to that notebook's flow. Steps you changed for that thread stay with the old flow.
- **Deleting a notebook or thread** keeps its flows as switched-off workspace drafts.
- **@-mentioned sources** hold inside a flow: a Retrieve step with no sources of its own searches only those.
- A step whose models all run on **GPU nodes** cannot offer "Use a cloud model instead" while its node wakes. Give it a cloud fallback.
- A flow whose models have **no keys** cannot be turned on.
- A message in progress keeps the version of the flow it started with, even if you publish a new one meanwhile.

### More nodes (FW3)

| Node | What it does | Asks first? |
|---|---|---|
| HTTP request | Calls a public web address (GET, POST, PUT, PATCH, DELETE, HEAD) and passes the reply on | Yes, and never in a private notebook |
| Webhook in | Marks where a message sent to the flow's webhook address enters | No |
| Code | Runs a few lines of Python in the sandbox; the text arriving is the string `INPUT`, `print()` what goes on | As the code tool does |
| Extract | Fills the fields you list from the text and returns JSON; one cheap retry if it does not fit | No (a model call) |
| Classifier | Puts the text in one of your classes and takes that route | No (a model call) |
| For-each | Runs the step on its `body` route once for each item (lines, paragraphs or a JSON list), at most the cap you set | No |
| Memory write | Suggests something for Memory. It is only ever a proposal you approve | Yes |
| Image | Makes an image with your image provider | Yes |
| Claude Code task | Hands a task to a Claude Code model, covered by your plan | No (Claude Code asks for what it does) |
| Wait | Pauses up to five minutes | No |
| Variables | Sets names that later `{{name}}` placeholders read | No |
| Translate | Translates the text, keeping its formatting | No (a model call) |
| Redact | Hides emails, phone numbers, card and bank numbers and ID numbers on this computer before anything reads them | No |
| Cost guard | Stops the run, or takes its `over` route, before the next steps would pass a limit | No |
| Notify | Shows a notification | Yes, and never in a private notebook |

Every node has a time limit (its kind's default, which you can change up to the kind's cap). A step that fails says which step it was and what to do. A flow in a private notebook, or one that keeps its data on this computer, refuses every step that sends anything out. Before a run, the editor shows what each step is expected to cost.

### The template gallery (FW4)

About thirty starting points sorted by use: research, writing, code, data, support, quality, models and automation. Each says what it needs and has a sample message; "Try the sample" runs it on the offline test model, free, so you see its shape work before you spend anything. A template that names a model you do not have uses your nearest one and says so.

## Guards

Each flow has a step limit, a cost cap per answer, and a time limit (the flow's settings). A Manager stops after its round limit. Saving a flow that loops forever is refused; use a Loop node with a limit instead. If a guard stops a flow, the answer says which one and what to change.

## Branching and regenerating

Each answer records the flow, its version and the route taken. Regenerate offers **Same route** or **Route again**, so siblings in the branch tree can come from different routes or different flows, and the tree marks them. Compare shows the route beside each version.

## Example: Jev and the specialists

The workspace has an example draft, **Jev: specialists (example)**: a Router called Jev sends writing to Opus, code to a lead engineer (a Manager) who hands a plan to a coder on a GPU node and the result to a reviewer, maths to a model on another GPU node, and everything else to a generalist. The coder's edge passes **only the plan**, no conversation. GPU models wait up to two minutes for their node to wake, then fall back to a cloud model. Open it from the Flow tab, swap in your own models, and try it.

## Sharing

A flow can be exported and imported as YAML from the Versions panel (**Export YAML**), and shared flows live in `config/flows/`.
