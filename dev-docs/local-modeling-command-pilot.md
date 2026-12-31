# Local modeling command pilot

This draft tests a local Qwen2.5-0.5B model in Studio's Zookeeper panel. It is
separate from the [KCL-writing pilot](https://github.com/KittyCAD/modeling-app/pull/15475).
It expands the [four-command core](https://github.com/KittyCAD/modeling-app/pull/17199),
which is stacked on [model delivery](https://github.com/KittyCAD/modeling-app/pull/17198).
The request guard limits commands by the value type, without deciding the
operation from action words. For example, a length request offers Qwen Fillet,
Shell, Extrude, Chamfer, Offset plane, Translate, parameter.edit, and
`unsupported`. Qwen chooses the command, argument, value, and target scope.
Studio checks the proposal, resolves the current
selection, and runs the existing modeling command. The native command updates
KCL and provides undo. The mini model does not write KCL or choose geometry IDs.
Each command's model guidance, argument types, target checks, and selection
requirements live in one catalog. Shared validation covers common commands;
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
Face-only color requests are outside this pilot and go to Zookeeper.

An unprefixed request enters Mini only when all of these criteria hold:

- Studio is editing a project in Desktop or a Vercel branch preview, and the
  local model has reached `Mini ready`.
- The request is text only, at most 320 characters, and has one extractable
  explicit value. The action is left for Qwen to classify. Transforms still
  require a stated axis or scale factor before execution. Parameter edits
  require one identifiable numeric variable in the active file.
- A selection is not required to try Mini. Once Qwen proposes a command,
  edge, face, sketch, and plane commands require a compatible selection. Body
  commands can infer the target when exactly one visible body exists, and
  whole-model color can target all visible bodies. A named parameter edit does
  not need a geometry selection.
- The request is an instruction, not a question, negation, relative change, or
  sequence of actions. The pilot rejects other modeling operations even when
  they appear beside a supported one.

Qwen can interpret paraphrases and misspellings within this set. Studio still
rejects a proposal that conflicts with an explicitly named command, changes
the user's stated value or axis, names an ambiguous parameter, or asks for a
known unsupported operation. An unsupported or invalid proposal falls back to
Zookeeper for an unprefixed request.

The accepted colors are black, blue, cyan, gray/grey, green, magenta, orange,
pink, purple, red, white, yellow, and six-digit hex values. Lengths may use mm,
cm, m, in, or ft and their common English names. Command availability,
selection compatibility, and native validation must still pass. The current
file, KCL, and selection must remain unchanged during inference.

Requests outside this contract go to Zookeeper. If the model returns
`unsupported`, an unprefixed request falls back to Zookeeper without applying
anything. `mini:` is an isolated test route with no fallback; it also waits for
`Mini ready` before accepting a request. A body selection is needed when more
than one visible body exists. Whole-model
color skips hidden bodies, requires a visible body, and declines models
containing a visible pattern body. A request that says
only `this` stays on the current selection even if the model proposes whole-model
scope. Repeated color and material changes edit the latest compatible
Appearance feature for the same selected solid, preserving its other material
properties. When the body has no Appearance feature, the first material edit
creates one with the engine's plain-solid color and finish values (`#E6E6E6`,
60% metalness, 40% roughness) as its base. Mini declines the edit if it cannot
safely match an existing Appearance feature to the target.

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
length. Adding a command requires a held-out evaluation of command, value,
target, and resulting KCL, then selection and validation coverage for its native
workflow.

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

## Evaluation

The synthetic request corpus in `src/lib/localModeling/corpus.ts` checks
eligibility and proposal validation. The previous narrow-choice pilot accepted
52/52 development and 26/26 held-out supported prompts, with no command
suggestions for 55 unsupported prompts. Those figures do not measure the new
value-type shortlist or production accuracy. An exploratory local probe with
Qwen2.5-0.5B through Ollama validated 74/78 supported synthetic requests and
rejected all 55 unsupported requests after Studio's proposal checks. It
selected parameter.edit for three height phrasings, Fillet for a misspelled
round-edge request, and Appearance for a misspelled opacity request. It also
misclassified unsupported work before the checks, so the checks remain
necessary. This was not a Wllama or full Studio end-to-end run. The Desktop
Playwright cases cover representative commands and require `VITE_ZOO_API_TOKEN`
for a fresh run. Before rollout, evaluate real user phrasing and Studio
projects, scoring the command, parameters, target, and resulting KCL.
