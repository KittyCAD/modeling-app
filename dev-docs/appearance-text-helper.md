# Local Appearance suggestions pilot

The existing Appearance command can accept a complete, opaque, uniform finish
description in Design Studio Desktop development builds. This is a research
pilot; production builds do not show the helper.
The helper is a deterministic local preset matcher. It makes no LLM, Zookeeper,
network, or engine request while interpreting the text, and no raw description
is logged or sent as telemetry.

The helper returns a proposed `color`, `metalness`, `roughness`, and `opacity`
(always 100%). A swatch and the values appear before the user chooses **Use
suggestion**. That choice fills the current Appearance command and enters its
existing validation and review flow. The command still owns target selection,
AST changes, undo, and final apply. Manual controls remain available.

The matcher declines relative edits, textures, transparency, geometry, unknown
words, and conflicting colors or finishes. It intentionally supports a small
set of common colors, materials, and finish words; unsupported requests leave
the user in the manual Appearance flow. Every accepted suggestion supplies
metalness and roughness explicitly, so KCL defaults cannot alter the intended
finish.

## Offline benchmark and model gate

Run the local, synthetic 150 prompt corpus with:

```sh
node --experimental-strip-types scripts/appearance-suggestions-benchmark.mjs
```

It contains 100 in-scope descriptions (60 direct and 40 more natural phrasings)
and 50 out-of-scope or ambiguous requests. It reports in-scope suggestion
coverage, out-of-scope false suggestions, and warm p95 per-prompt time. The
current matcher covers 60 of 100 in-scope prompts with 0 of 50 out-of-scope
false suggestions. These are scope checks, not human quality ratings. The
ratings sheet can be exported locally with `--ratings-out <path>`.

To compare a local model, pass `--candidate <module-path>`. The module must
export `suggestAppearance(prompt)` and return the same result shape as the
matcher. Candidate assets must be packaged with the app; a runtime download is
not part of the pilot. The corpus remains synthetic, so reviewers must rate
whether each suggested appearance is acceptable before deciding on a model.
Bundle a model only if human-rated acceptability improves by at least 10
percentage points over the matcher, it makes no more out-of-scope suggestions,
warm p95 stays below one second, and its packaged assets are below 50 MB.
Keep the PR draft until those ratings and a desktop smoke test cover creating
an Appearance, editing one, reviewing KCL, applying, and undoing. A separate
rollout decision is needed before exposing the helper in production builds.

Future local helpers can reuse the bounded pattern: recognize a narrow request,
produce typed command values, and pass them to the native validation and review
path. Explicit-radius Fillet is a possible next pilot after this one has been
measured. Open-ended chat routing and Zookeeper command execution are separate
work.
