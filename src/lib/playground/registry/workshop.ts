import type { ReadonlySignal } from '@preact/signals-core'
import { isPrivateProjectPath } from '@src/lib/fileSystem/pathContainment'
import {
  watchWorkshopModel,
  type WorkshopRendering,
} from '@src/lib/playground/registry/workshopModel'
import fsZds from '@src/lib/fs-zds'
import type { RouterRegistryService } from '@src/lib/navigation/registry/contract'
import { projectFilePathParts } from '@src/lib/pathUtils'
import {
  isPortalId,
  isPortalProjectName,
} from '@src/lib/playground/agentProtocol'
import type {
  PortalProject,
  PortalProjects,
  WorkshopProject,
  WorkshopProjects,
} from '@src/lib/playground/bridge'
import { keyboardProject } from '@src/lib/playground/workshopProject'
import { isRecord } from '@src/lib/utils'
import type { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { openNewTab } from '@src/lib/workspaces/tabTransition'
import { projectWorkspaceHref } from '@src/lib/workspaces/tabs'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { CapabilityOf } from 'plankton'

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

type Link = { folder: string; workspace: PortalProject['workspace'] }

async function portalWorkspace(
  files: FileOperationsRegistryService,
  folder: string
) {
  const kind = (path: string) =>
    files.stat(path, { followSymlinks: false }).then(
      (entry) => entry.kind,
      () => undefined
    )
  if (
    (await kind(folder)) !== 'directory' ||
    !(await files.canReadWrite(folder).catch(() => false))
  )
    return
  const play = fsZds.join(folder, 'play')
  if (
    (await kind(play)) === 'directory' &&
    (await kind(fsZds.join(play, 'game.ts'))) === 'file'
  )
    return 'playground'
  if ((await kind(fsZds.join(folder, 'main.kcl'))) === 'file') return 'design'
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
  const projects = fsZds.join(root, 'projects')
  const keyboardPath = fsZds.join(
    projects,
    'diy-macro-keyboard',
    keyboardProject.file
  )
  const key = (station?: string) =>
    station
      ? `zoo.playground.station:${JSON.stringify([root, station])}`
      : `zoo.playground.workshop:${root}`
  const changed = () =>
    new Error('Return to the original Play project and try again.')
  let latest = 0
  let selected: WorkshopProject | undefined

  async function openProject(
    folder: string,
    file: string | undefined,
    station: string | undefined,
    current: () => boolean,
    available: () => Promise<boolean>
  ) {
    const store = tabs.peek()
    const navigation = router.peek()
    const tab = store?.activeId.peek()
    const active = () =>
      isCurrent() &&
      current() &&
      tabs.peek() === store &&
      router.peek() === navigation &&
      store?.activeId.peek() === tab
    if (!store || !tab || !navigation?.isReady.peek() || !active())
      return changed()
    if (!(await available()))
      return new Error('The selected project is no longer available.')
    if (!active()) return changed()
    const href = projectWorkspaceHref(
      {
        scope: 'project',
        project: { kind: 'local', path: folder },
        ...(file ? { file } : { projectOnly: true }),
      },
      file ? 'design' : 'playground'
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
      return new Error('Could not open the selected project.')
    }
    if (!opened) return new Error('The selected project did not open.')
  }

  async function read(path: string, request: number, station?: string) {
    const files = storage.peek()
    const folder = fsZds.dirname(path)
    const current = () =>
      request === latest && isCurrent() && storage.peek() === files
    async function available() {
      if (!files) return false
      if (fsZds.dirname(folder) === projects) {
        const directory = await files
          .stat(projects, { followSymlinks: false })
          .catch(() => undefined)
        if (directory?.kind !== 'directory') return false
      }
      return isKclFile(files, path)
    }
    if (!files || !current() || !(await available()) || !current()) return
    const file = fsZds.basename(path)
    const keyboard = path === keyboardPath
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
      open: () =>
        openProject(
          folder,
          file,
          station,
          () => selected === project && storage.peek() === files,
          available
        ),
    }
    return project
  }

  const portalKey = (id: string) =>
    `zoo.playground.portal:${JSON.stringify([root, id])}`
  const validFolder = (folder: unknown): folder is string =>
    typeof folder === 'string' &&
    !!fsZds.basename(folder) &&
    fsZds.resolve(folder) === folder &&
    fsZds.relative(root, folder) !== '' &&
    !folder.startsWith('\\\\') &&
    !isPrivateProjectPath(folder)
  // A revision can name a sibling, but only an explicit Open may probe it.
  const parent = fsZds.dirname(fsZds.resolve(root))
  const suggestions = new Map<string, string>()
  function readLink(id: string): Link | undefined {
    if (!isPortalId(id) || !isCurrent()) return
    try {
      const data: unknown = JSON.parse(
        localStorage.getItem(portalKey(id)) ?? 'null'
      )
      if (
        isRecord(data) &&
        validFolder(data.folder) &&
        (data.workspace === 'playground' || data.workspace === 'design')
      )
        return { folder: data.folder, workspace: data.workspace }
      const name = suggestions.get(id)
      if (!name || (isRecord(data) && data.skipped === name)) return
      const folder = fsZds.join(parent, name)
      if (validFolder(folder) && fsZds.dirname(folder) === parent)
        return { folder, workspace: 'playground' }
    } catch {
      // An invalid preference can be replaced from the picker.
    }
  }

  // The UI gets display data. Only this hub can save a selection from its picker.
  const links = new WeakMap<PortalProject, Link>()
  function describe(link: Link) {
    const project = {
      title: fsZds.basename(link.folder),
      workspace: link.workspace,
    }
    links.set(project, link)
    return project
  }
  let portalRequest = 0
  const portals: PortalProjects = {
    load(id, suggested) {
      if (!isPortalId(id) || !isCurrent()) return
      if (isPortalProjectName(suggested)) suggestions.set(id, suggested)
      else suggestions.delete(id)
      const link = readLink(id)
      return link && describe(link)
    },
    async choose() {
      const request = ++portalRequest
      const files = storage.peek()
      const current = () =>
        request === portalRequest && isCurrent() && storage.peek() === files
      if (!files || !current() || !window.electron?.open) return changed()
      try {
        const result = await window.electron.open({
          title: 'Choose a Zoo project folder',
          properties: ['openDirectory'],
        })
        if (result.canceled || !current()) return
        const folder = result.filePaths[0]
        const workspace =
          validFolder(folder) && (await portalWorkspace(files, folder))
        if (!current()) return
        if (!workspace)
          return new Error(
            'Choose a different writable project folder containing play/game.ts or main.kcl.'
          )
        return describe({ folder, workspace })
      } catch {
        return new Error('Could not select the project folder.')
      }
    },
    save(id, project, suggested) {
      if (!isPortalId(id) || !isCurrent()) return changed()
      const link = project && links.get(project)
      if (project && !link) return changed()
      ++portalRequest
      try {
        if (link) localStorage.setItem(portalKey(id), JSON.stringify(link))
        else if (isPortalProjectName(suggested))
          localStorage.setItem(
            portalKey(id),
            JSON.stringify({ skipped: suggested })
          )
        else localStorage.removeItem(portalKey(id))
      } catch {
        return new Error('Could not save the portal link on this device.')
      }
    },
    async open(id, project, signal) {
      const request = ++portalRequest
      const files = storage.peek()
      const link = links.get(project)
      const relinked = () =>
        new Error(
          'The portal link changed. Reopen the portal to check its destination.'
        )
      if (!files || !isCurrent() || signal?.aborted) return changed()
      if (!link) return relinked()
      const { folder, workspace } = link
      const matches = () => {
        const now = readLink(id)
        return now?.folder === folder && now.workspace === workspace
      }
      const result = await openProject(
        folder,
        workspace === 'design' ? 'main.kcl' : undefined,
        id,
        () =>
          !signal?.aborted &&
          request === portalRequest &&
          storage.peek() === files &&
          matches(),
        async () => (await portalWorkspace(files, folder)) === workspace
      )
      if (result && isCurrent() && !matches()) return relinked()
      return result
    },
  }

  return {
    portals,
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
      if (!path) {
        path = !station
          ? keyboardPath
          : station === 'main'
            ? fsZds.join(root, 'main.kcl')
            : fsZds.join(projects, station, 'main.kcl')
      }
      const project = await read(path, request, station)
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
