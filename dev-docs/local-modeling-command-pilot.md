# Local modeling command pilot

This draft tests a local Qwen2.5-0.5B model in Studio's Zookeeper panel. It is
separate from the [KCL-writing pilot](https://github.com/KittyCAD/modeling-app/pull/15475).
The model selects a native command and proposes its argument, value, and target
scope. Studio checks the proposal, resolves the current selection, and runs the
existing modeling command. The native command updates KCL and provides undo.
The mini model does not write KCL or choose geometry IDs.

## Supported work in this draft

| User request | Required target | Mini proposal | Native result |
| --- | --- | --- | --- |
| `Round these edges by 2 mm` | Selected compatible edges | Fillet, `radius = 2mm` | Adds a fillet |
| `Hollow this body with 1.5 mm walls` | Selected compatible face | Shell, `thickness = 1.5mm` | Shells the body |
| `Extrude this sketch 20 mm` | Selected compatible profile | Extrude, `length = 20mm` | Adds an extrusion |
| `Change the colour of this to blue` | Selection accepted by Appearance, such as a solid or its face | Appearance, `color = #0000FF` | Colors the owning solid |
| `Change the colour of this model to green` | At least one visible, non-pattern solid; selection optional | Appearance, `color = #00FF00`, model scope | Colors the visible solids |

A selected face can identify its owning solid for Appearance. Face-only color
requests are outside this pilot and go to Zookeeper.

An unprefixed request enters Mini only when all of these criteria hold:

- Studio is editing a project in Desktop or a Vercel branch preview, and the
  local model has reached `Mini ready`.
- The request is text only, at most 160 characters, and describes exactly one
  supported action with one explicit positive length and unit, or one color.
- Fillet, Shell, and Extrude have a current selection. Appearance has a current
  selection, or explicitly says `model` for whole-model color.
- The request is an instruction, not a question, negation, relative change, or
  sequence of actions. The pilot rejects other modeling operations even when
  they appear beside a supported one.

The accepted colors are black, blue, cyan, gray/grey, green, magenta, orange,
pink, purple, red, white, yellow, and six-digit hex values. Lengths may use mm,
cm, m, in, or ft and their common English names. Command availability,
selection compatibility, and native validation must still pass. The current
file, KCL, and selection must remain unchanged during inference.

Requests outside this contract go to Zookeeper. If the model returns
`unsupported`, an unprefixed request falls back to Zookeeper without applying
anything. `mini:` is an isolated test route with no fallback; it also waits for
`Mini ready` before accepting a request. A selection is still needed for
selected commands. Whole-model color skips hidden bodies, requires a visible
body, and declines models containing a visible pattern body. A request that says
only `this` stays on the current
selection even if the model proposes whole-model scope.

This draft does not create a new sketch or model, identify an unselected
"outer edge," color only one face, perform multiple actions, or handle holes,
chamfers, transforms, dimensions, patterns, and parameter edits. Those requests
continue through Zookeeper. Adding a command requires a held-out evaluation of
command, value, target, and resulting KCL, then selection and validation coverage
for its native workflow. Parameter edits, transforms, and holes are candidates
for later work, not supported behavior in this PR.

| Possible next work | What must be grounded first |
| --- | --- |
| Edit a dimension or feature parameter | A unique existing variable or feature, plus its editable native argument |
| Move or rotate a part | A selected body, coordinate frame, direction or axis, and signed value |
| Add a hole, chamfer, or pattern | Compatible face or edge selection and every required native command argument |
| Create a multi-feature part from a description | Several dependent actions and geometry choices; keep in Zookeeper for now |

The expansion gate is evidence from real prompt traces and a held-out set of
actual Studio projects. Score whether the model chose the right command,
arguments, and target, whether the native operation completed, and whether the
resulting KCL matches the request. The current synthetic corpus tests the
guard and command path but cannot establish production accuracy or demand.

## Model delivery

Desktop packages include the pinned ~398 MB
[Q4 GGUF of Qwen2.5-0.5B-Instruct](https://huggingface.co/bartowski/Qwen2.5-0.5B-Instruct-GGUF).
The packaging script downloads and verifies it at build time. Desktop loads it
after sign-in from installed resources, without a first-prompt transfer. A
Vercel branch preview starts fetching the same model after sign-in and caches it
in the browser's Origin Private File System. Vercel deployment readiness does
not mean browser model readiness: each fresh browser must transfer ~398 MB once.
Production web does not enable this pilot. Inference runs locally in Wllama's
CPU WebAssembly worker and makes no model API request. The panel shows
`Mini ready` after loading and offers a retry if loading fails.

## Evaluation and testing

Run the browser/WASM benchmark with
`node scripts/local-modeling-command-benchmark.mjs`. It uses a persistent
browser profile for model caching. If Playwright Chromium is absent, install it
or set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to an installed Chromium binary.

On one M4 Pro, the synthetic development and adversarial sets produced 48/48
accepted supported proposals and 0/45 unsupported suggestions, with warm model
latency of about 1.2 s p50 / 1.45 s p95 and 504 / 23 local input/output tokens at
p50. These are not held-out accuracy estimates. Removing the request guard in
a separate probe caused 36/45 unsupported requests to produce a command
suggestion, which is why the guarded path remains in this draft. See the
[workflow comparison](local-modeling-workflow-comparison.md) for the Zookeeper
baseline and KCL-writing pilot.

The Desktop Playwright file covers one selected Fillet, Shell, and Extrude, one
unselected whole-model Appearance, and one unsupported request. These cases
need `VITE_ZOO_API_TOKEN` for a fresh run. Before rollout, smoke test a
packaged Desktop build and a Vercel preview, then run a held-out evaluation
with real user phrasing and score command, parameter, target, and resulting KCL.
