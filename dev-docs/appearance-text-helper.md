# Local appearance suggestions pilot

The Appearance command accepts a complete, opaque, uniform finish description
in Design Studio Desktop development builds. This is a research pilot;
production builds do not show the helper.

The helper uses a bundled 43 KB learned color model from
[gpu-color](https://github.com/arihantbansal/gpu-color) (MIT) for color
descriptions. It is a small neural model, not a generative LLM. Its weights
load from the app bundle and inference runs locally on the CPU. Finish and
material words are parsed into explicit KCL values. No Zookeeper, remote model,
or engine request interprets the text, and no raw description is logged or sent
as telemetry.

The helper returns a proposed `color`, `metalness`, `roughness`, and `opacity`
(always 100%). A swatch and the values appear before the user chooses **Use
suggestion**. That choice fills the current Appearance command and enters its
existing validation and review flow. The command still owns target selection,
AST changes, undo, and final apply. Manual controls remain available.

The parser declines relative edits, textures, transparency, geometry, unknown
words, and conflicting colors or finishes. The model has no confidence score,
so its color vocabulary is bounded. Unlike the earlier preset-only version,
descriptive combinations such as "dusty rose" and "midnight blue" use learned
inference. Unsupported requests leave the user in the manual Appearance flow.
Every accepted suggestion supplies metalness and roughness explicitly, so KCL
defaults cannot alter the intended finish. Exact hex colors bypass the model.

## Offline benchmark and rollout gate

Run the local, synthetic 150 prompt corpus with:

```sh
node --experimental-strip-types scripts/appearance-suggestions-benchmark.mjs
```

It contains 100 in-scope descriptions (60 direct and 40 more natural phrasings)
and 50 out-of-scope or ambiguous requests. It reports in-scope suggestion
coverage, out-of-scope false suggestions, and warm p95 per-prompt time. The
preset-only baseline covers 60 of 100 in-scope prompts; the bundled model path
covers 94 of 100. Both make 0 of 50 out-of-scope suggestions on this synthetic
corpus. Warm p95 is approximately 0.04 ms for the model path on a local
development machine, excluding the one-time asset load. These are scope
checks, not human quality ratings. Export a rating sheet locally with
`--ratings-out <path>` and rate whether each suggested appearance is acceptable.

Keep the PR draft until human-rated acceptability improves by at least 10
percentage points over the preset-only baseline, no additional out-of-scope
suggestions appear on a broader held-out set, and a desktop smoke test covers
creating an Appearance, editing one, reviewing KCL, applying, and undoing. A
separate rollout decision is needed before exposing the helper in production
builds.

Future local helpers can reuse the bounded pattern: recognize a narrow request,
produce typed command values, and pass them to the native validation and review
path. Explicit-radius Fillet is a possible next pilot after this one has been
measured. Open-ended chat routing and Zookeeper command execution are separate
work.
