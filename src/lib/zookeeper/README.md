# Zookeeper

A conversation belongs to an open project. Home can create that project, Recent
Chats can reopen it, and a project Area can display it. Closing an Area should
release its UI resources, such as a microphone. The project opening owns the
conversation and releases its socket when the opening ends.

## Follow a prompt

1. Home uses the project chosen in the + menu or creates one with units inferred from the prompt. Only the first reply can replace a new project’s temporary title. Navigation commits the destination before
   [the chat directory](chats.ts) hands the prompt to the matching opening.
   Delivery works even when the Area has yet to mount. A shortcut cannot take
   over an unsent draft or send the files attached to it.
2. [Project bindings](registry/projects.ts) supply the capabilities for that
   opening. [The project adapter](project.ts) records the conversation ID and
   asks Project Sources for the current files. A saved cloud revision can stand
   in for those bytes only when the server supports it and the revision still
   matches. The opening stays alive until the last queued reply finishes
   writing, even after its last Tab closes.
3. [The conversation](conversation.ts) owns the socket and orders follow-ups.
   [History](transcript.ts) turns replayed messages into display text. Only a
   live reply can [submit edits](turnEdits.ts). Project Session applies the
   edits and groups them for undo. Steer sends one interrupt and moves the
   chosen follow-up to the front. Even then, the next turn waits for the
   current reply to end and its edit group to finish.
4. On disconnect, queued text returns to the draft. Reconnecting reads history.
   When the latest replay contains an unfinished prompt with a project ID,
   Resume checks that ID against a fresh project snapshot before sending
   the continue request. A reconnect alone never resubmits a prompt.
   After credentials rotate, the next send opens a fresh socket.

## Where to add behavior

- Put a new client operation with the feature that performs it. Docs supplies
  search and Workspaces supplies layout operations. [The catalog](../clientCommands/catalog.ts)
  checks the active context and asks permission for Workspace changes.
  [The connection binding](registry/tools.ts) limits access to the live turn.
- Expose facts for other features to observe. Billing decides when to refresh
  the balance based on overlapping usage. A transcript component should never
  have to refresh a balance.
- Keep private draft text and recent entries in Personal Resources. Project
  metadata holds conversation references. [Picked files](attachments.ts) stay
  in memory with their draft and are cleared after the socket accepts the send.
  Follow-ups can carry source references. Picked files require an idle chat.
- [Composer attachment sources](../composer/registry/contract.ts) supply
  [capture actions](../capture/registry/index.ts) and [KCL selections](../kcl/registry/promptSelection.ts).
  KCL translates the selection into source ranges when preparing the request.
  The project comes from the opening and stays fixed for the conversation.
- [Project behaviors](registry/contract.ts) offer shortcuts in an empty chat.
  [KCL migration](../kclMigration/registry/index.ts) also offers recovery
  after a reply. It records an identifier in Personal Resources when a
  migration request leaves the socket. A later prompt for the project
  retires that identifier. Replay alone can never start a migration or
  write files. Restore requires confirmation and one Project Edits group.
  Manufacturing supplies a plan. [STEP conversion](../stepConversion/registry/contributions.tsx)
  shares one action across chat, Commands, the project menu and the file tree.
  It checks the plan, asks before uploading, then checks the original account
  and opening again. A skill supplies instructions and any chosen files.
- To explain a protocol message, contribute a pure function to
  [replyInterpretersFacet](registry/contract.ts). It runs for live replies and
  again when someone opens a saved conversation. Return only what the reader
  needs. For example, [KCL](../kcl/reply.ts) lists the files in the edit patch.
  A tool output may contain every project file, including unchanged files.
  Keeping those outputs would pin a copy of the project for each edit.
- To present retained results, contribute to [replyActivitiesFacet](registry/contract.ts).
  The visible rows in each Area use that Area's opening and downloads.
  A viewer can claim files that it lets people download. Without that viewer,
  [ordinary downloads](registry/replies.tsx) handle the same files.
- [Prompt activity](promptActivity.ts) stores labels for the last 200 requests
  in the account's `zookeeper.conversations/activity.json` resource. The
  conversation and request IDs identify the prompt even when a Workspace
  command finishes after the user switches tabs. Undo callbacks only apply
  while the originating Workspace can still undo the action.
- [Simulation](../simulation/registry/index.ts) recognizes runs and contributes
  plots, 3D inspection and run history. Only a live turn can request consent
  or write verified results to an editable local project. The Activity Area
  and project chat share one pending decision. Closing either view leaves the
  request available in the other. Ending the turn revokes both controls.
  Settings and chat use the same versioned account preference. A notification
  records the decision without retaining an approval callback.
- [Notifications](../notifications/registry/contract.ts) handles desktop delivery.
  A completed reply can report success, a question or a failure. Replaying
  history and interrupting a reply to steer it should be quiet.

## Before replacing the previous client

Exercise a real local and cloud project with multiple edits, undo, a connection
loss during generation and a project switch. Check the resulting project files
and server history as well as the displayed reply. The mocked socket tests
cover ordering and failure handling but cannot establish server compatibility.

Recent Chats can load server summaries for known project references. A
server-only chat without a project binding has no safe destination yet.
Verify simulation consent and
result delivery against a real server before enabling this client for users.

## Recovering a connection

After an unexpected disconnect, the conversation waits for pending writes
and reconnects to read history. It retries after 2, 5 and 15 seconds, waits
while offline and resets the retry budget after 30 seconds of stable service.
Selecting another conversation or releasing the opening cancels the wait.
Access denials require user action. Only the user can resume an interrupted
exchange. A progress notice alone leaves that choice available.

A second client can supply a prompt and stream a reply for display. If two
clients start work at once, tool outputs lack a reliable sender. Close the
connection and check history before accepting more edits.

## Keeping a prompt consistent

Project Sources identifies the files a selection refers to. If typing changes
those files during capture, collect the files and resolve the selection again.
After three attempts the draft stays available for the user to send later.
The conversation association and attachment encoding happen once per send.

A saved cloud revision can represent this snapshot only while the opening's
text editors are clean and the storage provider still reports that revision.
Background replies keep their original opening. If the socket drops, finish
accepted patches in order before releasing the opening or reading history.
A failed patch stops subsequent patches in that group. Cancelling or signing
out prevents remaining writes from starting.

## Zookeeper skills

[Composer](../composer/README.md) hosts the editor. Zookeeper contributes references for conversation inputs. Typing a prompt leaves command search quiet until you type `/`. The global command palette has no skill menu.

- `resources/zookeeper.skills/<environment>/<account>/metric.md` can contain instructions such as “Use millimeters and show the dimensions.” Refocus the window to refresh the list. Type `$metric` in a message. The editor decorates the reference and reads the Markdown on submission. The instructions become part of the prompt sent to Zookeeper.
- `.zoo/zookeeper.skills/metric.md` belongs to the open project. Use `$project:metric` to include it. This explicit prefix prevents a project from replacing personal instructions of the same name.

Ask Zookeeper to create a skill in a project conversation. The `skills.create` client command requires `scope` (user or project), `name` (up to 64 letters, digits, hyphens or underscores, starting with a letter or digit) and `instructions` (up to 4,000 characters). Zookeeper proposes a scope from the request. The client shows the destination and text before creating a Markdown file. Existing files are never replaced. Saving refreshes the Composer automatically.

After a short pause, Composer uses the local search worker to suggest at most one skill by name. Give skills descriptive names like `manufacturing-review`. Click the suggestion or select it with the arrow keys and Enter to insert a reference. Enter alone still sends your message. Type `$` to browse all skills, including ambiguous matches. The worker only sees skill names and the query. Skill files stay unread until submission.

Skills are instructions. They do not grant tools, execute scripts or change project permissions.
