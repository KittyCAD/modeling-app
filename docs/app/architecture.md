# Application architecture

Zoo Design Studio assembles features with [Plankton](../../packages/plankton/README.md). Features contribute commands, settings, editor modes, and other behavior through shared contracts. React renders those contributions; factories own the resources behind them. The browser and Electron shells use the same composition system, with different implementations for capabilities such as file access.

## Package code by concern

Keep each feature's domain code, components, and tests together under `src/lib/<concern>/`. Place its Plankton contracts, factories, and contributions under that concern's `registry/` directory. The app discovers the default export from `src/lib/<concern>/registry/index.ts` when it assembles the registry. The [Markdown extension](../../src/lib/markdown/registry/index.ts) follows this structure.

Put shared contracts with the concern that defines the capability. Consumers can import that contract directly. Use `src/registry/` for existing app-wide composition infrastructure. Move feature code from its legacy directories there into the feature's package when reworking it.

## The composition algebra

Plankton builds an application from a small set of types:

| Type | Purpose |
| --- | --- |
| `Facet<Input, Output>` | Combine an ordered collection of contributions into one value. The combiner must also handle an empty collection. |
| `Binding` | Contribute a value to a Facet through a source function. |
| `Factory<Exports>` | Create an instance with declared dependencies, exported values, and optional startup and cleanup. |
| `Signal<T>` | Observe a changing value. Reading `.value` in a reactive computation tracks that dependency. |

These combine as:

```ts
type Extension = Binding | Factory | readonly Extension[]
```

An array groups Extensions without creating another resource owner. A `Registry` installs them, exposes Facet outputs, and manages Factory instances. An application feature can export one Binding, an array, or a Factory according to what it needs.

### Contribute a value

A Facet defines how contributions combine. This example collects panel names:

```ts
import { signal } from '@preact/signals-core'
import { Facet, Registry, contribute } from 'plankton'

const panels = new Facet('panels', (names: readonly string[]) => names)
const title = signal('Outline')
const registry = new Registry()

await registry.configure([
  contribute(panels, () => 'Files'),
  contribute(panels, () => title.value),
])
registry.get(panels) // ['Files', 'Outline']

title.value = 'Search'
registry.get(panels) // ['Files', 'Search']
await registry.dispose()
```

The source callback can return a constant or read Signals. Changing `title` updates the output without reinstalling the contribution. `registry.observe(panels)` supplies a live Signal for consumers; `get` reads its value at that moment. Facet combiners and source callbacks must be pure: they calculate values without starting work or changing application state.

### Extend an application contract

Most features contribute to an existing Facet. For example, this declaration tells the editor system how to classify Markdown files:

```ts
import { contribute } from 'plankton'
import { editorLanguagesFacet } from '@src/lib/editors/registry/contract'

export const markdownLanguage = contribute(editorLanguagesFacet, () => ({
  id: 'markdown',
  matches: '.md',
  mediaType: 'text/markdown',
}))
```

Installing the Binding makes it available to the editor system. The declaration needs no Factory because it creates no instance or cleanup work. The full [Markdown extension](../../src/lib/markdown/registry/index.ts) also contributes syntax support, a computation, and a preview mode.

### Share a constructed dependency

Use a Factory when a feature creates state or resources, needs another Factory's exports, or owns replaceable contributions:

```ts
import { signal } from '@preact/signals-core'
import { factory } from 'plankton'

const documentModel = factory({
  create: () => ({ exports: { title: signal('Untitled') } }),
})

const outline = factory({
  dependencies: { document: documentModel },
  create: ({ document }) => ({
    items: [contribute(panels, () => document.title.value)],
  }),
})
```

This uses the `panels` Facet from the first example. Configuring `outline` creates `documentModel` first and passes its exports as `document`. Other Factories depending on that same Factory receive the same instance within the Registry. Removing one consumer keeps the model alive while another consumer still needs it.

## Consume contributions through contracts

The Markdown example contributes to `editorLanguagesFacet`, which the editor system uses to discover language descriptors from installed features. Both import the same token. A Contract groups these shared tokens under names, giving producers and consumers a common set of contribution points.

The [project libraries guide](../../src/lib/projectLibraries/README.md) shows how a built-in library type and a separate extension use the same contract to supply libraries and their operations to Home.

Facets can collect many contributions, as `panels` does above. A contract can also declare a Service when consumers need one implementation of a capability, such as file access. A Service is a specialized Facet that reports an absent provider, selects one provider, or reports a conflict. `service<T>(name)` declares the token and `provide(token, implementation)` supplies a provider. After configuration, `registry.required(token)` requires one provider; `registry.optional(token)` permits absence. Both report conflicts rather than choosing by registration order.

### Read live inputs after construction

A consumer can follow a contract's contributions as features are installed, removed, or replaced. This differs from the `outline` example, where construction depends on a particular Factory's instance:

- Declare a concrete Factory dependency when construction needs that instance's exports. Those exports are available inside `create`, and can themselves contain changing Signals.
- Observe a Facet or Service when the consumer must follow contributions being added, removed, or replaced. Creating an observation is allowed during `create`; reading its value must wait until the configuration is published.

The Registry makes a complete configuration visible after construction. This is publication. Waiting until then lets an observer read the assembled contributions, including Service providers, rather than an incomplete configuration.

The application's [input helpers](../../src/registry/inputs.ts) declare observations through the same Factory dependency map. Contracts export an `observations` Factory so consumers can name their live inputs. For example, this Factory reports theme changes:

```ts
import { effect } from '@preact/signals-core'
import { factory } from 'plankton'
import { observations } from '@src/registry/contracts/settings'

const reportTheme = factory({
  dependencies: { settings: observations },
  create: ({ settings }) => ({
    start: () => effect(() => {
      // Note: we still have work to do to clean up the settings system!
      const service = settings.settingsService.current.value
      if (!service) return
      console.info(service.current.value.app.theme.currentSignal.value)
    }),
  }),
})
```

`start` runs after publication, when the observation can be read. The effect handles an absent provider because live inputs can disappear. Its returned cleanup stops the effect when the Factory is removed. A lazy `computed` can also be created during construction, provided its first read happens after publication. This keeps graph construction separate from computations that depend on the assembled graph.

## Save files per user

Use the resources extension's [`personalStorage` Factory](../../src/lib/resources/registry/personal.ts) for data that belongs to the signed-in user on this device and should survive project changes. Each feature gets its own directory for each account and environment. For example, dismissing a popup in staging won’t dismiss it in production.

The [announcements extension](../../src/lib/announcements/registry/index.ts) uses this pattern to remember dismissals across restarts.

```ts
import { computed, effect } from '@preact/signals-core'
import { factory, provide } from 'plankton'
import { createDismissals } from '@src/lib/announcements/dismissals'
import { announcementDismissals } from '@src/lib/announcements/registry/contract'
import { personalStorage } from '@src/lib/resources/registry/personal'

export default factory({
  dependencies: { collection: personalStorage },
  create({ collection }) {
    const resources = collection('announcements')
    const current = computed(() => {
      const scope = resources.value
      return scope && createDismissals(scope)
    })
    return {
      items: [provide(announcementDismissals, current)],
      start: () => effect(() => current.value?.start()),
    }
  },
})
```

Choose a stable namespace for your feature. `collection('announcements')` returns a Signal whose value is `undefined` until the account, environment and file provider are available. When any of them changes, the computed value follows the new scope. An operation already in progress keeps the directory it started with.

The [dismissal logic](../../src/lib/announcements/dismissals.ts) uses [`parseResourceName`](../../src/lib/resources/directory.ts) to validate each `<announcement ID>.dismissed` filename. Dismissing a popup creates that file with `directory.create`. On the next launch, `directory.read` checks whether it exists. The feature uses `localStorage` only to migrate older dismissals.

## Send notifications

Extensions and plugins use [`notificationsService`](../../src/lib/notifications/registry/contract.ts) to report outcomes and progress. The [notification guide](../../src/lib/notifications/README.md) covers service lookup, message wording, and cancellation. Activity reads the shared history, so publishers can send notifications without mounting a view.

## Replacement and resource lifetime

Changing a source Signal changes a contributed value. Changing which Extensions are installed is a separate operation. `configure` replaces the Registry's roots; `replace` changes a mounted Factory's children while retaining its instance and dependencies. A `slot` is a Factory that owns replaceable children without other resources:

```ts
import { slot } from 'plankton'

const sidebar = slot([contribute(panels, () => 'Outline')], 'sidebar')
const shell = new Registry()
await shell.configure([sidebar])
await shell.replace(sidebar, [contribute(panels, () => 'Search')])
await shell.dispose()
```
### Plugins
Plugins build on these primitives. A plugin keeps metadata and enable/disable controls installed while a Slot contains its toggleable features. Disabling it removes those features and releases resources no longer needed elsewhere. The [application plugin helper](../../src/registry/createZdsPlugin.ts) adds ZDS settings and feature controls around Plankton's plugin support.

### Identity
Factories are shared by object identity, or by an explicit `key`. A retained Factory keeps its instance and captured dependencies. Replacing its children does not rerun `create`; changing its constructor dependencies requires removing and reacquiring it. A Binding's optional key instead identifies a contribution within its Facet. Precedence and declaration order determine which duplicate contribution key wins. Service conflicts remain errors.

### Acquisition & publication
The Registry creates dependencies before their consumers and publishes the resulting contributions together. If creation fails, it releases newly returned instances and keeps the previous configuration available. Code that allocates resources and throws before returning an instance must release those resources itself.

### Clean-up
After publication, removed instances finish cleanup before new instances start. Cleanup releases children before their owners and consumers before their dependencies. A Factory's startup cleanup runs before its `dispose` callback. Cleanup can be asynchronous; failures are collected while the remaining cleanup continues. A failure after publication does not restore the previous graph.

### Graph operations are async
Await `configure`, `replace`, and `dispose` before starting another graph mutation. Plankton rejects overlapping mutations; the [application host](../../src/lib/app.ts) queues application updates. React unmounting ends a Factory's lifetime only if its owner removes it from the graph.

See the [package guide](../../packages/plankton/README.md) for the full identity, startup, and failure contracts.

## Tabs, Workspaces and Areas

Navigation resolves a destination. A Tab holds its project opening until the Tab closes or changes projects. A pending save or Zookeeper turn can keep the opening alive after the last Tab closes. Returning to Home leaves other Tabs alone.

An Editor owns the working document and its capabilities. Text documents keep undo history. Binary documents retain their original bytes. Two Tabs showing the same file in one opening share that Editor. Each Tab keeps its own Workspace selection and live layout. A Workspace definition supplies matching rules and the initial layout.

An Area consumes the most specific context it needs. In a Project Tab with a selected file, Code uses the Editor, Project Files uses the containing Project, and Activity uses the signed-in account. Opening another file changes the Editor binding. Duplicating Modeling creates a second scene with its own actors and selection.

Arrange mode edits a draft of the current Workspace. Submit applies the draft and Cancel restores the previous arrangement. Undoing a layout change leaves the Editor's undo history alone.

An Area companion is a status bar item linked to a specific Area by its placement ID, type and scope. Moving the Area keeps that link. Removing the Area or changing its type removes the link in the same undo step. A companion can read its bound resource even when the Area is collapsed.

See [Workspace authoring](../../src/lib/workspaces/README.md) for placement and persistence rules and [Author an Area](authoring-areas.md) for the contribution contract.

### Area capabilities

An [Area capability](../../src/GLOSSARY.md#area-capability) tells another feature which task an Area type can handle. Scope determines what the Area binds to. Availability determines whether it can handle a particular request now. For example, Image can display an SVG, Text Editor can select a broken tag, and Zookeeper can draft a request for help.

Put the typed request and handler contract in the feature that defines the task. Expose the handler as an optional field on the [Area contributions](../../src/lib/workspaces/registry/contract.ts) whose scope supplies the required context. This lets the caller discover candidates before any Area mounts.

The feature chooses among eligible types or lets the user choose. The Workspace reveals a compatible placement or adds one. The chosen Area handles the request. A plugin still needs [permission to access the resources](../../src/dev-docs/adr/0002-personal-contributions-and-authority.md) involved.

#### How Fix in works

A [diagnostic source](../../src/lib/editorProblems/registry/contract.ts) reports problems for a document. The source can read a language server report, an [executor result](#execution-and-saving) or an image decode failure. An executor owns a computation. An [Editor capability](../../src/GLOSSARY.md#editor-capability) supplies document behavior independently of any view. Neither role determines which Area can help the user.

The status bar, Area headers and CodeMirror share [one diagnostic report per Editor Area group](../../src/lib/editorProblems/diagnostics.ts). The report combines sources, removes duplicates and orders problems by severity. CodeMirror can show backtrace hints without adding them to the counts.

[Recovery](../../src/lib/editorProblems/recovery.ts) ranks the current Workspace's Areas by the fixes they offer for the file. Text Editor handles editable source ranges. Zookeeper accepts both text and binary problems. For an imported file, recovery checks the source snapshot before asking Workspace to lock an Area to that file. A diagnostic stays visible when no fixer is available.

#### How project revision comparison could work

[Version history](../../src/lib/versionControl/registry/index.ts) already binds to a project opening. Its [history sources](../../src/lib/versionControl/registry/contract.ts) list saved revisions and supply destinations for opening them. They currently offer no comparison operation.

To compare versions, a user could choose a base revision and a second revision from the same history. Keep both identities tied to their history source and project opening. A Project Area could offer to show the changes for that pair without requiring a selected file. For example, one Area might list changed files while another could compare geometry when both revisions contain a model it supports.

Keep the comparison contract with version control. Let each Project Area declare which pairs it can compare. Decide how to present the choices independently of the priority rules for **Fix in**. If the project closes or the user changes the pair while data loads, discard the old result. If no Area can compare the pair, the user can still open each revision separately.

## Navigation

Consider `/project/123?file=part.kcl&settings=user#workspaces`. The Tab opens
project 123 and selects `part.kcl`. Settings opens over that file at the
Workspaces section. Closing Settings leaves the file selected.

Features request navigation through the [navigation service](../../src/lib/navigation/registry/contract.ts)
and read its [committed selection](../../src/lib/navigation/selection.ts).
Use the feature’s action when one exists, such as [`openSettings`](../../src/lib/settings/navigation.ts).
Leave browser reads and history writes to the navigation host.

Choose the Plankton contribution by what a link should do.

| Goal | Contribute to | Example |
| --- | --- | --- |
| Supply the context shared by a Tab’s Areas | [`tabScopeFacet`](../../src/lib/workspaces/registry/tabScopes.ts) | Project |
| Recognize a path for an existing scope | [`scopeAddressFacet`](../../src/lib/workspaces/registry/scopeAddresses.ts) | `/project/123` |
| Select a resource within that scope | [`navigationFacet`](../../src/lib/workspaces/registry/contract.ts) | `/?library=team` |
| Restore feature state when someone reopens a link | [`urlPersistenceFacet`](../../src/lib/navigation/registry/persistence.ts) | `?settings=user#workspaces` |
| Run an instruction once | [`launchFacet`](../../src/lib/navigation/registry/launch.ts) | `?cmd=set-layout&groupId=application` |

### Tab scopes and addresses

Workspaces supplies Global scope at `/`. Project Session supplies Project
scope. Its [local address](../../src/lib/projectSession/registry/localAddress.ts)
and [Cloud Projects’ address](../../src/lib/cloudProjects/registry/cloudAddress.ts)
both use the same Project scope token.

Use [`registerScope(scope, load)`](../../src/lib/workspaces/registry/tabScopes.ts)
to tell Navigation how to prepare a Tab. The loader receives the decoded
context, the selected URL and an abort signal. [Global](../../src/lib/workspaces/registry/loadGlobal.ts)
suspends the active project and refreshes Home. [Project](../../src/lib/projectSession/registry/loadProject.ts)
opens or resumes a session and selects a file, regardless of the address format.

Pass the signal through asynchronous work and check it before changing
selection. A newer visit or removal of the scope or address cancels the load.
Return `redirect(destination)` to send the visit elsewhere. Opening a dialog
over the current selection keeps the loaded scope.

To accept another bookmark for a project, register a unique path prefix
with that token. For example, this extension accepts `/example/demo` and
leaves the existing cloud address writer in charge of shared links.

```ts
contribute(scopeAddressFacet, () =>
  scopeAddress(projectScope, '/example', {
    read: (name) => name === 'demo' ? { type: 'cloud', projectId: demoId } : undefined,
  })
)
```

The reader receives one decoded segment. If you also supply a writer,
return an unescaped segment. Removing the scope disables its address formats.

### Resource selection within a scope

A Global Tab can open with no selection. [Manufacturing](../../src/lib/manufacturing/navigation.ts)
uses `globalNavigation('job', …)` to select a job even when its source
project is unavailable. The owner interprets the ID and chooses a default
Workspace. Use the same owner’s `publish` function to build links.
An empty or repeated ID reaches the owner as `null`. A link that selects
both a job and a library shows a conflict.

On a Project Tab, `?file=part.kcl` selects a file. The file can affect
[which layouts match](../../src/lib/workspaces/matching.ts). Switching
Workspaces or focusing an Area locked to another file keeps the Tab’s selection.

### Share feature state in a URL

Use an entry field for state that belongs to one visit. [Settings](../../src/lib/settings/navigation.ts)
shares the section and records in history whether the dialog opened inside Zoo. Changing
sections replaces the current visit. Back closes a dialog opened in the app.
Closing a pasted Settings link keeps the user in Zoo.

Use a signal field for a value that can change without navigating. For
example, this filter shares `?ui.issues=open` and defaults to all issues
when the field is absent, repeated or invalid.

```ts
contribute(urlPersistenceFacet, () => ({
  kind: 'field',
  owner: 'issues.filter',
  key: 'issues',
  publish: () => filter.value === 'open' ? 'open' : undefined,
  restore: (value) => {
    filter.value = value === 'open' ? 'open' : 'all'
  },
}))
```

Give each contribution a searchable `owner` name. A signal field with key
`issues` publishes `ui.issues`. An entry field uses its key verbatim, so
claiming `ui.issues` there would collide. Development builds check on startup
and when extensions change. The error names the parameter and both owners.
The [registry test](../../src/lib/navigation/registry/urlKeys.test.ts) also
checks the bundled extensions. Leave the Plankton binding unkeyed so a
binding override cannot hide a duplicate.

Publish data that anyone with the link may see.
Keep drafts and pending work with the feature.

### Handle a one-time instruction in a link

A link can carry both a command and a Zookeeper prompt. The shell claims
the command first. The next entry still carries the prompt for a conversation
pane to claim. Replacing the current entry at each step keeps Back from
replaying either instruction.

Register one stable descriptor and pass that same object to
[`useLaunchRequest`](../../src/lib/navigation/routeInputs.ts). Lower
`order` values run first. Keep matching and decoding free of side effects.

```ts
export const revealIssue = {
  keys: ['revealIssue'],
  order: 50,
  matches: (params) => params.has('revealIssue'),
  decode: (params) => params.get('revealIssue'),
} satisfies LaunchInstruction

export default contribute(launchFacet, () => revealIssue)
```

In the consumer, wait until the feature is ready. `consume()` returns
`false` if another consumer already claimed the instruction or the user
navigated away. Consume an empty value too, so the next instruction can run.

```ts
const launch = useLaunchRequest(revealIssue)
useEffect(() => {
  if (!ready || !launch) return
  if (launch.consume() && launch.request) reveal(launch.request)
}, [ready, launch, reveal])
```

During sign-in, the live entry keeps launch instructions out of the public
callback. When sign-in leaves the document, [Navigation](../../src/lib/navigation/signIn.ts)
saves the instructions in this tab’s session storage. Only the matching
return address can claim them, once. With storage disabled, sign-in still
opens the destination and skips the instruction.

### Browser history

The [browser boundary](../../src/lib/navigation/boundary.ts) reads the address at
startup. After that, explicit navigation pushes a visit and changes to the
current visit replace it. Back and Forward restore visits from history state.

The [link serializer](../../src/lib/navigation/visit.ts) leaves launch instructions
and private Tab and Workspace hints out of shared links. Two visits can share
a public URL and still restore different Workspaces. A copied link opens the
default Workspace for its selection.

## Execution and saving

An executor runs matching computations against captured document input and publishes typed results and errors. It is bound to an Editor independently of focus. Consumers can lease a shared executor for that document or deliberately create a separate one. Additional inputs, such as imported buffers, can contribute revisions that make a result stale or require another computation.

```mermaid
flowchart LR
    Code["Code edits"] --> Document["Shared document transactions"]
    Visual["Visual edits"] --> Document
    Document --> Capture["Captured execution input"]
    Capture --> Compute["Executor capabilities"]
    Compute --> Results["Results consumed by modes"]
    Document --> Save["Save captured text through file operations"]
```

Execution consumes working contents independently of saving. A project source snapshot can include unsaved imported buffers, with stored files supplying the remaining bytes. Consumers must preserve the relationship between a result and the input that produced it. Cancellation can stop superseded computation, but cannot undo commands already sent to an external engine; native adapters still need their own sequencing and cleanup.

Saving captures the document's source and contents, writes that snapshot, and records the successful checkpoint. Edits made during the write remain dirty. Views of the same Editor share that checkpoint. Save timing, storage access, execution, and persistence of collaboration history are separate responsibilities. See the [executor](../../src/lib/executors/README.md) and [save](../../src/lib/save/README.md) guides for their contracts.

A domain feature can bundle these contributions without becoming their owner. Markdown combines language support, parsing, and preview. A Modeling mode can combine KCL execution with scene controls; a drawing interface can consume derived drawing data. Visual tools should apply document transactions through the editor so other views and undo history observe the edit. Application shortcuts belong to registered commands and scoped keymap contributions, alongside the feature that supplies the action.

## Generated files in local projects

Store files that Zoo Design Studio generates for its own use and can recreate under `.zoo/` at the project root. For example, the project browser can show `.zoo/thumbnail.png` without adding a preview image alongside the user's models. Keep user-authored files and exports in the locations the user chose.

Use `PROJECT_ARTIFACTS_DIRECTORY` from [constants.ts](../../src/lib/constants.ts) to build the path. Create the directory on the first write. A new project may have no `.zoo/` directory, so readers should handle a missing file. If you move an existing file, check the new location first. The thumbnail reader still checks `thumbnail.png` at the root for older projects.

Keep storage details in the project's storage provider. Local projects store previews at `.zoo/thumbnail.png`. Cloud archives still use `thumbnail.png` at the archive root.
