# Local modeling command pilot

This draft tests a local Qwen2.5-0.5B model in Studio's Zookeeper panel. It is
separate from the [KCL-writing pilot](https://github.com/KittyCAD/modeling-app/pull/15475).
It expands the [four-command core](https://github.com/KittyCAD/modeling-app/pull/17199),
which is stacked on [model delivery](https://github.com/KittyCAD/modeling-app/pull/17198).
The request guard offers commands only when the words contain a single explicit
edit action, a compatible target, and an extractable value. Qwen proposes the
command, argument, value, and target scope from that bounded catalog.
Studio checks the proposal, uses explicitly stated whole-model scope, resolves the current
selection, and runs the existing modeling command. The native command updates
KCL. The macOS Desktop E2E exercises each enabled command through Mini, with
undo/redo assertions for the native command paths; installed cross-platform
acceptance remains. The mini model does not write KCL or choose geometry IDs.
Each command's model guidance, argument types, target checks, and selection
requirements live in one catalog. Mini and the palette use the same field and
review validator. Modeling operations also check fields for direct callers;
the native Geometry Tool checks the proposed edit before committing it.
Appearance and named KCL parameter edits retain small adapters for their
distinct native edit flows.

## Supported work in this draft

| User request | Required target | Mini proposal | Native result |
| --- | --- | --- | --- |
| `Round these edges by 2 mm` | Selected compatible edges | Fillet, `radius = 2mm` | Adds a fillet |
| `Hollow this body with 1.5 mm walls` | Selected compatible face | Shell, `thickness = 1.5mm` | Shells the body |
| `Extrude this sketch 20 mm` | Selected compatible profile | Extrude, `length = 20mm` | Adds an extrusion |
| `Change the colour of this to blue` | Selection accepted by Appearance, such as a solid or its face | Appearance, `color = #0000FF` | Colors the owning solid |
| `Change the colour of this model to green` | At least one visible, non-pattern solid; selection optional | Appearance, `color = #00FF00`, model scope | Colors the visible solids |
| `Bevel these edges by 2 mm` | Selected compatible edges | Chamfer, `length = 2mm` | Adds a symmetric chamfer |
| `Offset this plane by -10 mm` | Selected plane or planar face | Offset plane, `offset = -10mm` | Creates a parallel construction plane |
| `Move this body 5 mm along X` | Face or edge on the body, or the only visible body | Translate, `x = 5mm` | Moves the solid along X |
| `Rotate this body 30 degrees around Z` | Face or edge on the body, or the only visible body | Rotate, `axis = Z`, `angle = 30deg` | Rotates the solid around Z |
| `Scale this body by 1.2` | Face or edge on the body, or the only visible body | Scale, `factor = 1.2` | Uniformly scales the solid |
| `Set opacity of this body to 40%` | Face or edge on the body, or the only visible body | Appearance, `opacity = 40` | Edits an existing feature or creates one for a plain solid |
| `Set roughness of this body to 60%` | Face or edge on the body, or the only visible body | Appearance, `roughness = 60` | Edits an existing feature or creates one for a plain solid |
| `Set metalness of this body to 75%` | Face or edge on the body, or the only visible body | Appearance, `metalness = 75` | Edits an existing feature or creates one for a plain solid |
| `Set backface color of this body to blue` | Face or edge on the body, or the only visible body | Appearance, `backfaceColor = #0000FF` | Edits an existing feature or creates one for a plain solid |
| `Change blockHeight to 25 mm` | One executed numeric parameter with that exact name in the active file | parameter.edit, `value = 25mm`, `targetName = blockHeight` | Edits the parameter through the native code command |
| `Change Height to 10 mm` | One clearly matching executed numeric parameter, such as `blockHeight` | parameter.edit, `value = 10mm`, `targetName = blockHeight` | Qwen chooses from the current numeric names; the native edit uses that exact name |

A selected face or edge can identify its owning solid for body commands.
Face-only color requests are outside this pilot. The user can choose
Zookeeper for that work.

When the user explicitly selects Mini, it accepts a request only when all of
these criteria hold:

- Studio is editing a project in Desktop or a Vercel branch preview, and the
  local model has reached `Mini ready`.
- The request is text only, at most 320 characters, and has one extractable
  explicit value and a single edit action. The guard declines descriptive,
  compound, conditional, and multi-sentence requests before inference.
  Transforms require a stated axis or scale factor. Parameter edits require
  one identifiable numeric variable in the active file.
- A selection is not required to try Mini. Once Qwen proposes a command,
  edge, face, sketch, and plane commands require a compatible selection. Body
  commands can infer the target when exactly one visible body exists, and
  whole-model color can target all visible bodies. A named parameter edit does
  not need a geometry selection.
- The request asks for one explicit edit. Polite questions such as “Could you
  make this model blue?” are accepted; negated actions, relative changes, and
  sequences of actions are rejected. The pilot rejects other modeling
  operations even when they appear beside a supported one.

Qwen can interpret paraphrases and misspellings within this set. Studio still
rejects a proposal that conflicts with an explicitly named command, changes
the user's stated value or axis, names an ambiguous parameter, or asks for a
known unsupported operation. An unsupported or invalid Mini proposal stays
local and reports why it was not applied. The user can explicitly choose
Zookeeper for a separate cloud request.

The accepted colors are black, blue, cyan, gray/grey, green, magenta, orange,
pink, purple, red, white, yellow, and six-digit hex values. Lengths may use mm,
cm, m, in, or ft and their common English names. Command availability,
selection compatibility, and native validation must still pass. The current
file, KCL, and selection must remain unchanged during inference.

Requests outside this contract remain in Mini with an unsupported result; they
are not forwarded to Zookeeper. Mini waits for `Mini ready` before accepting a
request. A body selection is needed when more than one visible body exists.
Whole-model color skips hidden bodies, requires a visible body, and declines models
containing a visible pattern body. A request that says
only `this` stays on the current selection even if the model proposes whole-model
scope. Repeated color and material changes edit the latest compatible
Appearance feature for the same selected solid, preserving its other material
properties. When the body has no Appearance feature, the first material edit
creates one with the plain-solid color (`#E6E6E6`) and the requested property.
KCL supplies defaults for unspecified material properties. Mini declines the edit if it cannot
safely match an existing Appearance feature to the target.
Use an explicit opacity percentage for transparency edits; a request for
"40% transparent" is declined because applying 40% opacity would reverse the
requested meaning.

Parameter edits cover one executed numeric variable in the active file, with
an explicit nonzero length or positive unitless value up to 100. Qwen receives
the current numeric parameter names and proposes one exact identifier. Studio
checks that it exists and that only one name closely matches the request.
Names alone do not reveal KCL dependencies, so a
vague feature such as "this extrusion" or a sketch constraint remains outside
this pilot. A misspelling may resolve if Qwen can identify one name, but this
needs an end-to-end evaluation before treating it as supported. Translate
requires a named X/Y/Z axis, Rotate an axis and degree angle, Scale a positive
unitless factor, Chamfer a single symmetric length, and Offset plane one signed
length. Non-ASCII minus signs and directional words that could reverse a signed
edit are declined. Adding a command requires a held-out evaluation of command, value,
target, and resulting KCL, then selection and validation coverage for its native
workflow.

## Model delivery

Desktop packages include the pinned ~398 MB
[Q4 GGUF of Qwen2.5-0.5B-Instruct](https://huggingface.co/bartowski/Qwen2.5-0.5B-Instruct-GGUF).
The packaging script downloads and verifies it at build time. Desktop loads it
after sign-in from installed resources, without a first-prompt transfer. A
Vercel branch preview starts fetching the same model after sign-in and caches it
in the browser's Origin Private File System. The configured same-origin route
points to Zoo's download host; the pinned asset still needs to be uploaded
there and its full transfer verified. Vercel deployment readiness does
not mean browser model readiness: each fresh browser must transfer ~398 MB once.
Production web requires the model asset path and
`VITE_LOCAL_MINI_ENABLED=true`; installed production Desktop also requires
that flag. Preview builds remain available for testing. Inference runs locally
in Wllama's CPU WebAssembly worker and makes no model API request. Browsers
needing Wllama's compatibility runtime, including WebKit, load its WASM from
the app bundle instead of a third-party CDN. The panel shows
`Mini ready` after loading and classifier warmup, and offers a retry if either
step fails.

## Evaluation and release checks

The synthetic corpus checks proposal shape, explicit values, targets, and
unsupported work. Focused unit tests and a native Extrude integration test
cover validation, scene completion, and undo/redo. The macOS Desktop E2E runs
Fillet, Chamfer, Shell, Extrude, Translate, Rotate, Scale, Offset plane,
Appearance, and named parameter edits through Mini. Its latest rerun completed
all 33 tests on the final attempt, but the job remained red after earlier
[shared Electron fixture timeouts](https://github.com/KittyCAD/modeling-app/issues/17513).
These checks do not establish real-user accuracy or packaged cross-platform
behavior.

The pinned GGUF was probed in browser Wllama with hand-written prompts. One
radius request was initially proposed as Chamfer; a guard now keeps round and
bevel requests on their distinct edge commands, and six affected prompts
passed a targeted rerun. A separate live probe proposed Appearance for both
`#000080` and `#00FF00` and rejected a multi-step color-and-dimension request.

A time-sliced Opik keyword sample yielded 43 short requests; the pinned model
rejected all 43. Most asked for creation, multiple edits, or changes without
an explicit value or target. The sample had no project geometry or selection
context, so it tests unsupported-request rejection, not demand coverage or
supported-command accuracy. Raw user requests remain outside this repository.

A later exploratory run sampled 90 recent, short prompts across nine Opik
keywords. The pinned model proposed 12 commands. Manual inspection found at
least four proposals that dropped a requested target or condition, such as a
subpart instead of the whole body or creation work combined with a material
change. The guard now rejects these patterns; five affected prompts were
rejected in a targeted rerun. The sample is keyword-biased, has no project
context, and was used to change the guard, so these results cannot establish
production accuracy or a false-action rate. The raw prompts and trace IDs are
kept out of the repository.

A fresh exploratory sample from the 500 most recent Opik traces contained 291
distinct short text requests after filtering. We ran 112 requests: 100 sampled
without a keyword filter, plus the remaining matches for supported-command words. The
pinned GGUF produced one command proposal, and that proposal incorrectly treated
a descriptive color in a broader design request as a color edit. The guard now
requires evidence of a color-change action and rejects redesign requests; the
affected request was rejected in a targeted model rerun. All 112 probes ran
without a model error. Warm inference median/p95 was 0.93/2.35 seconds in a
local browser, excluding model transfer and CAD execution. This sample has no
project or selection context and has already informed the guard, so it is not
a held-out release accuracy result.

A separate browser run with 12 labeled, hand-written requests returned the
expected proposal or `unsupported` in all 12 cases, including a misspelled
parameter name and negated, compound, and missing-value requests. The first
inference after loading took 15.05 seconds on that machine; the remaining
11 had median/p95 latency of 2.19/4.49 seconds. Warming the classifier at
startup took 11.1 seconds and left a first color request at 4.6 seconds.
These cases are a startup and regression probe, not evidence of real-user
accuracy.

An untouched December 25 Opik time slice contained 245 traces and 171
distinct requests of at most 320 characters. With no project or selection
context, the pinned GGUF proposed no commands, returned `unsupported` for all
171, and had no model errors. After startup warmup, median/p95 inference was
0.85/1.83 seconds. Only a few requests mentioned supported-command terms, and
those included creation or multiple actions, lacked a numeric value, or lacked
the target context needed for a safe edit. This measures rejection in that
time slice; it cannot measure supported-command recall or CAD execution.
Raw prompts and trace IDs remain outside this repository.

The pinned GGUF ran against all 133 prompts in the existing synthetic command
corpus. The first run matched 129 original labels, with no model errors. Three
Extrude paraphrases were initially rejected because Qwen chose Translate
without a requested movement axis; Studio rejected those unsafe proposals.
The catalog now withholds axis-dependent commands when no axis is stated. The
fourth mismatch was “Can you shell this with 2mm walls”: the corpus had labeled
this unsupported, while the model proposed Shell. The wording is a polite
action request, so the corrected corpus labels it supported. A full browser
rerun with the pinned GGUF then matched 133/133 corrected labels, including 54
unsupported requests, with no model errors. Warm inference median/p95 was
1.60/4.04 seconds. These prompts have no actual selection or KCL context and
do not verify command execution or real-user accuracy.

An unfiltered exploratory audit of 98,251 production prompts from December
8–30 found several unsafe proposals before the request guard was tightened:
Qwen treated design descriptions, unrelated percentages, and values for other
features as executable edits. The guard now requires an explicit edit action,
one matching material property for percentage edits, and rejects compound or
conditional work. In those same prompt-only slices, the final guard offers a
supported command for 72 prompts (0.073%); named parameter edits cannot be
counted because these traces lack the active project's numeric names. These
slices were used to tune the guard, so they are not a held-out accuracy measure
or an estimate of Mini's potential demand. No command was applied to a model
during this audit. Raw prompts and trace IDs are kept out of the repository.

An independent December 3–7 Opik slice contained 19,232 filtered user prompts,
including 15,094 at most 320 characters long. Without active project parameter
names or selection context, the current request guard found two eligible
single-step edits (0.013% of short prompts). The pinned GGUF proposed Chamfer
with the stated 1.5 mm length and Appearance with the requested gray color.
Both traces included a Zookeeper project-file edit of the corresponding command
type. This small time slice checks that two genuine requests pass command and
value proposal; it cannot establish target resolution, CAD execution, recall,
or overall demand. Raw prompts, KCL, and trace IDs remain outside this
repository.

These audits show why an automatic command proposal needs a separate release
decision: the guard is intentionally narrow, and the prompt-only traces cannot
verify that selected geometry matches a described edge, face, or solid. Keep
the production flag off until an independent evaluation includes the editable
project, selection, native result, and undo for every enabled command.

An exploratory project-context probe joined 24 distinct Opik requests to KCL
read during their original Zookeeper traces. A local approximation of numeric
parameter discovery and the current request guard offered a supported command
for two requests: Fillet and a named parameter edit. The pinned Qwen model
proposed Fillet for the first; for the second, its proposed parameter name and
value disagreed with the request, so Studio rejected it. The other 22 requests
were filtered out before inference. This small, read-span-selected sample was
used for diagnosis and is not a held-out accuracy set. The probe did not supply
Studio's executed parameter metadata or apply any native CAD operation; its
results cannot establish edit correctness or geometry targeting. Raw requests
and project KCL remain outside this repository.

A local, persistent Playwright WebKit profile loaded the pinned GGUF and
proposed Fillet for a simple edge request. On a later launch it made no model
network request, confirming that this profile reused its browser cache. With
external requests blocked, the bundled compatibility WASM loaded and the same
proposal succeeded. Local web and Desktop renderer builds contain the same
compatibility WASM bytes as the pinned dependency. Model initialization and
classifier warmup still took about 17 seconds on each launch. This probe used a
local asset server; Safari and the deployed Vercel route and CSP still need
validation.

A separate local Chrome probe on an Apple M4 Pro with 48 GiB RAM used a fresh
profile and the pinned model served from localhost. Loading and classifier
warmup took 12.3 seconds; the Chrome process group's summed RSS rose from
645 MiB to 1,464 MiB, and the first color proposal took 4.7 seconds. Reusing
that profile made no model network request, but loading and warmup still took
10.2 seconds; summed RSS rose from 648 MiB to 1,269 MiB and the proposal again
took 4.7 seconds. Summed RSS can count shared pages more than once. These are
one-machine startup measurements, not a minimum hardware specification or a
deployed download measurement.

Refreshed unpacked macOS arm64, Windows x64/arm64, and Linux x64/arm64 builds
passed the packaged model checksum check and contain both Wllama WASM variants.
Unsigned distributables also built: a universal macOS DMG and ZIP, a combined
Windows x64/arm64 NSIS installer, and separate Linux x64 and arm64 AppImages.
The DMG mounted; its app had both CPU architectures, both WASM variants, and
the exact pinned model SHA-256. Extracting the model from the Windows installer
and both Linux AppImages reproduced that SHA-256. Signed/notarized release
packages and installed startup from those release packages remain unverified.

An ad hoc signed macOS arm64 app built with the matching CI-generated WASM and
bindings launched from a separate installation directory and reached sign-in.
Its renderer fetched the entire 397,808,192-byte GGUF through
`zoo-mini-model://bundled/` with HTTP 200 and a `GGUF` header. This checks the
packaged delivery path, but not authenticated Mini inference or a notarized
release install.

Before enabling Mini in production, run a held-out evaluation with real request
phrasing and the corresponding editable project and selection. Score command,
argument, target, KCL result, undo, and unsupported rejection separately.
Check installed startup on macOS, Windows, and Linux and a fresh and cached
browser transfer of the pinned asset through the deployed CSP. The asset URL
currently returns 404 until the file is uploaded to Zoo's download host.
