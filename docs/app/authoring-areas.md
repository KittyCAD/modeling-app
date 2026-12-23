# Author an Area type

An Area type supplies an interface that a user can place in a Workspace. Two instances of the same type can sit side by side at different sizes. Design each instance around the task it helps the user complete, the data it needs, and the space it gets.

## Try it with Codex

Use the repository skill [`$author-area`](../../.agents/skills/author-area/SKILL.md) from a checkout that includes the Workspace shell. Describe the task and the data the Area needs. For example, try this prompt.

> Use $author-area to build a Project Notes Area that reads README.md from the current project. Show a short preview in a narrow column and comfortable reading text at full width. Make it work before a file opens. Leave the default Workspaces unchanged.

With the project shell enabled, open a compatible Workspace and choose the new type from an Area header. Place a second copy beside it and resize just one. Check that both copies stay usable and that scrolling one leaves the other in place.

## Contribute the type from its feature

Keep the component and tests in `src/lib/<concern>/`. Add a binding to the feature's existing `registry/index.ts` export. The [application registry](architecture.md#package-code-by-concern) discovers that export. A new type should appear in the Area picker without an edit to the Workspace host or a default Layout.

Choose the narrowest binding that supplies the data.

| Scope | Use it for | Example |
| --- | --- | --- |
| Global | Account or application data | API usage |
| Project | The project's contents, even when no file is open | Project Files |
| File | An Editor and its classification | Markdown preview |

For example, a Project activity Area could register this way in a new feature.

```ts
import { contribute, type InputOf } from 'plankton'
import { ProjectActivity } from '@src/lib/projectActivity/ProjectActivity'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'

const activity = {
  id: 'activity.project',
  scope: 'project',
  label: 'Activity',
  icon: 'logs',
  Component: ProjectActivity,
} satisfies InputOf<typeof workspaceAreasFacet>

export default [contribute(workspaceAreasFacet, () => activity)]
```

- Choose a stable, unique type ID. Saved Layouts refer to it. Each placement has its own node ID, which stays with the Area when it moves.
- Supply a short label and an icon that works alone on a rail. A Workspace name needs no icon.
- For File Areas, use [defineEditorArea](../../src/lib/editors/README.md) and declare which Editors match. The [Markdown contribution](../../src/lib/markdown/registry/index.ts) shows how to bind a typed context.
- Keep contribution sources pure. Use a Plankton Factory for shared resources that need setup or cleanup. Inject fixed dependencies and observe changing providers. Read observations in `start`, an event handler, or a reactive component after publication.

## Offer an Area capability

Use an [Area capability](architecture.md#area-capabilities) when another feature needs to find an Area that can perform a task. Identify the resource in the request and check whether the current binding and permissions allow the action. A File Area can display a read-only document even when it cannot edit it.

### Handle file problems

Choose the parts your feature owns. A feature can report a problem, help resolve it, or do both.

- To report problems, contribute to [`diagnosticSources`](../../src/lib/editorProblems/registry/contract.ts). Read the supplied Editor Area group. Report ranges against the current text or a file path for a binary problem. Clear obsolete reports when the input changes. [Image](../../src/lib/image/registry/index.ts) reports both kinds and leaves repairs to other Areas.
- To appear in **Fix in**, implement [`ProblemFixer`](../../src/lib/editorProblems/registry/contract.ts) in the optional `fixer` field of a File or Project Area contribution. [Text Editor](../../src/lib/editors/registry/index.ts) uses `available` to check editability. Its `fix` handler uses the supplied group, ordered problems and cancellation signal. Check the captured document again if the view takes time to mount.
- For binary recovery, a Project Area can also supply `fixer.binary`. [Zookeeper](../../src/lib/zookeeper/registry/runtime.tsx) checks availability for the opening and appends a draft. A binary request carries one file problem. It has no cursor position.

Set `fixer.priority` for this task independently of the Area's display priority. Clicking the status bar counts chooses the highest available priority. Right-clicking opens the searchable **Fix in** menu. A header badge prefers its own Area when eligible and otherwise uses the same ranking. The [Workspace](../../src/lib/workspaces/useAreaReveal.ts) handles placement and file locks. Leave the shared badge and menu to the host.

Test the handoff with the target absent from the layout and with a copy locked to another file. Withdraw the preferred fixer while the file stays open. Check that a fallback can take over and that users can still read the problem after all fixers disappear.

### Offer a different task

Define the request with the feature that owns the operation. For example, [comparing saved revisions](architecture.md#how-project-revision-comparison-could-work) would need a project opening and two identified revisions. A Project Area could advertise support for that pair through a separate, optional handler. Keep revision selection and comparison rules in version control. Reuse Workspace placement and focus. Check the case where the project has history but no active Editor, and the case where a different history source supplies the same revision ID.

## Configure the same Area in different Workspaces

A Workspace preset can supply an `areas` map keyed by contribution ID. When present, its keys limit the picker to those contributions. Each entry can supply default `config` values. A saved placement overrides individual defaults. Read the resolved settings from `AreaPresentationContext` in React or the live `host.config` signal in a file binding. Keep the meaning of each setting in the Area that consumes it.

Use `shortcuts` to reveal neighboring Areas and `destination` to offer a Workspace switch. Workspace resolves the available targets and handles placement, focus and undo. A target can specify `preferBelow` to share a column when space permits. See [the Home preset](../../src/lib/workspaces/presets.ts) for an example. Test two placements with different settings and remove a target contribution while the Workspace stays open.

## Let the host draw the header

Let the host surface show through the body. A full-size wrapper with its own background can leave a visible seam where the header fades out, even with a theme utility like `bg-2`. Keep the wrapper transparent by default. For example, the Image Area draws a checkerboard within the image bounds and gives the floating controls their own surface. The space around the image stays transparent.

Render the body once. The host supplies the icon, type picker, collapse control, and rail. Put instance-specific controls in [AreaMenu](../../src/lib/workspaces/AreaMenu.tsx) alongside the body. The controls keep access to the component's state when the host displays them in the header.

```tsx
<>
  <AreaMenu>
    <button type="button" onClick={refresh}>Refresh</button>
  </AreaMenu>
  <ActivityBody entries={entries} />
</>
```

Keep the picker and collapse control reachable in a narrow column. For several actions, use one named menu like the [Project Files menu](../../src/lib/projectExplorer/FilesPane.tsx). Give icon buttons accessible names. Register application commands and shortcuts through the existing command and keymap facets.

## Design for the space inside the Area

**Every Area type should use CSS container queries.** A narrow column and an ultrawide canvas can share the same window. Query the body after the host has allocated space for its header. Pick breakpoints where this particular task becomes hard to use.

| Available space | Design question | Example for Project activity |
| --- | --- | --- |
| Tiny or very short | What single action or piece of information still helps? | One button fills the body and opens the activity list in a dialog. |
| Tall and narrow | Which details can wait until selection? | Stack entries and show details on demand. |
| Wide and shallow | What can fit without a second row of controls? | Show the latest entry and a link to history. |
| Comfortable | What does the user need for the main task? | Show a scrollable list with filters. |
| Ultrawide or full screen | Which content benefits from more space? | Put details beside the list and cap prose width. Let a scene or timeline use the full surface. |

Use a named container so nested components can have their own queries. The host must allocate both dimensions before you use size containment. For a width-only adaptation, use `inline-size` containment instead.

```css
.activity {
  container: activity / size;
  flex: 1 1 0;
  min-inline-size: 0;
  min-block-size: 0;
  overflow: auto;
}

.openActivity {
  display: block;
  inline-size: 100%;
  block-size: 100%;
  margin: 0;
}

.history {
  display: none;
}

@container activity (inline-size >= 16rem) and (block-size >= 9rem) {
  .openActivity { display: none; }
  .history { display: grid; }
}

@container activity (inline-size >= 60rem) and (block-size >= 18rem) {
  .history { grid-template-columns: minmax(16rem, 1fr) 2fr; }
  .details { max-inline-size: 70ch; }
}
```

Here `.openActivity` and `.history` are children of `.activity`. The history contains a list followed by `.details`. The query styles descendants. Put the container on the wrapper that receives the available space.

Keep the compact action useful and reversible. Opening a list is safe. Generating a token or deleting data on a single click is a poor fallback. Preserve selection, focus, and in-progress edits across breakpoints. Share the same data and subscriptions across presentations. Use a resize observer only for work that requires measured dimensions, such as resizing a canvas.

A tiny Area is still expanded. Leave collapse and rail selection to the host. Follow the [appearance guide](../design-system/appearance.md) for theme-independent colors and focus indicators.

## Keep ownership explicit

- Use the supplied opening or Editor. Capture that owner before starting asynchronous work. Cancel or ignore late results after the binding changes.
- Keep buffers, undo history, and persistence with the Editor. Keep selection, scroll position, and transient UI state with the presentation. Avoid global element IDs and module-level state shared by accident.
- Release subscriptions, observers, and presentation resources through their owner's cleanup. A React unmount can occur during a layout change. It must never close the project or discard the buffer.
- Handle loading, empty data, missing capabilities, read-only access, and errors within the available space. An empty result is different from a placement that has no Area type.

## Check the contribution

1. Mount two instances with different dimensions in the same window. Resize each across its breakpoints, including a short, wide shape. Check long labels, zoom, both themes, and keyboard access. Use a real browser for CSS layout.
2. Open the picker and menu near a Split boundary. Check that the menu acts on the intended instance and disappears when the type changes.
3. Collapse and reopen the Area. Change files during an operation. Check that the result reaches only the original owner and that document edits survive.
4. Test the contribution through the Registry. Withdraw and restore its provider while a consumer remains installed. Verify cleanup and recovery. Prefer component and integration coverage over a new end-to-end suite.
