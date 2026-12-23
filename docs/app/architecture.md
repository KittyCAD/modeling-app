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

An Editor owns the text, undo history and document capabilities. Two Tabs showing the same file in one opening share that Editor. Each Tab keeps its own Workspace selection and live layout. A Workspace definition supplies matching rules and the initial layout.

An Area consumes the most specific context it needs. In a Project Tab with a selected file, Code uses the Editor, Project Files uses the containing Project, and Activity uses the signed-in account. Opening another file changes the Editor binding. Duplicating Modeling creates a second scene with its own actors and selection.

Arrange mode edits a draft of the current Workspace. Submit applies the draft and Cancel restores the previous arrangement. Undoing a layout change leaves the Editor's undo history alone.

An Area companion is a status bar item linked to a specific Area by its placement ID, type and scope. Moving the Area keeps that link. Removing the Area or changing its type removes the link in the same undo step. A companion can read its bound resource even when the Area is collapsed.

See [Workspace authoring](../../src/lib/workspaces/README.md) for placement and persistence rules and [Author an Area](authoring-areas.md) for the contribution contract.

### Tab scopes and addresses

A Tab scope supplies the context shared by its Areas. Workspaces contributes Global and Project Session contributes Project through `tabScopeFacet`. Changing a Workspace or focusing a locked Area leaves that context intact.

An address format contributes to `scopeAddressFacet` using the scope owner's token. Workspaces publishes `/`. Project Session publishes `/local/:path` and Cloud Projects publishes `/project/:id`. Both project formats select the existing Project scope. Files, versions and Settings remain query values.

For example, an extension can supply a read-only alias for a known cloud project. The loader receives the project ID and the committed visit publishes its canonical cloud address.

```ts
contribute(scopeAddressFacet, () =>
  scopeAddress(projectScope, '/example', {
    read: (name) => name === 'demo' ? { type: 'cloud', projectId: demoId } : undefined,
  })
)
```

The address reader receives one decoded segment. A writer returns an unescaped segment for contexts it owns. Prefixes must be unique. Removing the scope disables formats contributed against its token.

### Resource selection within a scope

The pathname selects a Tab scope. Within Global, `/?library=team` selects a library and `/?job=<id>` selects a Manufacturing job. Within Project, `?file=main.kcl` selects a file. Changing the Workspace keeps the Tab's resource. A locked Area can show a different file without changing that selection.

Register a global resource through `navigationFacet` using `globalNavigation`. Its owner supplies the query key, interprets the ID and chooses the initial Workspace. Use the same contribution to publish links. The shell refuses conflicting selections and never passes a repeated ID to the resource owner as a usable ID. Manufacturing keeps its address reader installed while the plugin is disabled so a job bookmark can explain why the job is unavailable.

The library browser and header read the selected Tab. The cloud catalog can inspect the requested library before the browser mounts. Old `/library/:id` bookmarks are converted on entry.

## Share feature state in a URL

A feature opts in by contributing to `urlPersistenceFacet` from
`src/lib/navigation/registry/persistence.ts`. For example, a feature with a
`Signal<'open' | 'all'>` can share a filter as `?ui.issues=open`.

```ts
contribute(urlPersistenceFacet, () => ({
  kind: 'field',
  key: 'issues',
  publish: () => filter.value === 'open' ? 'open' : undefined,
  restore: (value) => {
    filter.value = value === 'open' ? 'open' : 'all'
  },
}))
```

Choose a unique key and publish only public, shareable data. The boundary
reads the address at startup. Back and Forward restore a saved visit when
selection commits. An absent or repeated field arrives as `undefined`.
Signal changes replace the current entry without running a loader or adding a
Back step. Removing a contribution removes its field from the address.

Use an entry field when the value belongs to one navigation visit. For
example, `settingsPersistence` publishes `?settings=user#workspaces` over the
existing resource. Its history metadata lets Close return to the previous
visit. A pasted URL opens directly and closes in place.
The feature owns its section and the browser boundary owns history writes.
Changing sections replaces the same visit.

## Handle a one-time instruction in a link

Use `launchFacet` from `src/lib/navigation/registry/launch.ts` for an instruction
such as `?revealIssue=123`. Export one stable descriptor from the feature and
use that same object in its registration and consumer.

```ts
export const revealIssue = {
  keys: ['revealIssue'],
  order: 50,
  matches: (params) => params.has('revealIssue'),
  decode: (params) => params.get('revealIssue'),
} satisfies LaunchInstruction

export default contribute(launchFacet, () => revealIssue)
```

In the feature's mounted consumer, wait for the required state before claiming
the instruction. Keep matching and decoding pure. Only the consumer that
successfully claims the instruction should perform the action.

```ts
const launch = useLaunchRequest(revealIssue)
useEffect(() => {
  if (!ready || !launch) return
  if (launch.consume() && launch.request) reveal(launch.request)
}, [ready, launch, reveal])
```

Navigation omits all matched instructions from published links and history.
The lowest order runs first. Consuming it replaces the current entry and
leaves the next instruction available. This lets an import open its project
before Zookeeper receives a prompt. Commands dispatch from the shell. A
conversation pane only claims the prompt that prefills its input.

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
