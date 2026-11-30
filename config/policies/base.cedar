// =============================================================================
//  Base policies, always loaded (DESIGN.md §5.3).
//
//  How Ancile reads these:
//  - `forbid` is a hard deny. The model is told why and no prompt is shown.
//  - A `permit` annotated @escalate("critical") does not allow anything by
//    itself. It raises the tier of matching requests, so they ask every time.
//  - Ordinary allow/ask decisions come from tool tiers plus remembered
//    grants, not from Cedar.
//
//  Entities:
//    principal  Ancile::User::"usr_…", Ancile::Agent::"<persona>", Ancile::External::"<client>"
//    action     Ancile::Action::"fs.write", "http.get", "shell.exec", "mcp.github.create_issue", …
//    resource   Ancile::Resource::"<normalised uri>" with attributes
//               { scheme: String, path: String, host: String, workspace: Bool,
//                 cmd: String (a shell command in lower case; "" for anything else) }
//    context    { thread: String, notebook: String, automation: Bool, tainted: Bool, args: String }
//               thread and notebook are the call's own ids, "" when it has none. args is the call's
//               arguments as canonical JSON text, cut at 20,000 characters (a policy on it can be
//               walked past by padding, so none ships; treat a long args as a match if you write one).
// =============================================================================

// Nothing may touch Ancile's own secrets, database files or memory internals
// through tools. Memory changes go through the memory API, which commits.
@id("base.protect-internals")
forbid (principal, action, resource)
when {
  resource.scheme == "fs" &&
  (resource.path like "*/.git/*" ||
   resource.path like "*/data/memory/*" ||
   resource.path like "*/data/notes/*" ||
   resource.path like "*/.env*" ||
   resource.path like "*.pem")
};

// Outside apps (MCP clients of Ancile's /mcp, `mcp:<id>`, and `external:`
// principals) only read, whatever they have been granted: a grant can narrow
// what they read, never let them write. So does any principal whose name
// Core does not recognise (not `user`, `person:`, `agent:`, `mcp:` or
// `external:`): Core presents it here as an outside app, never as a person.
// Keep in step with EXTERNAL_READ_ACTIONS and principalKind in
// services/core/src/permissions/cedar.ts.
@id("base.external-read-only")
forbid (principal is Ancile::External, action, resource)
unless {
  action in [Ancile::Action::"knowledge.search", Ancile::Action::"notebooks.read",
             Ancile::Action::"memory.read", Ancile::Action::"note.search",
             Ancile::Action::"note.read", Ancile::Action::"note.propose"]
};

// Writing anywhere outside the workspace root is always critical.
@id("base.escalate-outside-workspace")
@escalate("critical")
permit (principal, action in [Ancile::Action::"fs.write", Ancile::Action::"fs.delete"], resource)
when { resource.scheme == "fs" && !resource.workspace };

// Anything raised by an unattended automation that has side effects is critical:
// nobody is watching the screen, so it must wait for a deliberate yes.
@id("base.escalate-automations")
@escalate("critical")
permit (principal is Ancile::Agent, action, resource)
when { context.automation && action != Ancile::Action::"fs.read" && action != Ancile::Action::"fs.list" };

// SC3b: a run that has read outside content (a web page, search results, mail, an issue, a tool
// server's output) is tainted. After that, anything that can carry data out asks every time, even
// under a grant, and the answer is never remembered: it is the control that holds when the model has
// been fooled by what it read. Core sets context.tainted (permissions/taint.ts); a shell command that
// only reads (SC5's list) is not given it. Keep in step with outwardCapable in
// services/core/src/permissions/taint.ts, which also covers anything ending in .send and tool-server
// writes, which a policy cannot name by pattern.
@id("base.escalate-tainted-outward")
@escalate("critical")
permit (
  principal,
  action in [Ancile::Action::"http.post", Ancile::Action::"http.put", Ancile::Action::"http.patch",
             Ancile::Action::"http.delete", Ancile::Action::"shell.exec", Ancile::Action::"git.push",
             Ancile::Action::"git.push_force", Ancile::Action::"email.send", Ancile::Action::"slack.send",
             Ancile::Action::"chat.send", Ancile::Action::"sms.send", Ancile::Action::"github.pr_create",
             Ancile::Action::"github.pr_merge", Ancile::Action::"github.workflow_dispatch"],
  resource
)
when { context.tainted };

// Terminating a compute node destroys its container disk. Always critical.
@id("base.escalate-terminate")
@escalate("critical")
permit (principal, action == Ancile::Action::"compute.terminate", resource);

// The same for the agent tool compute_node_action: its resource ends in the verb
// (compute:node/<id>/terminate), taken from the real arguments.
@id("base.escalate-terminate-tool")
@escalate("critical")
permit (principal, action == Ancile::Action::"compute.node_action", resource)
when { resource.scheme == "compute" && resource.path like "*/terminate" };
