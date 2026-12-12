import staticExtensions from 'virtual:static-contributions'
import { batch, computed, effect, untracked } from '@preact/signals-core'
import type { AuthService } from '../auth/contract.ts'
import { createAuthExtension } from '../auth/extension.ts'
import { zooEnvironment, zooIdentity } from '../auth/zoo.ts'
import '../auth/style.css'
import { contribute, factory } from '../core/architecture.ts'
import { openCloudProject } from '../cloud-libraries/project-files.ts'
import { createCloudLibrariesExtension } from '../cloud-libraries/extension.ts'
import { createRecentsExtension } from '../recents/extension.ts'
import type { Recents } from '../recents/model.ts'
import type { GlobalWorkspace } from '../layout/model.ts'
import { createCodeEditorExtension } from '../editors/extension.ts'
import { editorLanguageExtension } from '../editors/languages.ts'
import type { FileResource } from '../file-system/contract.ts'
import { createFileSystemExtension } from '../file-system/extension.ts'
import { createResourceWorkspaceExtension } from '../resource-workspaces/extension.ts'
import { createResourceNavigation } from '../resource-workspaces/navigation.ts'
import { createWorkspaceTabs } from '../resource-workspaces/tabs.ts'
import { createZookeeperExtension } from '../zookeeper/extension.ts'
import { createMarkdownExtension } from '../markdown/extension.ts'
import { kclEditorExtension } from '../kcl/editor.ts'
import { createModelingExtension } from '../modeling/extension.ts'
import { zooProjectExtension } from '../zoo-project/extension.ts'
import { createPluginRuntime } from '../core/plugin-runtime.ts'
import { createRegistry } from '../core/registry.ts'
import { createWorkspaceCatalog } from '../layout/catalog.ts'
import { createLayoutExtension } from '../layout/extension.ts'
import { createPinContexts, locateCloudBinding, signedInCloudAccount } from '../layout/pin-contexts.ts'
import { createResourceLayouts } from '../layout/resource-layouts.ts'
import { mountLayout } from '../layout/render.ts'
import '../layout/style.css'
import { createDemoControls } from '../plugins/demo/controller.ts'
import { workspace } from './contract.ts'
import type { createSettings } from '../settings/settings.ts'
import { createControlCommands, mountControlDialogs } from './control-dialogs.ts'
import { createExtensionApi } from './extension-api.ts'
import { createLeaveControl } from './header.ts'
import { createLayoutControls } from './layout-controls.ts'
import type { WorkspaceLayoutState } from './layout-state.ts'
import { homebase } from './homebase.ts'
import { mountWorkspace } from './shell.ts'

const signedOutWorkspace: GlobalWorkspace = {
  id: 'signed-out', name: 'Signed out', scope: 'global',
  root: {
    kind: 'split', id: 'signed-out-split', orientation: 'horizontal', ratio: .5,
    first: { kind: 'area', id: 'recent-resources', areaType: 'recent-resources' },
    second: { kind: 'area', id: 'sign-in', areaType: 'sign-in' },
  },
}

export function mount(host: HTMLElement, {
  leave,
  layout: layoutState,
  copyFullShareLink,
  auth,
  recents,
  settings,
}: {
  leave: () => void
  layout: WorkspaceLayoutState
  copyFullShareLink: () => Promise<void>
  auth: AuthService
  recents: Recents
  settings: ReturnType<typeof createSettings>
}) {
  function requiredOperations() {
    const operations = registry.read(workspace.fileOperationsService)
    if (!operations) throw new Error('File operations are unavailable.')
    return operations
  }
  function requiredFileSystem() {
    const filesystem = registry.read(workspace.fileSystemService)
    if (!filesystem) throw new Error('The file system is unavailable.')
    return filesystem
  }
  function openEditor(file: FileResource) {
    const buffers = registry.read(workspace.editorBuffers)
    if (!buffers) return Promise.reject(new Error('The editor buffer service is unavailable.'))
    return buffers.open(file)
  }
  const cloudAccount = () => signedInCloudAccount(auth, zooEnvironment)
  const resources = createResourceNavigation(() => ({
    files: registry.read(workspace.fileWorkspaces),
    folders: registry.read(workspace.folderWorkspaces),
  }), requiredOperations, recents, createResourceLayouts(cloudAccount), cloudAccount)
  const active = computed(() => resources.current.value
    ?? (auth.state.value.status === 'signed-in' ? undefined : signedOutWorkspace))
  const catalog = createWorkspaceCatalog(undefined, active, homebase, resources)
  let report: (error: unknown) => void = () => {}
  const api = createExtensionApi(settings)
  let controls: ReturnType<typeof mountControlDialogs> | undefined
  const runtime = createPluginRuntime(api, (id, factory) => {
    registry.replaceLive(id, factory)
  })
  const registry = createRegistry(workspace, [
    ...staticExtensions.map(({ activate }) => activate(api)),
    createControlCommands({
      togglePalette: () => controls?.togglePalette(),
      openSettings: () => controls?.openSettings(),
    }),
    createDemoControls(runtime),
    createLayoutExtension(catalog),
    createCloudLibrariesExtension(auth, resources.service),
    createWorkspaceTabs(resources, () => auth.state.value.status === 'signed-in'
      ? { workspace: catalog.global.value, alwaysVisible: true }
      : { workspace: signedOutWorkspace, alwaysVisible: false },
    requiredOperations, requiredFileSystem, (error) => report(error)),
    createFileSystemExtension(),
    editorLanguageExtension,
    kclEditorExtension,
    createCodeEditorExtension(auth, requiredOperations, () => ({
      languages: registry.observe(workspace.editorLanguages),
      capabilities: registry.observe(workspace.editorCapabilities),
      extensions: registry.observe(workspace.codeEditorExtensions),
      formatters: registry.observe(workspace.editorFormatters),
    }), (error) => report(error), () => {
      const instance = resources.current.value
      return instance?.scope === 'file' && instance.resource.kind === 'file' ? instance.resource : undefined
    }),
    createResourceWorkspaceExtension(resources, requiredOperations),
    zooProjectExtension,
    createModelingExtension(auth, openEditor, settings),
    createMarkdownExtension(openEditor, requiredOperations, resources.service),
    createZookeeperExtension(auth, requiredOperations),
    createRecentsExtension(recents, requiredFileSystem, resources.service, (error) => report(error), cloudAccount, async (entry, signal) => {
      const account = cloudAccount()
      if (account?.accountId !== entry.accountId || account.environment !== entry.environment) {
        throw new Error('Sign in with the Zoo account that opened this item.')
      }
      const project = await openCloudProject(auth, { id: entry.projectId, name: entry.path.length ? undefined : entry.name }, signal)
      const match = await locateCloudBinding(project, entry, requiredOperations(), signal)
      if (!match || (match.scope !== 'file' && match.scope !== 'folder')) throw new Error('This item is no longer in the project.')
      return match.resource
    }),
    factory({
      create: () => ({ exports: undefined, items: [contribute(workspace.identityProviders, zooIdentity)] }),
    }),
    createAuthExtension(auth, () => registry.read(workspace.identityProviders), (error) => report(error)),
    createLayoutControls(layoutState, copyFullShareLink),
    createLeaveControl(leave),
  ])

  const stopHomebase = effect(() => {
    if (auth.state.value.status === 'signed-in') catalog.openDefault()
    else untracked(() => batch(() => {
      resources.closeCloud()
      catalog.clearCloudPins()
    }))
  })
  const pins = createPinContexts(auth, zooEnvironment, requiredOperations)
  let unmountLayout: (() => void) | undefined
  let unmountShell: (() => void) | undefined
  try {
    const layout = registry.read(workspace.layout)
    if (!layout) throw new Error('The workspace has no layout')
    unmountShell = mountWorkspace(layout, registry, layoutState, settings)
    report = (error) => {
      layout.notice.textContent = error instanceof Error ? error.message : String(error)
      layout.notice.hidden = false
    }
    unmountLayout = mountLayout(
      layout.layoutHost, catalog, registry.observe(workspace.areaTypes), registry.observe(workspace.scopeKinds),
      { operations: requiredOperations, filesystem: requiredFileSystem, report }, pins,
    )
    controls = mountControlDialogs(layout.root, layout.notice, registry, settings)

    host.replaceChildren(layout.root)
    layout.header.querySelector('button')?.focus()
    return () => {
      stopHomebase()
      controls?.dispose()
      unmountLayout?.()
      pins.dispose()
      unmountShell?.()
      resources.dispose()
      runtime.cancelPending()
      auth.cancel()
      registry.dispose()
    }
  } catch (error) {
    stopHomebase()
    controls?.dispose()
    unmountLayout?.()
    pins.dispose()
    unmountShell?.()
    resources.dispose()
    registry.dispose()
    throw error
  }
}
