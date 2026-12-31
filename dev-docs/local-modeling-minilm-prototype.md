# MiniLM command prototype

This draft replaces Qwen in the [Mini command pilot](local-modeling-command-pilot.md)
with the Apache-2.0 licensed, quantized
[all-MiniLM-L6-v2](https://huggingface.co/Xenova/all-MiniLM-L6-v2).
MiniLM embeds the request and ranks the supported examples in
[`corpus.ts`](../src/lib/localModeling/corpus.ts). The command catalog extracts
the number, color, axis, and target scope, then validates the proposal before
Studio runs a native modeling command. For parameter edits, MiniLM also ranks
current executed numeric parameter names; uncertain matches are rejected.

## Evidence

| Path | Held-out supported | Unsupported rejected | Warm p50 / p95 | Model assets |
| --- | ---: | ---: | ---: | ---: |
| Qwen Q4 + guard | 26/26 | 24/24 | 1.85 / 4.63 s | 398 MB GGUF + 10 MB WASM |
| MiniLM Q8 + guard | 25/26 | 24/24 | 6 / 7 ms | 23 MB ONNX + 14 MB WASM |
| Catalog guard alone | 26/26 command choices | 24/24 | No inference | None |

The 52 MiniLM reference examples are the development cases in `corpus.ts`.
The held-out set has 26 supported and 24 unsupported synthetic requests.
MiniLM misclassified `Translate this solid -7 mm along Z` as Rotate; the guard
rejected it. The guard rejected all unsupported prompts for both models, so
those counts do not measure each model's independent refusal ability. Without
the guard, MiniLM marked only 8/24 held-out unsupported prompts as unsupported.
The tests do not establish production accuracy or resulting CAD quality.

A separate parameter-name probe matched `Change height to 30 mm` to
`blockHeight` among `blockHeight`, `blockWidth`, and `blockDepth`, and declined
an ambiguous choice between `frontHeight` and `backHeight`. This matches names,
not KCL dependencies. The latency table excludes that extra embedding batch.

Both signed-in Vercel previews were checked using the same KCL 3.0 block:
[MiniLM test project](https://modeling-app-git-harsh-minilm-command-prototype.vercel.dev.zoo.dev/project/46ba627b-9772-4ae9-b888-068c182d9e7c?file=main.kcl)
and [Qwen test project](https://modeling-app-git-harsh-local-command-pilot.vercel.dev.zoo.dev/project/c9409660-6664-4793-b7ef-71cc82dc2899?file=main.kcl).
Both changed the whole-model color to blue, changed `blockHeight` to 20 mm,
and filleted a selected edge by 2 mm, leaving zero KCL errors and warnings.
An arm64 macOS package loaded MiniLM from bundled files with no Hugging Face
request; the browser preview fetches the pinned model after sign-in.

## Assessment

For these explicit one-step edits, the catalog already chooses the command and
extracts values. MiniLM adds a veto and one false negative on the synthetic set;
it does not yet expand coverage. A smaller decision model becomes useful if it
recognizes real user phrasing outside the catalog while keeping false actions
low. Evaluate labeled production prompts and actual Studio projects before a
rollout decision. The production web CSP currently prevents fetching these
assets from Hugging Face, so they need a Studio-origin delivery path.
