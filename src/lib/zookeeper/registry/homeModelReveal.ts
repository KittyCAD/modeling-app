import { effect } from '@preact/signals-core'
import { projectRouteFile } from '@src/lib/projectSession/next/routeEditor'
import type { Registry } from 'plankton'
import { isKclEmptyOrOnlySettings } from '@src/lang/wasm'
import { snapshotHasModelGeometry } from '@src/lib/kcl/execution/runtime'
import { kclExecutionSettingsService } from '@src/lib/kcl/scene/executionSettingsContract'
import { toProjectRelativePath } from '@src/lib/paths'
import {
  projectSourcesService,
  type OpenProjectSession,
} from '@src/lib/projectSession/next/contract'
import type { ProjectFileEdit } from '@src/lib/projectSession/projectOperations'
import { reportRejection } from '@src/lib/trap'
import { leaves, type Arrangement } from '@src/lib/workspaces/layout'
import { insertArea } from '@src/lib/workspaces/layoutEdits'
import { area, homeModelColumn } from '@src/lib/workspaces/presets'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import {
  isHomePreview,
  selectedTab,
  workspaceTabHistory,
} from '@src/lib/workspaces/tabs'
import { routerService } from '@src/registry/contracts/router'
import { wasmPromiseFacet } from '@src/registry/contracts/wasm'

interface Preview {
  pending: Promise<void>
  part?: { requestId: string; file: string; viewer: string } | null
}
const previews = new WeakMap<Arrangement, Preview>()
const modelingArea = 'kcl.modeling'

export function prepareHomeModelReveal(
  registry: Registry,
  opening: OpenProjectSession,
  requestId: string
) {
  const tabs = registry.optional(workspaceTabsService)
  const router = registry.optional(routerService)
  if (!tabs || !router) return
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
  const preview: Preview = previews.get(arrangement) ?? {
    pending: Promise.resolve(),
  }
  previews.set(arrangement, preview)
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

  const reveal = async (edits: readonly ProjectFileEdit[]) => {
    const active = selectedTab(tabs)
    if (
      !active ||
      active.scope === 'global' ||
      active.opening !== opening ||
      !isHomePreview(active)
    )
      return
    const part = preview.part
    if (part === null) return
    if (part && (part.requestId !== requestId || active.file !== part.file))
      return
    if (!part && active.file !== tab.file) return
    const unchanged = () =>
      stillHere() &&
      selectedTab(tabs) === active &&
      !arrangement.arranging.peek()
    const layout = arrangement.get()
    const placed = leaves(layout)
    const chat = placed.find((item) => item.areaId === 'ttc' && !item.collapsed)
    const viewerArea = placed.find((item) => item.areaId === modelingArea)
    if (
      !chat ||
      arrangement.wasRemoved(modelingArea) ||
      (part
        ? viewerArea?.id !== part.viewer || viewerArea.collapsed
        : viewerArea)
    )
      return
    const wasm = registry.observe(wasmPromiseFacet).peek()
    const sources = registry.optional(projectSourcesService)
    const settings = registry.optional(kclExecutionSettingsService)
    if (!wasm || !sources || !settings || !unchanged()) return
    const instance = await wasm
    if (!unchanged()) return
    const root = opening.project.peek().contents.path
    const candidates = edits
      .filter((edit) => edit.path.endsWith('.kcl'))
      .map((edit) => ({
        ...edit,
        file: toProjectRelativePath(root, edit.path),
      }))
    const entry = projectRouteFile(
      { kind: 'entrypoint' },
      opening.project.peek()
    )
    if (!entry || entry instanceof Error) return
    const entrypoint = candidates.find((edit) => edit.file === entry.relative)
    if (part && !entrypoint) return
    if (!part && active.file && active.file !== entry.relative) return
    const ordered = entrypoint
      ? [
          entrypoint,
          ...candidates.filter((edit) => !part && edit !== entrypoint),
        ]
      : candidates

    let file: string | undefined
    for (const edit of ordered) {
      if (
        typeof edit.contents !== 'string' ||
        isKclEmptyOrOnlySettings(edit.contents, instance) ||
        !(await waitForFile(edit.file))
      )
        continue
      if (!unchanged()) return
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
        file = edit.file
        break
      }
    }
    if (!file || !unchanged() || !available(file)) return

    if (arrangement.get() !== layout) return
    if (file !== (active.file ?? entry.relative)) {
      const href = new URL(active.href, 'https://app.zoo.dev')
      href.searchParams.set('file', file)
      href.searchParams.delete('scope')
      href.searchParams.set('workspace', 'home.preview')
      await router.navigate(href.pathname + href.search, {
        replace: true,
        state: {
          ...router.location.peek().state,
          ...workspaceTabHistory(tab.id),
        },
      })
      if (!stillHere()) return
      if (part) {
        preview.part = null
        return
      }
    }
    const current = arrangement.get()
    if (current !== layout || arrangement.arranging.peek()) return
    const viewer = crypto.randomUUID()
    preview.part = file === entry.relative ? null : { requestId, file, viewer }
    arrangement.set(
      insertArea(
        current,
        chat.id,
        homeModelColumn(
          area(viewer, 'file', modelingArea),
          (item) =>
            !arrangement.wasRemoved(item.areaId) &&
            !placed.some((placedItem) => placedItem.areaId === item.areaId)
        ),
        'right'
      )
    )
  }
  return (edits: readonly ProjectFileEdit[]) => {
    // Separate tool results can arrive while the first navigation is still pending.
    preview.pending = preview.pending
      .then(() => reveal(edits))
      .catch(reportRejection)
    return preview.pending
  }
}
