# Local modeling command pilot

This draft tests a local Qwen2.5-0.5B model in Studio's Zookeeper panel. It is
separate from the [KCL-writing pilot](https://github.com/KittyCAD/modeling-app/pull/15475).
The model makes two short inferences: it selects Fillet, Shell, Extrude, or
Appearance, then proposes the command argument, value, and target scope. ZDS
checks the proposal against the request and submits the existing native command.
It does not ask the model to write KCL or choose geometry IDs.

| Request | Model proposal | Target |
| --- | --- | --- |
| `Round these edges by 2 mm` | Fillet, radius `2mm` | Selected edges |
| `Hollow this with 1.5 mm walls` | Shell, thickness `1.5mm` | Selected face |
| `Extrude this sketch 20 mm` | Extrude, length `20mm` | Selected profile |
| `Change the colour of this model to green` | Appearance, color `#00FF00` | Visible solids |

A ready model automatically receives short, text-only requests with one explicit
supported value when their target can be grounded. Unselected edge, face, and
profile requests, attachments, questions, and broader modeling work go to
Zookeeper. If mini returns `unsupported` before applying anything, the
unprefixed request falls back to Zookeeper. `mini:` forces the local path for
isolated tests. Whole-model Appearance gathers visible non-pattern solids even
when nothing is selected; an empty model or pattern bodies require a selection.
For a request that says only "this," Appearance stays on the current selection
even if the model proposes a whole-model scope.
Only one named color from the pilot palette or a six-digit hex color is accepted.
The app stops submission if the active file, KCL, or selection changes during
inference. Native command validation and undo still apply.

## Model delivery

Desktop packages include the pinned ~398 MB
[Q4 GGUF of Qwen2.5-0.5B-Instruct](https://huggingface.co/bartowski/Qwen2.5-0.5B-Instruct-GGUF).
The packaging script downloads and verifies it at build time. Desktop loads it
after sign-in from installed resources, without a first-prompt transfer. A
Vercel branch preview starts fetching the same model after sign-in and caches it
in the browser's Origin Private File System. A fresh browser must still
transfer ~398 MB once. Production web does not enable this pilot. Inference
runs locally in Wllama's CPU WebAssembly worker and makes no model API request.
The panel shows `Mini ready` after loading and offers a retry if loading fails.

## Evaluation and testing

Run the browser/WASM benchmark with
`node scripts/local-modeling-command-benchmark.mjs`. It uses a persistent
browser profile for model caching. If Playwright Chromium is absent, install it
or set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to an installed Chromium binary.

On one M4 Pro, the synthetic development and adversarial sets produced 48/48
accepted supported proposals and 0/45 unsupported suggestions, with warm model
latency of 1.20 s p50 / 1.41 s p95 and 504 / 23 local input/output tokens at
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
