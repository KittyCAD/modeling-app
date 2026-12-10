# Plankton from the bottom up <span class="plankton-slides-marker" aria-hidden="true"></span>

How extensions fit together to become Zoo Design Studio

![Mint pencil sketch of a copepod](plankton-cover.webp)

---

`plankton` is a library for composing applications from extensions. We made it to put extensibility at the core of Zoo Design Studio.

Think if it like if [CodeMirror](https://codemirror.net/)'s extension system were wired up with Signals.

First we'll go through how the core primitives interact, then we'll walk through the registry lifecycle, and we'll end with an example.

---
## The vocabulary

By the end of this first section I hope you can understand this paragraph:

A `Registry` is a dependency tree of `Extensions`. Extensions consist of `Bindings` and `Factories`, or nested extensions. Bindings are values published to the registry, and can either be extensible `Facets` or singleton `Services`. Factories are contributions with dependencies and lifecycles, which include `Slots` and `Plugins`.  Values are read from the registry by reference to a `Contract`, a typed object separating contributions' interface from their implementation. All values on a registry are inherently reactive thanks to first-class support for `Signals`.

---

## Registry

Give a Registry a list of extensions and it wires up their dependencies. Your app can then read the values they share and call the methods they expose.

You can replace the whole configuration, swap out part of it, or tear it all down.

![Circles are Bindings and squares are Factories. Factory D is acquired before Factory B, which depends on it.](plankton-registry-assembly.svg)

---

## What's an extension?

In `plankton`, the most basic extension is an empty array: `[]`. But an extension can be any of these:
- a **Binding**, which contributes to an extensible value
- a **Factory**, which has a lifecycle and can acquire resources and return a Subtree of extensions
- an array of extensions, which can itself contain arrays

First we'll talk about working with Bindings, then Factories.

---

## Bindings and Contracts

A Binding tells the Registry what to add.

- `contribute(facet, () => value)` adds one input to a Facet.
- `provide(service, implementation)` registers a provider for a Service.

**Contracts** export the Facets and Services that extensions share. The extension that contributes a panel and the view that calls `registry.observe(panels)` both import the same `panels` Facet.

In ZDS, look for contracts in `src/lib/<extension>/registry/contract.ts`.

---

## Facets

A Facet is just a typed reducer, an idea borrowed from [CodeMirror](https://marijnhaverbeke.nl/blog/facets.html). Its combiner decides what to do with the inputs, including an empty list.

This one returns the list of registered editor languages as-is.

```ts
editorLanguagesFacet: new Facet<
  EditorLanguage,
  readonly EditorLanguage[]
>('editors.languages', (inputs) => inputs),
```

When a contribution reads a Signal, the Facet output follows changes to that Signal. Use `registry.observe(facet)` to follow the output.

---

## Facet examples <span class="plankton-examples-marker plankton-facet-examples" aria-hidden="true"></span>

- [appHeaderItemsFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/appHeader.ts#L23)
- [appHeaderLeftItemsFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/appHeader.ts#L19)
- [authSessionExpiredListenersFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/auth.ts#L49)
- [codeEditorsExtensionFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/editors/registry/contract.ts#L235)
- [commandScopesFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/commands.ts#L314)
- [commandsFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/commands.ts#L319)
- [editorAutosavePoliciesFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/save/registry/contract.ts#L58)
- [editorCapabilityFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/editors/registry/contract.ts#L239)
- [editorLanguagesFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/editors/registry/contract.ts#L222)
- [editorOnSaveFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/save/registry/contract.ts#L54)
- [editorReadOnlyPoliciesFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/editors/registry/contract.ts#L218)
- [editorTabIndicatorsFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/editors/registry/contract.ts#L230)
- [editorViewsFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/editors/registry/contract.ts#L226)
- [engineSceneStreamClassNamesFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/engineScene.tsx#L93)
- [engineSceneStreamLayersFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/engineScene.tsx#L99)
- [engineSceneViewExtensionsFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/engineScene.tsx#L87)
- [executorCapabilityFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/executors/registry/contract.ts#L109)
- [fileOperationsMountsFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/fileOperations.ts#L81)
- [homeProjectEntriesFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/homeProjects.ts#L224)
- [homeProjectLoadingLibraryIdsFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/homeProjects.ts#L218)
- [homeProjectSettledLibraryIdsFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/homeProjects.ts#L212)
- [homeSidebarItemsFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/homeSidebar.ts#L18)
- [installed](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/projectSession/next/feature.ts#L89)
- [kclExecutionInputsFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/kcl/scene/executionSettingsContract.ts#L20)
- [keymapEventOwnersFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/keymap.ts#L716)
- [keymapFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/keymap.ts#L721)
- [layoutActionLibraryFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/layout/registry/contract.ts#L37)
- [layoutAreaLibraryFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/layout/registry/contract.ts#L33)
- [layoutContributionsFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/layout/registry/contract.ts#L51)
- [layoutPaneToolbarsFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/layout/registry/contract.ts#L41)
- [layoutUserFeatureTransformationsFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/layout/registry/contract.ts#L62)
- [modelingInteractionViewsFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/kcl/registry/contract.ts#L106)
- [modelingStatusItemsFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/kcl/registry/contract.ts#L110)
- [projectExplorerProjectBreadcrumbBadgesFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/projectExplorer.ts#L142)
- [projectExplorerProjectMenuItemsFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/projectExplorer.ts#L136)
- [projectExplorerRowContextMenuItemsFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/projectExplorer.ts#L148)
- [projectLibraryRealizationsFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/projectLibraries.ts#L508)
- [projectLibrarySettingDefaultPoliciesFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/projectLibraries.ts#L501)
- [projectLibrarySettingDefaultsFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/projectLibraries.ts#L497)
- [projectLibraryTypesFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/projectLibraries.ts#L493)
- [projectStorageProvidersFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/projectSession/storage.ts#L58)
- [settingsFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/settings.ts#L29)
- [statusBarGlobalItemsFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/statusBar.ts#L80)
- [statusBarLocalItemsFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/statusBar.ts#L86)
- [wasmPromiseFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/wasm.ts#L5)
- [zdsPluginActivationSettingsFacet](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/createZdsPlugin.ts#L45)

---

## Services

A Service is a Facet for a single provider. Here, `EditorsService` describes operations like opening and closing editors.

```ts
editorsService: service<EditorsService>('editors.service'),
```

If the provider is missing, `registry.optional(service)` returns `undefined` and `registry.required(service)` throws. Both throw if providers conflict.

---

## Service examples <span class="plankton-examples-marker" aria-hidden="true"></span>

- [authService](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/auth.ts#L42)
- [billingService](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/billing/registry/contract.ts#L19)
- [cloudStorageService](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/cloudProjects/registry/contract.ts#L7)
- [commandScopeService](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/commands.ts#L313)
- [commandSystemService](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/commands.ts#L318)
- [contextualCommandsService](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/commands.ts#L310)
- [editorNamingService](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/editors/registry/contract.ts#L217)
- [editorSaveService](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/save/registry/contract.ts#L62)
- [editorsService](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/editors/registry/contract.ts#L234)
- [engineConnectionService](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/engineConnection/registry/contract.ts#L9)
- [executorsService](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/executors/registry/contract.ts#L108)
- [fileOperationsService](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/fileOperations.ts#L74)
- [homeProjectActionsService](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/homeProjects.ts#L209)
- [interactionPerformanceService](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/interactionPerformance.ts#L10)
- [kclExecutionSettingsService](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/kcl/scene/executionSettingsContract.ts#L24)
- [keymapService](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/keymap.ts#L720)
- [layoutService](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/layout/registry/contract.ts#L32)
- [lspService](https://github.com/KittyCAD/modeling-app/blob/main/src/lang/lsp/registry/contract.ts#L31)
- [machineManagerService](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/machineManager.ts#L8)
- [markdownEditorService](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/markdownEditor.ts#L9)
- [modelingBehaviorService](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/kcl/registry/contract.ts#L103)
- [projectLibrariesService](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/projectLibraries.ts#L489)
- [projectLibraryRealizationsService](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/projectLibraries.ts#L490)
- [projectOperationsService](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/fileOperations.ts#L71)
- [projectSession](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/projectSession.ts#L83)
- [projectSessionService](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/projectSession/next/contract.ts#L81)
- [projectSettingsService](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/settings/registry/contract.ts#L11)
- [projectShellUpdates](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/projectSession/next/feature.ts#L27)
- [projectSourcesService](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/projectSession/next/contract.ts#L80)
- [routerService](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/router.ts#L29)
- [runtimeService](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/runtime.ts#L26)
- [rustContextService](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/rustContext/registry/contract.ts#L8)
- [settingsService](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/settings.ts#L28)
- [userFeaturesService](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/userFeatures.ts#L24)
- [viewportScreenshotService](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/viewportScreenshot.ts#L8)
- [zoodleService](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/zoodle.ts#L72)
- [zookeeperHomeService](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/zookeeper/registry/contract.ts#L42)
- [zookeeperQuickPromptService](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/zookeeper/registry/contract.ts#L47)

---

## Factories

A Factory acquires resources and can depend on other Factories. If a panel subscribes to document changes, its Factory can use `dispose` to unsubscribe when the instance is removed.

A Factory can return child extensions as a **Subtree**. The Registry can swap out that subtree while the owner stays mounted.

---

## Factory examples <span class="plankton-examples-marker plankton-factory-examples" aria-hidden="true"></span>

- [auth-extension](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/extensions/auth/index.ts#L41)
- [billing-extension](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/billing/registry/extension.ts#L14)
- [cloud-project-polling](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/cloudProjects/registry/polling.ts#L8)
- [cloud-project-session](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/cloudProjects/registry/session.ts#L13)
- [cloud-projects-library](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/cloudProjects/registry/library.ts#L106)
- [cloud-projects-storage](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/cloudProjects/registry/extension.ts#L12)
- [cloud-projects.next-session](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/cloudProjects/registry/nextSession.ts#L22)
- [commands-extension](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/extensions/commands/index.ts#L43)
- [createProjectSessionExtension](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/projectSession/registry/index.ts#L16)
- [cursor-blinking](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/cursorBlinking/registry/index.ts#L5)
- [debug](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/extensions/debug/index.ts#L72)
- [editors](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/editors/registry/index.ts#L63)
- [engine-connection-extension](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/engineConnection/registry/extension.ts#L12)
- [engine-scene-extension](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/extensions/engineScene/index.ts#L270)
- [execution-indicator.status-bar-item](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/extensions/engineScene/executionIndicator/index.ts#L12)
- [executors](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/executors/registry/index.ts#L17)
- [file-operations-extension](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/extensions/fileOperations/index.ts#L42)
- [getDesktopAppExtension](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/extensions/getDesktopApp/index.ts#L42)
- [home-projects.actions](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/extensions/homeProjects/index.ts#L89)
- [home-projects.view-models](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/extensions/homeProjects/index.ts#L443)
- [inputs](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/inputs.ts#L57)
- [interaction-performance](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/extensions/interactionPerformance/index.ts#L7)
- [kcl](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/kcl/registry/index.ts#L86)
- [kcl-camera-commands](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/kcl/registry/cameraCommands.ts#L24)
- [kcl.execution-settings](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/kcl/scene/executionSettingsRegistry.ts#L50)
- [keymap-extension](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/extensions/keymap/index.ts#L67)
- [layout-extension](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/layout/registry/extension.ts#L41)
- [lsp-extension](https://github.com/KittyCAD/modeling-app/blob/main/src/lang/lsp/registry/index.ts#L16)
- [machine-manager-extension](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/extensions/machineManager/index.ts#L4)
- [machineBehaviorExtension](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/kcl/registry/machineBehavior.ts#L25)
- [markdown](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/markdown/registry/index.ts#L37)
- [markdown-editor-extension](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/extensions/markdownEditor/index.ts#L184)
- [observe](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/inputs.ts#L12)
- [observeService](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/inputs.ts#L19)
- [project-explorer.import-in-current-file](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/extensions/projectExplorer/index.ts#L22)
- [project-explorer.reveal-in-file-explorer](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/extensions/projectExplorer/index.ts#L99)
- [project-libraries.configured-realizations](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/projectLibraries/registry/index.ts#L319)
- [project-libraries.directory-library-type](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/projectLibraries/registry/index.ts#L617)
- [project-libraries.service](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/projectLibraries/registry/service.ts#L11)
- [project-session-extension](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/extensions/projectSession/index.ts#L54)
- [project-session.storage-watcher](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/projectSession/registry/storageWatcher.ts#L7)
- [project-sources](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/projectSession/registry/sources.ts#L10)
- [renderCommands](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/kcl/registry/renderCommands.ts#L68)
- [replacements](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/projectSession/next/feature.ts#L32)
- [router-extension](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/extensions/router/index.ts#L158)
- [runtime-extension](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/extensions/runtime/index.ts#L50)
- [rust-context-extension](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/rustContext/registry/extension.ts#L20)
- [save](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/save/registry/index.ts#L42)
- [save.autosave](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/save/autosave/registry/index.ts#L14)
- [save.persistToFiles](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/save/persistToFiles/registry/index.ts#L7)
- [settings-extension](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/settings/registry/index.ts#L42)
- [slicer.left-toolbar.item](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/plugins/slicer/index.ts#L120)
- [toolbar-commands](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/extensions/commands/index.ts#L221)
- [user-features-extension](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/extensions/userFeatures/index.ts#L14)
- [wasm-extension](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/extensions/wasm/index.ts#L5)
- [withUserFeature](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/projectSession/next/feature.ts#L93)
- [zookeeper.credits-status-bar-item](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/zookeeper/registry/index.ts#L28)
- [zookeeper.runtime](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/zookeeper/registry/runtime.tsx#L780)

---

## Slots <span class="plankton-examples-marker" aria-hidden="true"></span>

**Slots** are just dumb Factories. Their job is to hold replaceable children.

- [activeWasmSlot](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/app.ts#L104)
- [appCommandsSlot](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/app.ts#L102)
- [appRegistryOverridesSlot](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/registry.ts#L20)
- [appViewportScreenshotSlot](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/app.ts#L103)
- [content](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/projectSession/next/feature.ts#L88)
- [engineSceneRuntimeExtensionsSlot](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/contracts/engineScene.tsx#L19)

---

## Plugins <span class="plankton-examples-marker" aria-hidden="true"></span>

**Plugins** use a controller Service to turn a Slot's contents on and off. The controller and plugin metadata stay available when the contents are off.

```typescript
const zookeeper = createZdsPlugin({
  id: 'zookeeper',
  title: 'Zookeeper',
  description: 'AI-assisted modeling conversation and project editing tools.',
  items: [zookeeperRuntimeRegistryItem, zookeeperCreditsStatusBarItem],
  defaultSetting: 'core',
})
```

- [code-editor](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/plugins/codeEditor/index.ts#L157)
- [command-bar](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/plugins/commandBar/index.ts#L24)
- [publish](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/plugins/publish/index.ts#L29)
- [slicer](https://github.com/KittyCAD/modeling-app/blob/main/src/registry/plugins/slicer/index.ts#L190)
- [zookeeper](https://github.com/KittyCAD/modeling-app/blob/main/src/lib/zookeeper/registry/index.ts#L55)

---

## "plugstentionregisters"

Finding the right language for these concepts has been hard 🫠.

While technically "extensions" and "plugins" are distinct concepts, it's fine to colloquially refer to all extensions as "plugins".

As we adopt `plankton` more completely in ZDS, plugins are likely to become far more common than always-on extensions.

---

## Registry lifecycle

What happens when you call `await registry.configure(extensions)`?

1. Prepare Bindings and create Factory instances, dependencies first. Reuse instances with the same identity and dependencies.
2. Publish the new configuration all at once. If setup fails, clean up the new instances and keep the previous configuration.
3. Clean up removed instances, then call `start` on new ones.

`replace(owner, items)` swaps out children while the owner stays mounted.

![Step 1. Factory D joins the tree before Factory B, which depends on it.](plankton-registry-assembly.svg)

---
## Thinking with `plankton`

Say you're adding a new feature. Start with what the feature needs to do.

- **Got something to register?** Start with a Binding. Use a Facet when several features can chip in, and a Service when you need one provider.
- **Got something to keep alive?** Use a Factory. If another Factory needs that exact resource in `create`, declare it as a dependency.
- **Could the value or provider change later?** Use the contract's `observations`. Read them in `start` or when a command actually runs.

The `$design-with-plankton` skill has the full checklist and examples from ZDS.

---
## How ZDS is changing

1. All "subsystems" are being converted to "Services"
2. Nearly all "values" are being converted to Facets
3. Its editor capabilities are being made extensible and generic over languages

---
## Compounding effects

Having *any* architecture is good, but why *this* architecture?

Because the more extensibility we thoughtfully pepper throughout the app, **the more user-defined extensions can augment ZDS**.

---

## Live sketch

<iframe src="https://examples.tldraw.com/persistence-key/full" title="Editable tldraw canvas" width="880" height="500"></iframe>

---

![[Screenshot 2026-12-10 at 6.49.50 AM.png]]

---
## What is ZDS now?

I think that ZDS is an app that provides self-extension primitives for visually editing and analyzing any text format.

It just so happens that the team that makes it also designs a full ecosystem of CAD tools for their own language.
