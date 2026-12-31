# AGENTS.md (Repository)

## Scope

This file applies to all work in this repository. More-specific `AGENTS.md` files supplement it with guidance for their directories.

## Application code placement

- Package application code by concern under `src/lib/<concern>/`. Keep the concern's components and tests there, and put its Plankton entrypoint, contracts, factories, and contributions in `src/lib/<concern>/registry/`.
- Keep new feature code out of `src/registry/`. When reworking an existing feature there, move the feature code into its owning package. See [Application architecture](docs/app/architecture.md#package-code-by-concern).

## Code comments

- Use the [code-comments skill](.agents/skills/code-comments/SKILL.md) only when explicitly requested.

## Verification

For routine checks, use the verification commands in [CONTRIBUTING.md](CONTRIBUTING.md#verifying-without-updating-results). Use update commands when intentionally changing expected results, inspect the diff, then rerun verification.

## Personal plugins

A plugin granted access to proprietary model geometry can render and manipulate that geometry locally without gaining the ability to transmit it elsewhere.

For changes to plugin permissions, runtimes, UI or data access, trace where
plugin data can go and test the boundary. Include the [architecture diagram](src/dev-docs/adr/0002-personal-contributions-and-authority.md#keeping-design-data-local)
and this principle in the PR description. Distinguish what the change enforces
from what still needs verification.

## Pull requests

- Keep PR descriptions focused on information useful to reviewers: what changed, why, risks, and any non-obvious behavior or testing context. Do not add boilerplate validation sections listing routine tests, lints, or formatters; CI already reports those. Mention validation only when it adds specific, reviewer-relevant information.
- Open agent-created PRs as drafts and leave them in draft until the human who requested the work has self-reviewed them and marked them ready. At minimum, CI should be passing before the PR leaves draft.
- Do not modify CI configuration merely to make a feature or fix PR pass. Fix the implementation or tests instead. If the CI configuration itself is wrong, raise a separate issue and address it in a separate PR.
- When adding KCL programs, don't add any new kclVersion 1.0 code using `startSketchOn()`. Use kclVersion 3.0 with sketch blocks instead. Unless it's specifically testing an old version, all new KCL code should use the latest stable version.

## Agent skills

### Application architecture

Use [design-with-plankton](.agents/skills/design-with-plankton/SKILL.md) when introducing or substantially changing an application concern, a dependency between concerns, a shared capability, a Plankton contract, or resource ownership. Identify existing owners before implementation and apply the skill’s architectural review to the final diff. Routine component edits and isolated fixes that leave those boundaries intact can skip this review.

### Issue tracker

Issues and specs live in GitHub Issues for `KittyCAD/modeling-app`. See `dev-docs/agents/issue-tracker.md`.

### Domain docs

Multi-context layout using `GLOSSARY-MAP.md`, context glossaries, and ADRs. See `dev-docs/agents/domain.md`.
