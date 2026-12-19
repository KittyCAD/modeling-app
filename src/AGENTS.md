# AGENTS.md (TypeScript app)

## Scope

This file applies to TypeScript and React development under `src/`. It supplements the repo root `AGENTS.md`, `CONTRIBUTING.md`, and `eslint.config.mjs`. A series of guiding development principles are available in `PRINCIPLES.md`.

## Project overview

`src/` contains the main Zoo Design Studio application, including:
- React UI components and layout areas
- XState machines for app workflows
- KCL parsing, AST editing, execution helpers, and editor integrations
- Electron main/preload entry points and browser runtime code
- Vitest unit and integration tests

## Dev environment tips

- Use `@src/*` imports for app code. Relative imports are mostly reserved for CSS modules and intentionally local plugin/extension code where lint rules allow it.
- The app expects the Rust/Wasm bundle to exist for many integration paths. Use `npm run build:wasm` before tests that execute KCL.
- If TypeScript starts failing on missing or stale generated Rust/Wasm bindings, especially after merging main or Rust-side stdlib changes, rerun `npm run build:wasm:dev`. That rebuilds the local Wasm package and refreshes generated bindings used by the TypeScript app.
- Some integration and e2e flows require `VITE_ZOO_API_TOKEN` in `.env.development.local`. If a test needs the token and it is not available, ask before running it.
- For Playwright scene click debugging, `scene.makeMouseHelpers(..., { debugLabel: 'name' })` draws a labeled marker at the resolved stream coordinate without pausing the test. `debugLabel` is the marker switch; there is no separate `debug` flag for mouse helpers. Use `enablePause: true` only when an interactive pause is useful, and ask the user before adding it because `page.pause()` blocks automated runs. When asking someone to collect a click coordinate during a pause, explicitly tell them to run `enableMousePositionLogs()` in the browser console first. A useful offer is: "I can add a labeled click coordinate marker in this test and enable a pause so you can see the exact resolved click point when the test runs."

## Review-friendly edits

- Keep diffs small and intentional. Do not reformat or refactor unrelated code while making a targeted change.
- Do not run `npm run organize-imports` unless the task is specifically about organizing imports.
- Preserve deliberate test import ordering. Some tests call `vi.mock(...)` before importing the component under test because the mocked modules have import-time side effects.
- Prefer local, boring fixes over new abstractions. Add helpers only when they remove real duplication or match an existing local pattern.
- When a feature spans KCL language or standard-library changes and point-and-click wiring, prefer separate, reviewable PRs. Put KCL behavior and its tests in the prerequisite PR, then stack the app integration and workflow tests on top. Link the PRs and state their review order.

## Point-and-click modeling tools

- Keep AST codemods synchronous. Resolve geometry-dependent information through engine queries before invoking the codemod, and pass the resolved inputs to it.
- Put reusable engine queries and communication utilities in `src/lib/engineConnection/`.
- Use Face API references for geometry selection in new and extended tools. Preserve existing legacy edit compatibility where the tool already supports it.
- Test both creating operations and editing them from the feature tree. Verify that an edit preserves selections, arguments outside the edit, and user-authored expressions.

## Documentation

- For every application change, check [KittyCAD/documentation](https://github.com/KittyCAD/documentation) for affected user-facing documentation and update it as needed, including workflows, settings, examples, screenshots, and links. Use a local checkout when available.
- Read that repository's `AGENTS.md` before editing. Some documentation is generated or mirrored; update its authoritative upstream source rather than the downstream copy.

## Reviewing code

- Check whether any new keyboard handler bypasses registered commands and the keymap extension. Application shortcuts must use command and keymap facet contributions; direct handlers are for intrinsic widget interactions. Check focus routing, availability, cleanup, and user remapping. See the [Modeling camera contributions](lib/kcl/registry/cameraCommands.ts) and their [regression tests](lib/kcl/registry/cameraCommands.spec.ts).

- Treat KCL, engine behavior, generated artifacts, selections, constraints, and API changes as compatibility-sensitive. Ask whether old KCL, samples, or customer-like projects could now produce different geometry, no geometry, or subtly wrong geometry. Breaking changes need versioning, migration behavior, a feature flag, or clear rollout notes.
- Treat project loading, filesystem state, cloud/local storage, editor state, Zookeeper, and app/project context as data-integrity risks. Look for one clear source of truth, synchronization rules, and coverage for reloads, large projects, nested files, project switching, web, and desktop.
- Check async ownership where state changes, not just where work starts. Background jobs, websocket callbacks, Zookeeper runs, queues, and handoffs must not create stale state.
- For sketch, constraint, region, solver/frontend, and point-and-click changes, simple happy-path sketches are not enough. Look for validation on arcs, tangent constraints, partially constrained sketches and hidden support geometry.
- Review Zookeeper changes as file-editing and state-sync changes, not just chat UI. Verify current project/file context, actual writes, stale context handling, reconnect behavior, nested or missing files, cloud/local projects, large directories, stuck states, and usage/billing stops.
- Require whole-flow validation for user-critical paths such as sign-in, billing, onboarding, install/update, import/export, project creation, and share links. Unit tests are not enough when failures depend on deployed URLs, external services, packaged artifacts, or production-like environments.
- Ask whether failures are loud, recoverable, and observable. Silent no-ops, data loss, wrong-project edits, stale renders, stuck usage, broken onboarding, and wrong geometry need clear errors or safe stops plus enough logging or reporting to debug.
- Increase scrutiny under deadline pressure or for hot paths. Ask about feature flags, staged rollout, rollback paths, and whether the exact demo, workshop, enterprise, or release workflow has been tested.

After reviewing, tell the human what should be smoke tested and whether the PR's tests cover the risk. Prefer regression tests that encode the bug over tests that only prove the new implementation works once. A useful test would have failed before the fix.

## Theme-independent appearance

- Prefer semantic utilities such as `bg-2`, `text-2`, `b-4`, and `outline-color-4` over raw neutral palette classes and repeated light/dark pairs. Opacity and variants work normally: `hover:bg-3/60`, `b-4/50`.
- Reuse a documented role first. When a repeated UI role is missing, extend the shared role definitions before adding component-specific light/dark choices. Background, foreground, and border levels are separate scales.
- Keep raw palette choices in theme definitions, syntax palettes, and deliberate data/geometry visualization. Explain exceptional component uses with a local lint suppression.
- `border-2` remains a width utility. Use `b-*` for border color and `outline-color-*` for outline color.
- See [the appearance guide](../docs/design-system/appearance.md) for role selection guidance and migration scope. Migrate touched components incrementally.

## Code style

- Check formatting, types, and lints with `make verify`. Use `make format` to apply Biome and Rust formatting changes.
- Keep TypeScript types understandable and maintainable. Prefer explicit interfaces, straightforward unions, and local type guards over clever conditional types, heavy generics, or type-level plumbing.
- Use type-only imports for types (`import type { Foo } ...`) because ESLint enforces `@typescript-eslint/consistent-type-imports`.
- Use `isArray()` from `@src/lib/utils`, and any other helpful utils instead of reinventing your own.
- Avoid ad hoc path string handling with `split('/')` or `join('/')`; use existing path utilities or platform APIs.
- Do not use `TOML.parse` or `TOML.stringify` directly. Use the settings/test utility wrappers that preserve app-specific behavior.
- Avoid non-ASCII characters in comments and user-facing strings unless the file already uses them or the product text requires them.

## Error handling

- Import error helpers from `@src/lib/trap`.
- Use `isErr(value)` when you only need to narrow an `Error | T` value.
- Use `err(value)` only when it is useful to log the error to the console; `err` logs as a side effect.
- Use `trap(value)` at UI or machine boundaries when the error should be logged and surfaced to the user with a toast.
- Prefer returning `Error | T` or rejecting with an `Error` over throwing in production code. Tests may throw for clear assertion failures.
- For intentionally fire-and-forget promises, use `.catch(reportRejection)` or an existing local error-reporting pattern so `no-floating-promises` stays meaningful.

## React and state

- Follow existing component structure and Tailwind conventions in nearby files.
- Keep rendered UI text concise and product-specific. Do not add explanatory UI copy for internal implementation details.
- Explain disabled actions when the user needs to understand a blocker or know what to do next. For example, show why a project is read-only, what geometry to select, which mode to leave, or why a running model blocks camera controls. Short, user-initiated actions can rely on the immediate feedback from the flow. For example, refreshing the project list briefly disables Refresh, shows progress, and re-enables the button. Keep the relevant control or area marked busy while it is actually loading. Reuse existing help and derive shared explanations from the state that blocks the actions.
- Use stable selectors or extracted selector functions for `useSelector` when a selector is reused or would create noisy rerenders.
- Keep XState event, state, and context changes close to the owning machine. Avoid threading machine internals through unrelated components.
- When a component depends on import-time browser or desktop globals, mock those modules before importing the component in tests.

## Keyboard shortcuts

- Implement application shortcuts as registered commands with keymap facet contributions. Add a keymap context when availability depends on focus, mode, or interaction state.
- Route editor commands to the focused editor view through explicit dependencies.
- Before adding a keyboard handler, inspect the existing keymap extension and reuse its dispatch and customization mechanisms.
- Reserve direct keyboard handlers for intrinsic widget interactions, such as arrow-key navigation, Escape dismissal, and text editing. Do not use them to implement application shortcuts.
- Cover focus routing, command availability, and user remapping when adding shortcuts.
- See the [Modeling camera contributions](src/lib/kcl/registry/cameraCommands.ts) for command, scope, and keymap registration, and the [focus adapter](src/lib/kcl/modeling/cameraCommands.ts) for targeting a view.

## Tests

- Vitest picks the suite from the filename: `*.test.ts(x)` is unit (`npm run test:unit`); `*.spec.ts(x)` is integration (`npm run test:integration`).
- Unit tests must not import or need `wasm-lib`. Check this boundary in a clean checkout without built Wasm; preserve existing local build artifacts.
- Verify browser snapshots with `npm run test:snapshots:verify`. Update expected snapshots only for intentional UI changes, inspect the diff, then verify again.
- Prefer targeted Vitest runs while iterating, for example `npm run test:unit -- src/path/to/file.test.ts`.
- Use property-based testing with `fast-check` for unit-testable logic with many possible permutations.
- Component tests should prefer user-visible queries (`screen.getByRole`, `screen.getByText`) when practical. `data-testid` is fine for controls or generated content without a stable accessible label.
- Keep mocks narrow and reset state in `beforeEach` or `afterEach` when tests touch localStorage, timers, singleton modules, or machine actors.
- When adding API-driven UI, check whether live responses can disrupt existing Playwright flows. Use a narrow mock where needed, such as the empty announcement feed in [the shared Playwright setup](../e2e/playwright/lib/appSetup.ts). Provide explicit API responses in tests that exercise the new UI.
- For e2e tests (Playwright), prefer writing a `@web`-tagged test unless it is specifically covering `@desktop` functionality.
- Include the `@browsers` tag on `@web` tests that are regression tests to be run against all supported browsers.

## Common verification

For a typical `src/` change, prefer the smallest useful checks first:

```sh
make verify
npm run test:unit -- src/path/to/file.test.ts
```

Before a broad PR, run all tests including web e2e (headless):

```sh
make verify
make test
```
