import { selectionEntry } from '@src/lib/navigation/selection'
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
import { routerService } from '@src/lib/navigation/registry/contract'
import { wasmPromiseFacet } from '@src/registry/contracts/wasm'

const revealed = new WeakSet<Arrangement>()
const modelingArea = 'kcl.modeling'

export function prepareHomeModelReveal(
  registry: Registry,
  opening: OpenProjectSession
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
    selected?.tabId !== tab.id ||
    revealed.has(selected.arrangement)
  )
    return

  const { arrangement } = selected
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
    const wasm = registry.observe(wasmPromiseFacet).peek()
    const sources = registry.optional(projectSourcesService)
    const settings = registry.optional(kclExecutionSettingsService)
    if (
      !wasm ||
      !sources ||
      !settings ||
      !stillHere() ||
      revealed.has(arrangement)
    )
      return
    const instance = await wasm
    if (!stillHere() || revealed.has(arrangement)) return
    const root = opening.project.peek().contents.path
    const candidates = edits
      .filter((edit) => edit.path.endsWith('.kcl'))
      .map((edit) => ({
        ...edit,
        file: toProjectRelativePath(root, edit.path),
      }))
    const entrypoint = candidates.find((edit) => edit.file === tab.file)
    const ordered = entrypoint
      ? [entrypoint, ...candidates.filter((edit) => edit !== entrypoint)]
      : candidates

    let file: string | undefined
    for (const edit of ordered) {
      if (
        typeof edit.contents !== 'string' ||
        isKclEmptyOrOnlySettings(edit.contents, instance) ||
        !(await waitForFile(edit.file))
      )
        continue
      if (!stillHere() || revealed.has(arrangement)) return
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
    if (!file || !stillHere() || !available(file) || revealed.has(arrangement))
      return
    revealed.add(arrangement)

    const layout = arrangement.get()
    const placed = leaves(layout)
    const chat = placed.find((item) => item.areaId === 'ttc' && !item.collapsed)
    if (
      !chat ||
      arrangement.arranging.peek() ||
      arrangement.wasRemoved(modelingArea) ||
      placed.some((item) => item.areaId === modelingArea)
    )
      return

    if (file !== tab.file) {
      const href = new URL(tab.href, 'https://app.zoo.dev')
      href.searchParams.set('file', file)
      href.searchParams.delete('scope')
      href.searchParams.set('workspace', 'home.preview')
      await router.navigate(href.pathname + href.search, {
        replace: true,
        state: {
          ...selectionEntry(router.selection.peek()).state,
          ...workspaceTabHistory(tab.id),
        },
      })
      if (!stillHere()) return
    }
    const current = arrangement.get()
    if (current !== layout || arrangement.arranging.peek()) return
    arrangement.set(
      insertArea(
        current,
        chat.id,
        homeModelColumn(
          area(crypto.randomUUID(), 'file', modelingArea),
          (item) =>
            !arrangement.wasRemoved(item.areaId) &&
            !placed.some((placedItem) => placedItem.areaId === item.areaId)
        ),
        'right'
      )
    )
  }
  return (edits: readonly ProjectFileEdit[]) =>
    void reveal(edits).catch(reportRejection)
}
