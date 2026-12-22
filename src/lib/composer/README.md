# Composer

Cmd+K (Ctrl+K on Windows and Linux) opens the global command palette, even when a Composer is visible in the layout. Welcome, the Composer Area and conversations mount the same input. Each mount owns its CodeMirror document, selection, history and microphone session.

## Adding a command

Register a command in its usual package. The Composer uses the command palette's scope rules, fuzzy matching and usage history. Selecting a command with ordinary inputs opens a form in the current Composer. The form resolves defaults, options and visibility in declaration order, so declare controlling fields before dependent fields. Composer checks the whole draft on submission and keeps field values when validation fails. Editing a reviewed field invalidates confirmation. The project extension contributes the file, folder and ZIP pickers. Commands that need scene selection, KCL expressions, vectors or camera input keep the specialized dialog or step controls. In Home and Zookeeper chats, type `/` to browse commands or `/create project` to filter them. The global palette and standalone Composer search commands directly.

### Sharing a command across surfaces

Use `defineOperation(schema, execute)` to describe the input and return an Effect that finishes when the work finishes. `operation.invoke(input)` composes with other Effects in a test or a macro. Composer calls `prepare` to decode a draft and holds the resulting Effect until confirmation. Changing a field discards that pending Effect. Cancellation interrupts the fiber. A write already accepted by storage can still finish.

Register `operationCommand(metadata, operation)` through the ordinary command facet. The adapter also serves callers that still expect `onSubmit`. See the Tab commands in `src/lib/workspaces/registry/index.ts`. To put the same command in the desktop File menu, add this item beside its keybinding in the owning extension.

```ts
provideNativeMenuItem({ menu: 'File', command: 'workspaces.newTab' })
```

The desktop bridge publishes labels and availability for each window and resolves the command again on click. Use `order` to sort contributed items and `label` to override the command title. Keep accelerators in the keymap so one keystroke has one handler.

For a custom control, contribute `{ id, Component }` to `composerInputsFacet` and set the argument’s `renderer` to that ID. Spread `props` onto the control for accessible labeling, read `field.value` and call `update` with each edit. The command owns validation. The control only edits the draft.

## Adding a behavior

Contribute to `composerBehaviorsFacet` from the owning extension. A behavior can add CodeMirror extensions, offer completions from the current draft, prepare message text or supply fallback destinations. A completion can call `insert` and return false to leave the editor open. Keep effects out of suggestion generation. A user can type, dictate and undo without sending a request.

Matching commands appear first. When the host already knows its destination, it supplies `onSubmit` and replaces the global fallback. This keeps a reply in the conversation it belongs to. A command bypasses message preparation. Only message actions expand skill references.

Zookeeper contributes project destinations. In an open project, it uses that project's connection. On Home, it offers to create a project in the displayed library, then lists existing writable projects. An existing project always needs an explicit selection. Project creation runs only after submission, uses the ordinary initial KCL document and hands the resolved address and path to the existing quick prompt service. A prompt is never a project name or URL parameter.

## Adding a control

Contribute `{ id, Component }` to `composerControlsFacet`. The component receives the Composer surface and disabled state. Return `null` where the control has no target. Keep the selection and its effect on submission in the owning extension.

Zookeeper contributes its reasoning mode picker. A conversation supplies its own mode context. In an open project the palette and standalone Composer use the connected project's available modes and settings. Home has no connected project, so it omits the picker.

## Adding attachments

Contribute a source with a stable ID to `composerAttachmentsFacet`. A source can offer any combination of these hooks.

- `menu.run` can open the picker with `pick('image/*')` or add generated files with `attach(files)`.
- `drop.accepts` checks transfer types. The first matching source owns the drop. Read the transfer synchronously in `drop.read` before awaiting any processing.
- `automatic(group, surface)` reads the active mode’s signals and returns a labeled pin or `undefined`. Give each selection a stable revision so dismissal lasts until the selection changes or the draft is sent. Supply `text` to append context to the message, `file` for a generated attachment, or `reference` for structured data understood by the destination. KCL uses a structured reference to preserve geometry selections.

Only message actions receive attachments. Staging a file limits suggestions to message destinations. A failed send leaves the draft intact.

### Message destination

The host supplies a `ComposerDestination` when a message belongs to a particular resource. A project chat gets its fixed destination from the same project opening as its controller. Home supplies a selectable destination and owns the picker in the + menu. Choosing another project opens a separate chat. Only an unsent first draft can move with that choice.

Composer displays the destination alongside attachments. The chip has no remove action, adds nothing to the outgoing message, and survives sending. A host that accepts a message must still check its own binding. The chip only describes it.

## Personal resources

A collection has a stable namespace, a label and a directory capability. `personalDirectory` resolves paths relative to the application settings directory. Each extension chooses the scope and encoding of its documents. The shared `personalStorage` factory scopes macros, conversations and skills to the current environment and account.

- `resources/zookeeper.conversations/<environment>/<account>/<project-id>.json` holds conversation IDs and completed text exchanges. Older project links are still read. The server remains authoritative for replay, attachments and tool activity. This is local plaintext, so treat it as sensitive.
- `resources/zookeeper.skills/<environment>/<account>/metric.md` can contain instructions such as “Use millimeters and show the dimensions.” Refocus the window to refresh the list. Type `$metric` in a message. The editor decorates the reference and reads the Markdown on submission. The instructions become part of the prompt sent to Zookeeper.
- `.zoo/zookeeper.skills/metric.md` belongs to the open project. Use `$project:metric` to include it. This explicit prefix prevents a project from replacing personal instructions of the same name.

Ask Zookeeper to create a skill in a project conversation. The `skills.create` client command requires `scope` (user or project), `name` (up to 64 letters, digits, hyphens or underscores, starting with a letter or digit) and `instructions` (up to 4,000 characters). Zookeeper proposes a scope from the request. The client shows the destination and text before creating a Markdown file. Existing files are never replaced. Saving refreshes the Composer automatically.

After a short pause, Composer uses the local search worker to suggest at most one skill by name. Give skills descriptive names like `manufacturing-review`. Click the suggestion or select it with the arrow keys and Enter to insert a reference. Enter alone still sends your message. Type `$` to browse all skills, including ambiguous matches. The worker only sees skill names and the query. Skill files stay unread until submission.

Skills are instructions. They do not grant tools, execute scripts or change project permissions.

## Local command suggestions

Fuse still searches command names and descriptions immediately, including prior usage. After a 90 ms pause, Composer asks the optional Plankton semantic search service to score the current command list. Each command can supply short examples in the user's vocabulary. For Fillet, “Round the sharp edges” gives the model a phrase to compare against even when the user never types “fillet”.

The service owns one lazy worker per application. It knows only text and scores. The Composer owns the current draft, available commands and selection. A reply is useful only for the same draft, service and catalog. Up to three additional enabled matches scoring at least 0.55 appear after fuzzy results. These suggestions require explicit selection. A worker failure leaves ordinary command search and chat available.

### Previewing a sequence

Try `Extrude 5 mm then Fillet 2 mm`. Composer separates two to five steps on “then” or “→”. Each step can match an exact command name or a semantic result scoring at least 0.60 with a lead of 0.06. Ambiguous or unavailable steps stay unresolved. Commands can declare a preview argument for one length or angle. Composer shows a literal only if that argument exists and its units match.

The preview never runs a command. It uses the current selection for availability, so a later step that depends on an earlier result can appear unresolved. When every step resolves, the macros extension contributes **Save as macro**. This opens the ordinary command form with the sequence summary and a name field.

### Personal macros

Each file under `resources/commands.macros/<environment>/<account>/` stores a version, a name and ordered command keys with optional dimension hints. No prompt, attachments, actors or geometry selections are persisted. Exclusive creation protects existing files. The Effect loader reads up to four files concurrently, skips invalid and unknown versions and interrupts stale refreshes when the account changes.

Type `/macro` to browse. Choosing a name shows the steps. Composer resolves each key against the current command catalog and checks the hint against the command's current argument declaration. You can select one step at a time. The menu suppresses the ordinary chat fallback.

For a sequence you can run together, focus a Modeling view and try `Top view then Zoom to fit`. Choose **Run all steps…**, check the order, then choose **Run 2 steps**. The same option appears for saved macros. Cancel stops subsequent steps. Completed steps remain in effect.

A command opts into sequencing by exposing `operation.sequenceTarget()`. Return the identity of the resource that would receive the action, or `undefined` when unavailable. Only opt in if the schema covers all required input and the Effect waits for completion. Composer checks the whole sequence before starting and rechecks each target before execution. A replacement scene, withdrawn command or failed step stops the sequence. Commands that require interactive selection or review stay individually accessible. A modeling actor accepting an event cannot tell the runner when the code or scene update finishes.

### Repeating the comparison

Run `POTION_BENCH=1 npm run test:integration -- src/lib/composer/searchBenchmark.spec.ts`. Set `POTION_FP32` to the original model.safetensors path to include the full precision baseline.

These are hits at rank one / within the first three results. The last column counts chat prompts with at least one command result. The two unfiltered model baselines always return a ranking.

| Search | Exact (20) | Short or typo (20) | Paraphrase (60) | Chat (20) |
| --- | --- | --- | --- | --- |
| Fuse | 20/20 | 18/19 | 1/1 | 0 |
| Potion without examples | 20/20 | 9/11 | 19/32 | 20 |
| Potion with examples | 20/20 | 9/11 | 32/43 | 20 |
| Composer with both | 20/20 | 19/20 | 21/28 | 1 |

This is a tuning set of 120 hand-written English prompts against 51 modeling commands. It excludes live actor constraints and project-specific extensions. The timings measure warm in-process ranking, excluding debounce, worker startup, messaging and UI rendering. Use fresh prompts from real sessions to assess how well these thresholds generalize.
