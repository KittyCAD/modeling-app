---
name: author-area
description: Build, adapt, or review a Zoo Design Studio Workspace Area type, including scope, Plankton registration, responsive body design, and instance lifetime. Use for individual Areas, including design polish. Shared shell changes and Workspace preset selection are separate tasks.
---

# Author a Workspace Area

Read [Author an Area type](../../../docs/app/authoring-areas.md) for the registration and container-query examples. Follow the [Plankton design guidance](../design-with-plankton/SKILL.md) when changing contributions or resource ownership. For a visual adjustment, start with the existing Area body and preserve its binding.

## Choose the binding

Identify the task a user should be able to finish, the data it needs, and what should survive switching files. Choose the least context that supports that task. The Workspace where the Area first appears does not determine its scope.

| Data needed | Binding and example | What to verify |
| --- | --- | --- |
| Application or account | Global, like [API usage](../../../src/lib/apiAccount/registry/index.ts) | Works on Home and inside a project, where Home content props can be null. |
| One project | Project, like [Project Files](../../../src/lib/projectExplorer/registry/index.ts) | Uses the supplied opening. Works without an active Editor and follows file changes within that project. |
| One document | File, like [Markdown preview](../../../src/lib/markdown/registry/index.ts) | Use [defineEditorArea](../../../src/lib/editors/areas.ts) and an Editor matcher. Check a matching file and a nonmatching file. |

## Contribute through the owning feature

- Keep the body, styles, and tests under `src/lib/<concern>/`. Extend the default export of its `registry/index.ts` with a binding to [workspaceAreasFacet](../../../src/lib/workspaces/registry/contract.ts). Reuse the existing project-shell gate. For a new entrypoint, use `withProjectShellFeature` with a unique gate ID.
- Choose a stable type ID, a short label, and a recognizable rail icon. Saved layouts refer to the type ID. Each placed copy has its own node ID. Preserve both when polishing an existing type.
- Verify discovery through the Area picker before considering a default placement. Keep preset edits and shared host changes separate unless requested. If a type is missing, check installation, scope, classification, and availability in [areaChoices](../../../src/lib/workspaces/matching.ts).
- Keep buffers, undo, and saves with the Editor. Keep presentation state local to each copy. A File Area that needs a distinct bound surface per copy can set `independentSurface`. Check [WorkspaceHost](../../../src/lib/workspaces/WorkspaceHost.tsx) and the Code contribution before opting in.
- Capture the binding before async work. Cancel or ignore stale results. Release observers and presentation resources on React cleanup or the binding's `onDispose`. A disappearing Area must leave its project and shared buffer intact.

## Design the body

The host supplies the header, picker, collapse control, rails, and resize handles. Put instance actions in [AreaMenu](../../../src/lib/workspaces/AreaMenu.tsx) so they share the body's state. If a status companion is requested, follow [Activity](../../../src/lib/activity/registry/index.ts). Its value must work even when the body has never mounted.

Use CSS container queries on the space the body receives. Choose breakpoints where the task stops working. At the smallest size, preserve a useful summary or one safe action. At full width, cap reading measures or make productive use of the extra space. Preserve focus and edits across sizes. Follow the [appearance guide](../../../docs/design-system/appearance.md) for themes and focus indicators.

## Prove it in context

1. Place two copies side by side in a real browser. Make one narrow and one wide, then try a short row and an ultrawide view. Check keyboard access, hidden headers, both themes, and that each menu affects its own copy.
2. Collapse, reopen, change type, and switch Tabs during an operation. For a Project-only smoke test, replace the entire project URL query with `?workspace=project` so no file is selected.
3. Add focused coverage for the risk introduced. For registration changes, exercise a real Registry consumer and check provider withdrawal and restoration. For UI changes, include relevant loading, empty, read-only, and error states. Follow [repository verification guidance](../../../CONTRIBUTING.md#verifying-without-updating-results).
4. Tell reviewers where to find the Area, which binding it uses, what was checked, and what remains unverified. Include contrasting sizes for visual changes when available.
