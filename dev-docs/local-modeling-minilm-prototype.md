# MiniLM command prototype

This draft replaces the local Qwen inference path of the
[command pilot](local-modeling-command-pilot.md) with an Apache-2.0 licensed,
quantized [all-MiniLM-L6-v2](https://huggingface.co/Xenova/all-MiniLM-L6-v2)
sentence embedding model. It is a research comparison, not a rollout decision.
The browser implementation uses the small `@huggingface/tokenizers` package
and `onnxruntime-web` directly. It does not install a Node inference backend.

The request enters the existing Zookeeper panel. MiniLM embeds the request and
chooses the command whose labeled development example has the highest cosine
similarity. The existing command catalog extracts the explicit number, color,
axis, requested parameter name, and scope. For a parameter edit, MiniLM can
also rank that name against executed numeric parameters in the current file;
an uncertain or tied match is rejected. The existing guard checks the complete proposal
against the request. Studio then resolves current geometry and calls the native
modeling command, which updates KCL and supports undo. MiniLM neither emits KCL
nor parses `2 mm` itself.

## Reproduce

- `node scripts/prepare-local-model.mjs` fetches the pinned ONNX model, config,
  and tokenizer with SHA-256 verification for Desktop packaging.
- `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/path/to/chrome node scripts/local-modeling-minilm-benchmark.mjs`
  runs the real ONNX model and command interpreter in Chrome. It needs no Zoo
  API token. The first run fetches model files from Hugging Face; Desktop reads
  the same files from the installed app.
- `node scripts/local-modeling-command-benchmark.mjs` on the parent command
  pilot branch runs the Qwen comparison with the same synthetic prompt corpus.

## Comparison on one M4 Pro

| Path | Held-out supported requests | Unsupported requests rejected | Warm supported request p50 / p95 | Model assets |
| --- | ---: | ---: | ---: | ---: |
| Qwen2.5-0.5B Q4 + guard | 26/26 | 24/24 | 1.85 / 4.63 s | 398 MB GGUF + 10 MB WASM |
| MiniLM Q8 + extraction + guard | 25/26 | 24/24 | 6 / 7 ms | 23 MB ONNX + 14 MB WASM; the renderer build also contains a 27 MB alternate ONNX WASM asset |
| Catalog guard alone | 26/26 command choices | 24/24 | No model inference | No model assets |

The development set contains 52 supported and 31 unsupported synthetic
requests. MiniLM's 52 reference examples come from that set, so its 52/52
development result measures training-set fit, not generalization. The separate
held-out set has 26 supported and 24 unsupported requests. MiniLM's one miss is
`Translate this solid -7 mm along Z`, which it classified as Rotate and the
guard safely rejected. The catalog guard identifies the correct command in all
78 supported and rejects all 55 unsupported prompts in these sets. The
unsupported result for both models therefore measures the guard, not each
model's independent rejection ability. In an unguarded nearest-example probe,
MiniLM labeled only 8/24 held-out unsupported requests as unsupported.

Qwen uses two constrained generative calls per supported request and about
577 input / 38 output tokens at the median of the held-out set. MiniLM creates
one embedding for command selection and emits no text tokens. Both run locally with zero provider API
cost. Browser MiniLM readiness took about 1.5 seconds in fresh local Chrome
context on this machine, including a model fetch from Hugging Face. That time
depends on network and hardware. A Vercel preview preloads after sign-in, so
deployment readiness does not preload each visitor's browser. Desktop packages
the pinned files and makes no model-weight request at first use.

A semantic parameter-name edit uses a second MiniLM embedding batch after
command selection; the latency table above does not include that extra step.
In a local Chrome probe, `Change height to 30 mm` selected `blockHeight` from
`blockHeight`, `blockWidth`, and `blockDepth`. With `frontHeight` and
`backHeight`, the match was ambiguous and no parameter was selected. This
matches names, not the full KCL dependency graph.

An arm64 macOS package served the pinned model through the local protocol and
returned Fillet and Appearance proposals with zero Hugging Face requests. The
packaged app loaded MiniLM and its 52 example vectors in about 0.8 seconds on
this machine. The arm64 app package is 730 MB uncompressed; that is not an
installer size comparison against the Qwen branch.

## Live Studio preview check

Both Vercel previews were exercised in the signed-in Studio UI with identical
KCL 3.0 rectangular blocks. These are manual end-to-end observations, separate
from the synthetic inference benchmark above. The test projects are
[MiniLM end-to-end test](https://modeling-app-git-harsh-minilm-command-prototype.vercel.dev.zoo.dev/project/46ba627b-9772-4ae9-b888-068c182d9e7c?file=main.kcl)
and [Qwen end-to-end test](https://modeling-app-git-harsh-local-command-pilot.vercel.dev.zoo.dev/project/c9409660-6664-4793-b7ef-71cc82dc2899?file=main.kcl).

| Request and context | MiniLM preview | Qwen preview |
| --- | --- | --- |
| `Change the colour of this model to blue`, no selection | Blue block; `appearance(block, color = "#0000FF")` | Blue block; `appearance(block, color = "#0000FF")` |
| `Change blockHeight to 20 mm`, no selection | `blockHeight = 20mm`; taller block | `blockHeight = 20mm`; taller block |
| `Round this edge by 2 mm`, one selected edge | `fillet(..., radius = 2mm)`; rounded edge | `fillet(..., radius = 2mm)`; rounded edge |

Each edit produced a visible geometry or appearance change and left Studio at
zero KCL errors and warnings. Both previews displayed `Mini ready` before the
requests. The Qwen preview took several seconds to finish each command; this
manual check did not capture calibrated latency. Local commands did not add
messages to the Zookeeper chat in these sessions, so the model change and KCL
were the observable result.

The Vercel preview currently loads the pinned model from Hugging Face after
sign-in. The production CSP does not permit that connection, so model assets
must be served from the Studio origin before production rollout.

## Direction

For this narrow scope, the catalog already selects the command and extracts
the value. MiniLM currently adds a veto that makes one safe request fail; it
does not expand coverage. A deterministic path is the simpler choice for these
explicit one-step edits. A decision model becomes useful if it recognizes real
user phrasing that the catalog misses while maintaining a low false-action
rate. The next evaluation should use labeled production prompts and actual
Studio projects, with a separate unsupported set, and score the resulting KCL
and geometry. A generative model remains necessary for open-ended KCL edits or
multi-step CAD work.

The browser benchmark exercises local inference, extraction, and validation.
The existing command application unit suite exercises native command handoff.
The signed-in preview checks above establish that three representative commands
can complete in Studio. An automated authenticated Studio Playwright run remains
outstanding because this checkout has no `VITE_ZOO_API_TOKEN`. The synthetic
corpus and three live cases do not establish production accuracy or geometry
success rates across the full command catalog.
