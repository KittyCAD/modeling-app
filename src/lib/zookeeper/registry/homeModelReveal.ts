import { effect, type ReadonlySignal } from '@preact/signals-core'
import { projectRouteFile } from '@src/lib/projectSession/next/routeEditor'
import type { Registry } from 'plankton'
import { isKclEmptyOrOnlySettings } from '@src/lang/wasm'
import { snapshotHasModelGeometry } from '@src/lib/kcl/execution/runtime'
import { kclExecutionSettingsService } from '@src/lib/kcl/scene/executionSettingsContract'
import { toProjectRelativePath } from '@src/lib/paths'
import {
  projectSourcesService,
  projectSessionService,
  type OpenProjectSession,
} from '@src/lib/projectSession/next/contract'
import type { ProjectFileEdit } from '@src/lib/projectSession/projectOperations'
import { reportRejection } from '@src/lib/trap'
import { leaves, type Arrangement } from '@src/lib/workspaces/layout'
import { insertArea, removeArea } from '@src/lib/workspaces/layoutEdits'
import {
  area,
  homeModelColumn,
  newProjectHome,
} from '@src/lib/workspaces/presets'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { isHomePreview, selectedTab } from '@src/lib/workspaces/tabs'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import {
  editorsService,
  type EditorAreaGroup,
} from '@src/lib/editors/registry/contract'
import { loadProjectEditor } from '@src/lib/editors/loadProjectEditor'
import { wasmPromiseFacet } from '@src/registry/contracts/wasm'

interface Preview {
  pending: Promise<void>
  viewer?: string
  view?: EditorAreaGroup
  requestId: string
  finished?: boolean
  watching?: boolean
}
const previews = new WeakMap<Arrangement, Preview>()
const modelingArea = 'kcl.modeling'

export function prepareHomeModelReveal(
  registry: Registry,
  opening: OpenProjectSession,
  requestId: string,
  busy: ReadonlySignal<boolean>
) {
  const tabs = registry.optional(workspaceTabsService)
  const editors = registry.optional(editorsService)
  const files = registry.optional(fileOperationsService)
  if (!tabs || !editors || !files) return
  const tab = selectedTab(tabs)
  const selected = tabs.selection.peek()
  if (
    !tab ||
    tab.scope === 'global' ||
    tab.opening !== opening ||
    !isHomePreview(tab) ||
    selected?.tabId !== tab.id
  )
    return

  const { arrangement } = selected
  let preview: Preview = previews.get(arrangement) ?? {
    pending: Promise.resolve(),
    requestId,
  }
  if (preview.requestId !== requestId || preview.finished) return

  const stillHere = () =>
    !opening.signal.aborted &&
    tabs.activeId.peek() === tab.id &&
    tabs.selection.peek()?.arrangement === arrangement

  const available = (file: string) => {
    const resolved = projectRouteFile(
      { kind: 'file', path: file },
      opening.project.value
    )
    return resolved !== undefined && !(resolved instanceof Error)
  }

  const waitForFile = async (file: string) => {
    if (available(file)) return true
    // A cloud write can arrive before the mounted project's file tree refreshes.
    const { promise, resolve } = Promise.withResolvers<boolean>()
    const stop = effect(() => {
      if (
        tabs.activeId.value !== tab.id ||
        tabs.selection.value?.arrangement !== arrangement
      )
        resolve(false)
      else if (available(file)) resolve(true)
    })
    const onClose = () => resolve(false)
    opening.signal.addEventListener('abort', onClose, { once: true })
    const timeout = setTimeout(onClose, 30_000)
    try {
      return await promise
    } finally {
      clearTimeout(timeout)
      stop()
      opening.signal.removeEventListener('abort', onClose)
    }
  }

  const currentViewer = () =>
    leaves(arrangement.get()).find(
      (item) => item.id === preview.viewer && item.areaId === modelingArea
    )
  const mayUpdate = () => {
    if (
      !stillHere() ||
      arrangement.arranging.peek() ||
      arrangement.wasRemoved(modelingArea)
    )
      return false
    if (!preview.viewer) return true
    const viewer = currentViewer()
    return (
      viewer &&
      !viewer.collapsed &&
      arrangement.fileLocks.get(opening, viewer.id, modelingArea)?.view ===
        preview.view
    )
  }
  const show = async (path: string) => {
    const editor = await loadProjectEditor(
      path,
      editors,
      () => registry.optional(projectSessionService),
      () => files,
      { signal: opening.signal, reuseExisting: true }
    )
    if (editor instanceof Error || !mayUpdate()) return
    const layout = arrangement.get()
    const placed = leaves(layout)
    const chat = placed.find((item) => item.areaId === 'ttc' && !item.collapsed)
    if (!chat) return
    const view =
      editors
        .areaGroupsForProject(opening)
        .find((group) => group.editor === editor) ??
      editors.createAreaGroup(editor)
    if (view instanceof Error || !mayUpdate()) return
    const existing = currentViewer()
    const viewer = existing ?? area(crypto.randomUUID(), 'file', modelingArea)
    preview.viewer = viewer.id
    preview.view = view
    arrangement.fileLocks.lock(viewer, opening, view)
    if (!existing) {
      const column = placed.some((item) => item.areaId === modelingArea)
        ? viewer
        : homeModelColumn(
            viewer,
            (item) =>
              !arrangement.wasRemoved(item.areaId) &&
              !placed.some((other) => other.areaId === item.areaId)
          )
      arrangement.set(insertArea(layout, chat.id, column, 'right'))
    }
  }

  const reveal = async (edits: readonly ProjectFileEdit[]) => {
    if (!mayUpdate()) return
    const wasm = registry.observe(wasmPromiseFacet).peek()
    const sources = registry.optional(projectSourcesService)
    const settings = registry.optional(kclExecutionSettingsService)
    if (!wasm || !sources || !settings) return
    const instance = await wasm
    if (!mayUpdate()) return
    const root = opening.project.peek().contents.path
    const candidates = edits
      .filter((edit) => edit.path.endsWith('.kcl'))
      .map((edit) => ({
        ...edit,
        file: toProjectRelativePath(root, edit.path),
      }))
    for (const edit of candidates.reverse()) {
      if (
        typeof edit.contents !== 'string' ||
        isKclEmptyOrOnlySettings(edit.contents, instance) ||
        !(await waitForFile(edit.file))
      )
        continue
      if (!mayUpdate()) return
      const snapshot = await sources.capture({
        document: { src: edit.path, contents: edit.contents },
        unnamedPath: edit.file,
        signal: opening.signal,
      })
      if (
        !(snapshot instanceof Error) &&
        (await snapshotHasModelGeometry(
          snapshot,
          wasm,
          settings.configuration.peek(),
          opening.signal
        ))
      ) {
        if (mayUpdate() && available(edit.file)) await show(edit.path)
        return
      }
    }
  }
  const finish = async () => {
    if (!mayUpdate()) return
    const entry = projectRouteFile(
      { kind: 'entrypoint' },
      opening.project.peek()
    )
    if (
      entry &&
      !(entry instanceof Error) &&
      preview.view?.editor.src.peek() !== entry.path
    ) {
      const loaded = editors
        .areaGroupsForProject(opening)
        .find((group) => group.editor.src.peek() === entry.path)
      const contents =
        loaded?.editor.contents.peek() ??
        new TextDecoder().decode(await files.readFile(entry.path))
      await reveal([{ path: entry.path, contents }])
    }
    const active = selectedTab(tabs)
    const viewer = currentViewer()
    if (
      !viewer ||
      !mayUpdate() ||
      !active ||
      active.scope === 'global' ||
      active.opening !== opening
    )
      return
    const layout = arrangement.get()
    const path = preview.view?.editor.src.peek()
    const selected =
      active.file ===
      toProjectRelativePath(opening.project.peek().contents.path, path ?? '')
    const duplicate = leaves(layout).some((item) => {
      if (
        item.id === viewer.id ||
        item.areaId !== modelingArea ||
        item.collapsed
      )
        return false
      const lock = arrangement.fileLocks.get(opening, item.id, item.areaId)
      return lock ? lock.view.editor.src.peek() === path : selected
    })
    if (duplicate) arrangement.set(removeArea(layout, viewer.id))
    else if (selected) arrangement.fileLocks.unlock(viewer.id)
  }
  return (edits: readonly ProjectFileEdit[]): Promise<void> | undefined => {
    if (preview.finished || !stillHere()) return
    const queued = previews.get(arrangement)
    // Several local writes can be prepared before the first one commits.
    if (queued) {
      if (queued.requestId !== requestId || queued.finished) return
      preview = queued
    }
    previews.set(arrangement, preview)
    preview.pending = preview.pending
      .then(() => reveal(edits))
      .catch(reportRejection)
    if (!preview.watching) {
      preview.watching = true
      const dispose = () => {
        stop()
        opening.signal.removeEventListener('abort', dispose)
      }
      const stop = busy.subscribe((running) => {
        if (running || preview.finished) return
        preview.finished = true
        preview.pending = preview.pending
          .then(finish)
          .catch(reportRejection)
          .finally(() => {
            dispose()
            if (previews.get(arrangement) === preview)
              previews.delete(arrangement)
          })
      })
      opening.signal.addEventListener('abort', dispose, { once: true })
    }
    return preview.pending
  }
}

// Cloud saves may only announce a revision. The mounted project can catch up
// after the final response, so check the actual entry editor when it does.
export function watchCloudHomeModel(
  registry: Registry,
  opening: OpenProjectSession,
  busy: ReadonlySignal<boolean>
) {
  if (!opening.project.peek().storage) return
  const tabs = registry.optional(workspaceTabsService)
  const sources = registry.optional(projectSourcesService)
  if (!tabs || !sources) return
  return effect(() => {
    const selected = tabs.selection.value
    if (
      !selected ||
      selected.workspace !== newProjectHome ||
      busy.value ||
      opening.signal.aborted
    )
      return
    const { arrangement } = selected
    if (
      arrangement.arranging.value ||
      arrangement.wasRemoved(modelingArea) ||
      leaves(arrangement.get()).some((item) => item.areaId === modelingArea)
    )
      return
    void sources.revision.value
    void opening.project.value
    const timer = setTimeout(() => {
      if (
        busy.peek() ||
        previews.has(arrangement) ||
        tabs.selection.peek()?.arrangement !== arrangement
      )
        return
      void prepareHomeModelReveal(registry, opening, 'cloud-entry', busy)?.([])
    }, 100)
    return () => clearTimeout(timer)
  })
}
