# Run local Mini requests through modeling operations

The Mini model interprets a short modeling request on the user's device and
proposes one typed command. Studio validates the proposal and arguments before
the native modeling operation executes, updates KCL, and records undo. The
model never writes KCL or invokes the command bar's
dialog state machine. Zookeeper remains a separate, explicitly chosen cloud
assistant; an unsupported or unavailable Mini request does not silently become
a Zookeeper request.

## Ownership

- `localModeling` owns the model runtime, readiness, proposal schema, request
  orchestration, and local result. It receives a read-only snapshot of the
  active document, selection, and available numeric parameters. It does not
  own modeling selections or KCL writes. The composer owns the active request's
  cancel control and busy state.
- Modeling commands expose a direct operation that runs the existing command
  behavior and resolves only when the edit is committed or fails. The palette
  and Mini use the same field and review validation helper. The Modeling
  operation checks fields for direct callers; its Geometry Tool checks the
  proposed edit before committing it. The palette's review validation previews
  that edit in the dialog.
- The KCL document owns named parameter edits. Mini may propose the parameter
  name and value from the document's available numeric parameters; the document
  checks the binding and applies the edit against the captured document version.
  In Design Workspace, the document waits for its captured source to execute in
  the native scene before returning a success receipt. The legacy editor path
  still uses its KCL manager's successful code as the execution signal.
- The composer displays which assistant will receive a request. Switching to
  Zookeeper is an explicit user action. Selection, file, or code changes during
  inference invalidate the proposal before it can be applied.

The request path is:

```text
user request + bounded document context
    -> local Qwen inference
    -> typed command proposal
    -> schema and source-value validation
    -> modeling/KCL operation preparation
    -> native Geometry Tool, KCL commit, scene execution outcome
```

The local request operation captures the file, code, selection, and available
numeric parameter names synchronously when the user submits. It checks the
captured context again before applying the proposal. The Modeling document
supplies commands from its own owner; a replacement document with the same
file name and code still invalidates the request. Its result is a typed
`applied`, `needs-selection`, `unsupported`, or `unavailable` outcome. The
composer renders that result and never decides how to route or execute a Mini
proposal.

The production boundary should be a prepared operation owned by Modeling, with
the active document identity, code version, resolved selection, and validated
arguments captured before confirmation. The palette and Mini currently call
the same Geometry Tool operation after shared argument checks. It plans the
codemod against the captured model,
checks the proposed KCL, commits through the editor's undo history, and awaits
the subsequent render. Mini does not observe machine state to infer success.
The KCL document provides a separate operation for a named parameter edit.

Modeling commands now wait for the KCL scene to execute the exact captured
source and return native execution failures. The Geometry Tool returns a typed
receipt for the committed code and scene result; Mini accepts a successful
receipt only for its proposed command. CodeMirror isolates the edit in undo
history; the receipt does not name a history entry. Mini displays each outcome
in its own conversation view and saves
the last 50 turns per project in per-user device storage. The legacy
`updateModelingState` path can still write KCL while
catching execution errors for other commands. Production results need to
distinguish code commit, engine execution, and undo as separate facts, while
preserving the palette's recovery behavior.

The local-model runtime is preloaded and disposed by an application owner in
`localModeling/registry/`. Its runtime method serializes inference across panes
and waits for active inference before releasing Wllama on sign-out or application
disposal; cached browser weights survive. The owner provides readiness and
inference through one registry service, so each request uses the same model
instance that was preloaded. An
inference request captures a document and selection snapshot and carries
cancellation through proposal, validation, and commit. A late result cannot
edit a switched or closed file.

The command catalog describes command names, argument types, target kinds, and
availability. It supplies Qwen's schema and the UI's supported-command list.
The automatic path also requires one explicit edit action and an unambiguous
source value. A December production-trace audit found Qwen proposals that
borrowed values from unrelated requests, so model output alone is not an
authorization to edit.
Command-specific target handling stays with the owning operation. Parsing rules
should only enforce facts the model cannot be trusted to decide, such as value
units, numeric bounds, and whether a selected artifact is a valid target. A new
command should require a catalog entry and, only when its native behavior is
unique, a small operation adapter.

## Model delivery and lifetime

Desktop packages the pinned model, license, and notice in app resources. The
packaged files are checked against the pinned digest during the build. On app
startup, a shared Mini runtime loads the bundled weights and warms the command
classifier before publishing `ready`. A cold classifier request took about
15 seconds in the local browser probe; the warmup took about 11 seconds and
left the next request at about 4.6 seconds. The runtime publishes `loading`
or `error` until it can accept a warmed request. Closing it releases Wllama
and its memory.

Web has a same-origin Vercel route for the pinned digest that proxies Zoo's
download host and caches the weights under a digest-versioned URL in the
browser. Wllama's matching compatibility WASM is bundled for browsers that need
it; the runtime does not fetch that code from a third-party CDN. The public
`dl.zoo.dev/mini-models/` URL maps to the `gs://dl.kittycad.io/mini-models/`
bucket used by the release workflows. Upload the verified bytes to that bucket
under the pinned digest, then test the public URL and the Vercel route with a
full transfer and checksum,
including a run on a slow connection against Vercel's
[120-second external-proxy timeout](https://vercel.com/docs/limits#proxied-request-timeout).
Set both `VITE_LOCAL_MODEL_ASSET_PATH=/mini-models` and
`VITE_LOCAL_MINI_ENABLED=true` in the production Vercel environment before
enabling Mini there. Installed production Desktop builds also require
`VITE_LOCAL_MINI_ENABLED=true`; development builds and Vercel previews remain
available for testing. Setting the flag to `false` disables Mini in previews.
The model starts fetching when the application
opens and only labels Mini ready after Wllama has loaded the model. A fresh
browser must still transfer the weights once; a ready Vercel deployment cannot
preload every user's browser. A failed download stays a visible Mini error and
does not send the request to a server.

## Release gates

Modeling commands now invoke the shared Geometry Tool, which captures the
source and target, checks the proposed edit, commits through editor history,
and waits for the native scene result. A named parameter edit awaits its
native KCL result. The Geometry Tool returns a typed commit and scene receipt,
and the operation checks fields for direct callers. The release
work is split by owner:

| Owner | Current implementation | Required release state |
| --- | --- | --- |
| Model delivery | Pinned desktop resource; registry-owned startup and cleanup; serialized inference and readiness service; unsigned macOS, Windows, and Linux packages built with unpacked resources checked; an ad hoc signed macOS arm64 app launched and served the complete GGUF through the bundled protocol; same-origin browser route configured but asset not yet uploaded | Check signed release packages and installed Mini startup on each platform; test the uploaded web asset, cache, and CSP |
| Modeling commands | Palette and Mini share field and review validation; direct operations check fields and the Geometry Tool checks the proposed edit; the receipt reports commit and scene outcome | Verify undo/redo and equivalent results for every enabled command through both callers |
| Local Mini | Qwen proposes a command and values; Studio checks the proposal | Evaluate the pinned GGUF in Wllama on held-out real requests and geometry contexts; keep only commands that meet the release thresholds |
| Composer | Explicit Mini or Zookeeper choice; Mini turns are saved locally and shown separately from cloud chat | Verify cancellation and storage failure behavior across account changes, and keep local requests out of cloud chat |

The operation's prepared action must capture the document and target identity,
recheck their version before writing, and return a success or failure only after
the native modeling edit finishes. A palette submission and a Mini proposal
must use this same path. A command is available to Mini only when its native
operation can meet this contract; the catalog must not promise a command based
solely on a dialog definition.

1. Palette and Mini now await the same Geometry Tool. Direct Modeling
   operations check fields, and the Geometry Tool runs the native edit check.
   Verify equivalent behavior and undo/redo for every enabled command.
2. Keep the composer’s explicit local/cloud choice and verify that attachments,
   unsupported requests, loading, and cancellation never trigger a hidden cloud
   handoff.
3. Verify the real pinned weights against an offline evaluation set drawn from
   production request categories and deliberate ambiguity cases. Include
   misspelled parameter names, missing selections, stale documents, repeated
   material edits, cancellation, and unsupported requests. Record intent,
   argument, target, execution, latency, and memory results separately. A
   unfiltered exploratory sample found proposals that dropped requested
   targets or conditions. Keep automatic execution behind the rollout flag
   until a held-out evaluation demonstrates an acceptable false-action rate;
   otherwise require explicit review of the prepared command before commit.
4. Exercise the same command through the palette and Mini in an editable model.
   Confirm equivalent KCL, undo/redo, and project isolation across file changes.
5. Check packaged model presence and startup on macOS, Windows, and Linux;
   check a fresh and cached browser session under the deployed CSP. Publish
   supported hardware and web download requirements from measurements.
6. Mini's per-user device history records command, status, elapsed time, and
   pinned model digest. Prompt text and KCL stay on device unless a user
   explicitly opts into sharing them. Review failures from opted-in reports
   before defaulting Mini on.

The existing three-PR stack is a prototype until these gates pass. The delivery
PR can remain independently reviewable; the command-core PR should provide
shared operations; the Qwen PR should contain inference, proposal validation,
and the small local UI integration. Additional command categories can follow
after the shared path is proven.

To reach that structure, keep the stack in this order:

1. Model delivery: replace the browser's Hugging Face runtime URL with an
   owned, immutable asset keyed by model digest. Verify its checksum, browser
   cache behavior, CSP, and packaged Desktop files. Expose readiness and
   inference through the existing disposable owner.
2. Command core: keep the native Geometry Tool path and build on the common
   command-operation API in
   [#16369](https://github.com/KittyCAD/modeling-app/pull/16369). The
   temporary machine-state observer and direct-codemod bypass are gone. Field
   checks now run in the Modeling operation; the Geometry Tool runs the edit
   check. Verify undo/redo across the enabled commands.
3. Qwen adapter: keep the bounded prompt, typed proposal, and checks of stated
   values and target identity. It now calls the palette's shared argument
   validator so rejected proposals can be reported before the operation. Keep
   special handling only for Appearance
   feature reuse and named parameters until those behaviors have native
   operations.
4. Release: freeze a held-out set of real requests and project contexts before
   tuning prompts. Measure command, arguments, target, KCL result, undo,
   unsupported rejection, latency, and memory separately. Enable commands
   only after their own end-to-end results pass review; roll out behind the
   feature flag with local error diagnostics.
