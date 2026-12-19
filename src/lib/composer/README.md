# Composer

Command-K opens a Composer. Welcome, the Composer Area, project prompts and conversations mount the same input. Each mount owns its CodeMirror document, selection, history and microphone session.

## Adding a command

Register a command in its usual package. The Composer uses the command palette's scope rules, fuzzy matching and usage history. Selecting a command delegates argument entry and review to the existing command bar. The leading slash filters for commands.

## Adding a behavior

Contribute to `composerBehaviorsFacet` from the owning extension. A behavior can add CodeMirror extensions, offer completions from the current draft, prepare message text or supply fallback destinations. A completion can call `insert` and return false to leave the editor open. Keep effects out of suggestion generation. A user can type, dictate and undo without sending a request.

Matching commands appear first. When the host already knows its destination, it supplies `onSubmit` and replaces the global fallback. This keeps a reply in the conversation it belongs to. A command bypasses message preparation. Only message actions expand skill references.

Zookeeper contributes project destinations. In an open project, it uses that project's connection. On Home, it offers to create a project in the displayed library, then lists existing writable projects. An existing project always needs an explicit selection. Project creation runs only after submission, uses the ordinary initial KCL document and hands the resolved address and path to the existing quick prompt service. A prompt is never a project name or URL parameter.

## Personal resources

A collection has a stable namespace, a label and a directory capability. `personalDirectory` resolves paths relative to the application settings directory. Each extension chooses the scope and encoding of its documents. The two Zookeeper collections use the environment and signed-in account as path components.

- `resources/zookeeper.conversations/<environment>/<account>/<project-id>.json` holds conversation IDs and completed text exchanges. Older project links are still read. The server remains authoritative for replay, attachments and tool activity. This is local plaintext, so treat it as sensitive.
- `resources/zookeeper.skills/<environment>/<account>/metric.md` can contain instructions such as “Use millimeters and show the dimensions.” Refocus the window to refresh the list. Type `$metric` in a message. The editor decorates the reference and reads the Markdown on submission. The instructions become part of the prompt sent to Zookeeper.
- `.zoo/zookeeper.skills/metric.md` belongs to the open project. Use `$project:metric` to include it. This explicit prefix prevents a project from replacing personal instructions of the same name.

Ask Zookeeper to create a skill in a project conversation. The `skills.create` client command requires `scope` (user or project), `name` (up to 64 letters, digits, hyphens or underscores, starting with a letter or digit) and `instructions` (up to 4,000 characters). Zookeeper proposes a scope from the request. The client shows the destination and text before creating a Markdown file. Existing files are never replaced. Saving refreshes the Composer automatically.

Skills are instructions. They do not grant tools, execute scripts or change project permissions.
