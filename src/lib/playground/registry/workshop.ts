import type { ReadonlySignal } from '@preact/signals-core'
import {
  watchWorkshopModel,
  type WorkshopRendering,
} from '@src/lib/playground/registry/workshopModel'
import fsZds from '@src/lib/fs-zds'
import type { RouterRegistryService } from '@src/lib/navigation/registry/contract'
import { projectFilePathParts } from '@src/lib/pathUtils'
import { isPortalId } from '@src/lib/playground/agentProtocol'
import type {
  WorkshopProject,
  WorkshopProjects,
} from '@src/lib/playground/bridge'
import { keyboardProject } from '@src/lib/playground/workshopProject'
import type { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { openNewTab } from '@src/lib/workspaces/tabTransition'
import { projectWorkspaceHref } from '@src/lib/workspaces/tabs'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { CapabilityOf } from 'plankton'

const keyboardFolder = 'diy-macro-keyboard'

async function keyboardPath() {
  const documents = await fsZds.getPath('documents').catch(() => undefined)
  return (
    documents &&
    fsZds.resolve(
      documents,
      'zoo-design-studio-projects',
      keyboardFolder,
      keyboardProject.file
    )
  )
}

async function isKclFile(files: FileOperationsRegistryService, path: string) {
  const file = fsZds.basename(path)
  const folder = fsZds.dirname(path)
  if (
    !path ||
    fsZds.resolve(path) !== path ||
    !fsZds.basename(folder) ||
    !projectFilePathParts(file) ||
    fsZds.extname(file).toLowerCase() !== '.kcl'
  )
    return false
  try {
    return (
      (await files.stat(folder, { followSymlinks: false })).kind ===
        'directory' &&
      (await files.stat(path, { followSymlinks: false })).kind === 'file'
    )
  } catch {
    return false
  }
}

export function workshopProjects({
  root,
  isCurrent,
  storage,
  rendering,
  tabs,
  router,
  onOpen,
}: {
  root: string
  isCurrent: () => boolean
  rendering: WorkshopRendering
  storage: ReadonlySignal<FileOperationsRegistryService | undefined>
  tabs: ReadonlySignal<CapabilityOf<typeof workspaceTabsService> | undefined>
  router: ReadonlySignal<RouterRegistryService | undefined>
  onOpen: (tab: string, station?: string) => void
}): WorkshopProjects {
  const key = (station?: string) =>
    station
      ? `zoo.playground.station:${JSON.stringify([root, station])}`
      : `zoo.playground.workshop:${root}`
  const changed = () =>
    new Error('Return to the original Play project and try again.')
  let latest = 0
  let selected: WorkshopProject | undefined

  async function read(path: string, request: number, station?: string) {
    const files = storage.peek()
    const current = () =>
      request === latest && isCurrent() && storage.peek() === files
    async function available() {
      if (!files) return false
      if (station && station !== 'main') {
        const projects = fsZds.join(root, 'projects')
        if (path === fsZds.join(projects, station, 'main.kcl')) {
          const directory = await files
            .stat(projects, { followSymlinks: false })
            .catch(() => undefined)
          if (directory?.kind !== 'directory') return false
        }
      }
      return isKclFile(files, path)
    }
    if (!files || !current() || !(await available()) || !current()) return
    const folder = fsZds.dirname(path)
    const file = fsZds.basename(path)
    const keyboard =
      fsZds.basename(folder) === keyboardFolder &&
      file === keyboardProject.file &&
      path === (await keyboardPath())
    if (!current()) return
    const project: WorkshopProject = {
      title: keyboard ? keyboardProject.title : fsZds.basename(folder),
      file,
      keyboard,
      watch(report) {
        if (station) return () => {}
        return watchWorkshopModel(
          rendering,
          { root: folder, src: path, files },
          () => isCurrent() && selected === project && storage.peek() === files,
          report
        )
      },
      async open() {
        const store = tabs.peek()
        const navigation = router.peek()
        const tab = store?.activeId.peek()
        const active = () =>
          isCurrent() &&
          selected === project &&
          storage.peek() === files &&
          tabs.peek() === store &&
          router.peek() === navigation &&
          store?.activeId.peek() === tab
        if (!store || !tab || !navigation?.isReady.peek() || !active())
          return changed()
        if (!(await available()))
          return new Error('The selected KCL file is no longer available.')
        if (!active()) return changed()
        const href = projectWorkspaceHref(
          {
            scope: 'project',
            project: { kind: 'local', path: folder },
            file,
          },
          'design'
        )
        let opened = false
        try {
          await openNewTab(
            store,
            (to, options) => {
              if (!active()) return
              return navigation.navigate(to, {
                ...options,
                onCommit() {
                  opened = true
                  onOpen(tab, station)
                },
              })
            },
            href,
            { newWorkspaceTab: 'independent' }
          )
        } catch {
          return new Error('Could not open the KCL project in Design.')
        }
        if (!opened) return new Error('The KCL project did not open.')
      },
    }
    return project
  }

  return {
    async load(station) {
      const request = ++latest
      if (!isCurrent() || (station !== undefined && !isPortalId(station)))
        return
      let path: string | undefined
      try {
        path = localStorage.getItem(key(station)) ?? undefined
      } catch {
        // The Pinewater example is also available without persisted preferences.
      }
      let project = path ? await read(path, request, station) : undefined
      if (station && !path && request === latest && isCurrent()) {
        path =
          station === 'main'
            ? fsZds.join(root, 'main.kcl')
            : fsZds.join(root, 'projects', station, 'main.kcl')
        project = await read(path, request, station)
      }
      if (
        !station &&
        !path &&
        request === latest &&
        isCurrent() &&
        fsZds.basename(root) === 'Pinewater Lake'
      ) {
        path = await keyboardPath()
        if (path) project = await read(path, request)
      }
      if (request !== latest || !isCurrent()) return
      selected = project
      return project
    },
    async choose(station) {
      const request = ++latest
      if (station !== undefined && !isPortalId(station)) return changed()
      if (!isCurrent() || !window.electron?.open) return changed()
      try {
        const result = await window.electron.open({
          title: 'Choose a KCL project file',
          properties: ['openFile'],
          filters: [{ name: 'KCL files', extensions: ['kcl'] }],
        })
        if (result.canceled || request !== latest || !isCurrent()) return
        const path = result.filePaths[0]
        const project = path && (await read(path, request, station))
        if (request !== latest || !isCurrent()) return
        if (!project) return new Error('Choose an existing local KCL file.')
        localStorage.setItem(key(station), path)
        selected = project
        return project
      } catch {
        return new Error('Could not select or remember this KCL file.')
      }
    },
  }
}
