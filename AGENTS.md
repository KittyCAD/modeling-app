# AGENTS.md (Repository)

## Scope

This file applies to all work in this repository. More-specific `AGENTS.md` files supplement it with guidance for their directories.

## Application code placement

- Package application code by concern under `src/lib/<concern>/`. Keep the concern's components and tests there, and put its Plankton entrypoint, contracts, factories, and contributions in `src/lib/<concern>/registry/`.
- Keep new feature code out of `src/registry/`. When reworking an existing feature there, move the feature code into its owning package. See [Application architecture](docs/app/architecture.md#package-code-by-concern).

## Modeling commands

- If a rule also applies to handwritten KCL, put the check and its error message in `rust/kcl-lib`. Surface the error through `reviewValidation` without duplicating it in TypeScript.
- Keep shared dialog, command bar, and Feature Tree edit code generic. Do not add branches on command or operation names to `ModelingDialog`, `initializeArguments`, `resolveArguments`, `commandBarMachine`, or `enterEditFlow`. See [Modeling command validation and edits](PRINCIPLES.md#modeling-command-validation-and-edits).

## Code comments

- Use the [code-comments skill](.agents/skills/code-comments/SKILL.md) only when explicitly requested.

## Verification

For routine checks, use the verification commands in [CONTRIBUTING.md](CONTRIBUTING.md#verifying-without-updating-results). Use update commands when intentionally changing expected results, inspect the diff, then rerun verification.

## Pull requests

- Keep PR descriptions focused on information useful to reviewers: what changed, why, risks, and any non-obvious behavior or testing context. Do not add boilerplate validation sections listing routine tests, lints, or formatters; CI already reports those. Mention validation only when it adds specific, reviewer-relevant information.
- Open agent-created PRs as drafts and leave them in draft until the human who requested the work has self-reviewed them and marked them ready. At minimum, CI should be passing before the PR leaves draft.
- Do not modify CI configuration merely to make a feature or fix PR pass. Fix the implementation or tests instead. If the CI configuration itself is wrong, raise a separate issue and address it in a separate PR.
- When adding KCL programs, don't add any new kclVersion 1.0 code using `startSketchOn()`. Use kclVersion 3.0 with sketch blocks instead. Unless it's specifically testing an old version, all new KCL code should use the latest stable version.

## Agent skills

### PR architecture reviews

For an interactive calibration exercise, use [calibrate-architecture-receipt](.agents/skills/calibrate-architecture-receipt/SKILL.md) and let the reviewer answer before revealing the receipt.

For a requested architectural assessment of a PR, use [review-pr-architecture](.agents/skills/review-pr-architecture/SKILL.md) to generate a source-linked receipt in the current agent.

### Application architecture

Use [design-with-plankton](.agents/skills/design-with-plankton/SKILL.md) when introducing or substantially changing an application concern, a dependency between concerns, a shared capability, a Plankton contract, or resource ownership. Identify existing owners before implementation and apply the skill’s architectural review to the final diff. Routine component edits and isolated fixes that leave those boundaries intact can skip this review.

### Issue tracker

Issues and specs live in GitHub Issues for `KittyCAD/modeling-app`. See `dev-docs/agents/issue-tracker.md`.

### Domain docs

Multi-context layout using `GLOSSARY-MAP.md`, context glossaries, and ADRs. See `dev-docs/agents/domain.md`.
