# Local KCL edit pilot

This research draft tries a local KCL-writing model for short, single-operation
requests in the Zookeeper panel in Desktop development builds and Vercel branch
previews. A compatible request with selected geometry and one explicit dimension
or color can use the local path without `mini:`. If the model returns `unsupported`
before an edit is applied, the original prompt and selected mode go to
Zookeeper. Requests with attachments, no selection, or broader operations go
directly to Zookeeper. `mini:` still forces the local path for isolated testing
and does not fall back automatically. There is no learned router in this draft.

The local model receives the active KCL file, selected KCL references, and the
request. It returns one new KCL variable assignment. ZDS only resolves the
selection to references, validates the returned KCL, saves it, and executes
the CAD scene. It does not classify a native command, fill a dialog, or run
Fillet, Shell, or Extrude codemods on behalf of the model.

In a preview or Desktop development build, Studio starts loading the model
after sign-in, before the first local prompt. The Zookeeper panel shows
preparation progress and `Mini ready` when Wllama has loaded it. An unprefixed
candidate goes to Zookeeper until the model is ready; a forced `mini:` prompt
waits for readiness. This moves the wait away from the first local request,
but a fresh browser still needs to download the ~1.12 GB base model from
Hugging Face. A Vercel deployment being ready does not put those weights in
each user's browser. Wllama caches the base model for later visits when browser
storage persists.

The pilot covers one selected profile Extrude, one selected face Shell, or one
selected edge Fillet with an explicit dimension and unit, plus Appearance on
one selected body or a face of that body with one explicit color. The model
returns an empty edit for unsupported requests. The app rejects malformed
JSON, multiple new statements, mismatched colors or dimensions, KCL parse errors,
mock execution errors, stale
file or selection context, and unavailable CAD execution. A valid edit is
applied without a confirmation click and remains undoable. Files above 5,000
characters are outside this first pilot.

Selected faces use `faceId(body, index = n)`. Selected edges are represented
as KCL edge records built from their source face IDs, for example
`{ sideFaces = [faceId(body, index = 1), faceId(body, index = 2)] }`. This is
topology context for the model; the model writes the Fillet KCL itself. An
edge without two resolvable source faces fails closed.
Appearance colors the selected solid, even when the user selected one of its
faces. The model must write an `appearance(body, color = "#RRGGBB")` assignment
with the selected body and exact requested color.

## Model and training

The base is the [Apache-2.0 Qwen2.5-Coder-1.5B-Instruct Q4_K_M
GGUF](https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF), pinned
to revision `f86cb2c1fa58255f8052cc32aeede1b7482d4361` (~1.12 GB). The
10.6 MB GGUF LoRA adapter in `src/lib/models/` was trained locally with
[MLX-LM](https://github.com/ml-explore/mlx-lm/blob/main/mlx_lm/LORA.md) on
synthetic KCL edit pairs. The adapter was converted to PEFT tensor layout by
`scripts/local-kcl-mlx-to-peft.py` and then to GGUF with
`llama.cpp/convert_lora_to_gguf.py`. Wllama loads both in browser WebAssembly;
inference runs on the user's CPU, without a Zookeeper/model API call.
The shipped adapter was trained for Extrude, Shell, Fillet, and unsupported
requests. Appearance uses a new runtime example with that same adapter; it was
not part of the fine-tuning corpus. The frozen training prompt is in
`src/lib/localKclEditTrainingPrompt.txt`.

Regenerate the corpus and train on Apple Silicon:

```sh
python3 scripts/local-kcl-edit-data.py --out node_modules/.cache/local-kcl-data
mlx_lm.lora --model mlx-community/Qwen2.5-Coder-1.5B-Instruct-4bit \
  --train --mask-prompt --data node_modules/.cache/local-kcl-data \
  --adapter-path node_modules/.cache/local-kcl-adapter \
  --iters 100 --batch-size 2 --num-layers 16 --max-seq-length 2048
```

The synthetic corpus has 1,600 training, 160 validation, and 160 test
examples, balanced across Extrude, Shell, Fillet, and unsupported requests.
Existing-name Extrude examples use a second, unconsumed region from the same
sketch. This matters because KCL cannot extrude a region that an earlier
operation already consumed.
Test request wordings are held out, while the geometry and selection formats
come from the same program families. The test split therefore measures this
narrow task, not general KCL editing or user phrasing. The adapter here had
five local training stages (20 iterations, followed by four 100-iteration
stages). The final two stages corrected duplicate feature names and consumed
region examples. `scripts/local-kcl-edit-evaluate.py` measures exact edit
matches on the generated test set. `scripts/local-kcl-edit-eval.mjs` probes
the GGUF adapter in browser WASM with different variable names and wording.

## Verification in this draft

- MLX exact edit match on the synthetic held-out split: 160/160 (40 per
  operation/unsupported category). These examples share the training
  generator's KCL shapes, so this is a narrow check.
- Direct browser WASM probe with the GGUF adapter: 23/23 supported and
  unsupported checks, including existing feature-name collisions and a longer
  KCL file. Four selected-body/face Appearance prompts produced the intended
  KCL, including the reported recolor request. The other operations still
  generated the intended KCL across unfamiliar variable names and units.
- Earlier Desktop end-to-end Playwright: 5/5 passed with `mini:`, covering
  selected Extrude, Shell, Fillet, an already-used Extrude feature name, and
  unsupported no-op. The supported cases asserted saved KCL and completed CAD
  execution, without opening a native command dialog. The existing-name case
  also confirmed editor undo removes the generated feature.
- The updated unprefixed Desktop cases, including Appearance, require a fresh
  run with `VITE_ZOO_API_TOKEN`.
- TypeScript, repository ESLint and Biome formatting, targeted unit and
  integration tests, and a production renderer build passed. The production
  output contains no LoRA GGUF, Wllama WASM, or model URL.

## Latency, tokens, and cost

The final browser probe ran on an M4 Pro development machine. Excluding its
first cached model load and the longer KCL case, 21 warm requests took 5.84 s
p50 and 8.68 s p95 for model inference. Median Wllama usage was 688 prompt
tokens and 26 output tokens. The longer case used 2,856 prompt tokens and took
99.9 s. The first uncached download plus inference took about 6.3 minutes in
an earlier probe. Model weights are ~1.12 GB, so download and local storage
dominate cold start. There is no per-request model-provider API call.

For context, a December 11, 2026 UTC Opik snapshot of 2,500 recent production
Zookeeper traces yielded the following Auto-route measurements. The short
full-turn subset had 97 `trivial`/`simple` requests of at most 160 characters.

| Path and measured step | Sample | Warm latency p50 / p95 | Input / output tokens p50 | Estimated provider cost p50 |
| --- | ---: | ---: | ---: | ---: |
| Local KCL model inference | 21 short warm browser requests | 5.84 / 8.68 s | 688 / 26 | $0 API cost |
| Zookeeper Auto classifier | 1,303 production spans | 2.69 / 4.54 s | 1,498 / 237 | $0.000321 |
| Zookeeper Auto full turn | 97 short production traces | 17.04 / 161.01 s | 120,869 / 574 | $0.01293 |

These are directional measurements from different requests and hardware. The
local row measures only generation; Desktop tests cover KCL save and CAD
execution but do not time that interval separately. Zookeeper full turns can
perform broader, multi-step edits. Its input count sums repeated context
across agent calls. Opik costs are estimates, not billing records.

## Rollout limits

This remains a preview-only research path. To test the deployment from
[PR #15475](https://github.com/KittyCAD/modeling-app/pull/15475), open the
Vercel preview, select an edge, face, or sketch profile, and send a compatible
request such as `Round these edges by 2 mm` or, with a face selected,
`change the colour of this to white` in the Zookeeper panel. The first
fresh browser visit starts loading the model after sign-in. Wait for `Mini
ready` to test the local path; subsequent visits can reuse the browser cache.
`Create a cylinder` goes directly to Zookeeper. A forced `mini:` request can
still test local inference in isolation.

The first 1.12 GB model download, CPU time, memory use, and local cache are
material costs. Inference uses a 4,096-token context and a 5,000-character
input guard, but the longer probe shows a substantial latency increase before
that guard. The model can still return syntactically valid KCL that misses
the user's intent,
and mock execution cannot prove that real geometry will succeed. Real-world
selected-edge grounding, larger files, multi-step edits, and ambiguous
requests need separate held-out evaluation before considering broader use.
Production web and renderer builds replace the model module with an unavailable
stub, so its model runtime and adapter are not bundled into production builds.

No public [Zookeeper documentation](https://zoo.dev/docs/zoo-design-studio/zookeeper)
needs updating while this route is restricted to development and branch
preview builds.
