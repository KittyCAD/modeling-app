# Local modeling command pilot

This draft tests a local MiniLM decision model in Studio's Zookeeper panel. It is
separate from the [KCL-writing pilot](https://github.com/KittyCAD/modeling-app/pull/15475).
It expands the [four-command core](https://github.com/KittyCAD/modeling-app/pull/17199),
which is stacked on [model delivery](https://github.com/KittyCAD/modeling-app/pull/17198).
The request guard narrows eligible native commands from the explicit target and
value type. MiniLM selects a command by embedding similarity; the catalog
extracts its argument, value, and target scope. For a numeric parameter edit,
MiniLM also ranks the executed parameter names in the current file when the
request does not use an exact name. Studio checks the proposal, resolves the
current selection, and runs the existing modeling command. The native command updates
KCL and provides undo. The mini model does not write KCL or choose geometry IDs.
Each command's argument types, target evidence, and selection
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
| `Change height to 30 mm` | One clearly matching executed numeric parameter, such as `blockHeight` | parameter.edit, `value = 30mm`, `targetName = height`; MiniLM resolves `blockHeight` | Edits the resolved parameter |

A selected face or edge can identify its owning solid for body commands.
Face-only color requests are outside this pilot and go to Zookeeper.

An unprefixed request enters Mini only when all of these criteria hold:

- Studio is editing a project in Desktop or a Vercel branch preview, and the
  local model has reached `Mini ready`.
- The request is text only, at most 160 characters, and describes exactly one
  supported action with an explicit value. Transforms require a stated axis or
  scale factor. Parameter edits require a name or property that clearly matches
  one executed numeric parameter in the current file.
- Edge, face, sketch, and plane commands need a current compatible selection.
  Body commands can infer the target when exactly one visible body exists, and
  whole-model color can target all visible bodies. A named parameter edit does
  not need a geometry selection.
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

Named parameter edits cover one executed numeric variable in the active file,
with an explicit nonzero length or positive unitless value up to 100. MiniLM
can rank a requested name against current parameter names, but declines an
uncertain match. Names alone do not reveal KCL dependencies. Translate requires
an X/Y/Z axis, Rotate an axis and degree angle, Scale a positive unitless
factor, Chamfer a symmetric length, and Offset plane one signed length.

## Model delivery

Desktop packages the pinned 23 MB MiniLM ONNX model and tokenizer. It loads
after sign-in from installed resources. A Vercel branch preview downloads the
same files after sign-in; each new browser still needs the transfer. Inference
uses local ONNX WebAssembly with no model API request. Production web does not
enable this pilot.

## Evaluation

The synthetic cases in `src/lib/localModeling/corpus.ts` check routing and
proposal validation. See the [MiniLM prototype report](local-modeling-minilm-prototype.md)
for comparative results and live preview checks. The Desktop Playwright cases
require `VITE_ZOO_API_TOKEN` for a fresh run. Before rollout, evaluate real user
phrasing and Studio projects, including resulting KCL and geometry.
