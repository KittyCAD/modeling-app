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
import { report } from '@src/lib/trap'
import { homeModelPreview } from '@src/lib/workspaces/homeModelPreview'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { editorsService } from '@src/lib/editors/registry/contract'
import { loadProjectEditor } from '@src/lib/editors/loadProjectEditor'
import { wasmPromiseFacet } from '@src/registry/contracts/wasm'

/** One attached Home presentation. A new request supersedes the old one
 * even when queued prompts keep the controller busy across turns. */
export function createHomeModelReveal(
  registry: Registry,
  opening: OpenProjectSession,
  lifetime: AbortSignal
) {
  const signal = AbortSignal.any([opening.signal, lifetime])
  let turn: ReturnType<typeof createTurn>
  function prepare(requestId: string, busy: ReadonlySignal<boolean>) {
    if (signal.aborted) return
    if (turn?.requestId !== requestId || !turn.current()) {
      turn?.cancel()
      turn = createTurn(registry, opening, signal, requestId, busy)
    }
    return turn?.enqueue
  }

  function watchPreview(busy: ReadonlySignal<boolean>) {
    const cloud = opening.project.peek().storage?.type === 'cloud'
    const tabs = registry.optional(workspaceTabsService)
    const sources = registry.optional(projectSourcesService)
    if (!tabs || !sources) return
    return effect(() => {
      if (signal.aborted || busy.value) return
      const target = homeModelPreview(tabs, opening)
      if (!target?.canRestore()) return
      if (cloud) {
        void sources.revision.value
        void opening.project.value
      } else if (turn?.willRestore() || !target.path()) {
        // A failed edit can prepare a turn without ever enqueuing a preview.
        // In that case the earlier presentation still needs recovery.
        return
      }
      // A cloud revision can arrive while the first entrypoint read is
      // pending. Serialize the retry behind it instead of dropping it.
      const timer = setTimeout(() => {
        if (signal.aborted || busy.peek() || !target.canRestore()) return
        if (!turn?.current()) prepare('restore-entry', busy)
        void turn?.restore()
      }, 100)
      return () => clearTimeout(timer)
    })
  }

  return { prepare, watchPreview }
}

function createTurn(
  registry: Registry,
  opening: OpenProjectSession,
  lifetime: AbortSignal,
  requestId: string,
  busy: ReadonlySignal<boolean>
) {
  const tabs = registry.optional(workspaceTabsService)
  const editors = registry.optional(editorsService)
  const files = registry.optional(fileOperationsService)
  const target = tabs && homeModelPreview(tabs, opening)
  if (!target || !editors || !files) return
  const controller = new AbortController()
  const signal = AbortSignal.any([lifetime, controller.signal])
  const current = () => !signal.aborted && target.current()
  const mayUpdate = () => !signal.aborted && target.available()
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
      if (!current()) resolve(false)
      else if (available(file)) resolve(true)
    })
    const onClose = () => resolve(false)
    signal.addEventListener('abort', onClose, { once: true })
    const timeout = setTimeout(onClose, 30_000)
    try {
      return await promise
    } finally {
      clearTimeout(timeout)
      stop()
      signal.removeEventListener('abort', onClose)
    }
  }

  const show = async (path: string) => {
    const editor = await loadProjectEditor(
      path,
      editors,
      () => registry.optional(projectSessionService),
      () => files,
      { signal, owner: opening, reuseExisting: true }
    )
    if (!mayUpdate()) return
    if (editor instanceof Error) return reportFailure(editor)
    const view =
      editors
        .areaGroupsForProject(opening)
        .find((group) => group.editor === editor) ??
      editors.createAreaGroup(editor)
    if (!mayUpdate()) return
    if (view instanceof Error) return reportFailure(view)
    target.show(view)
  }

  const reportFailure = (error: unknown) => {
    if (current()) report(`Home model preview failed: ${String(error)}`)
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
        signal,
      })
      if (
        !(snapshot instanceof Error) &&
        (await snapshotHasModelGeometry(
          snapshot,
          wasm,
          settings.configuration.peek(),
          signal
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
    if (!entry || entry instanceof Error) return
    if (target.path() !== entry.path) {
      const loaded = editors
        .areaGroupsForProject(opening)
        .find((group) => group.editor.src.peek() === entry.path)
      const contents =
        loaded?.editor.contents.peek() ??
        new TextDecoder().decode(await files.readFile(entry.path))
      await reveal([{ path: entry.path, contents }])
    }
    // A cloud part can be the selected file while the assembly is still
    // syncing. Keep the preview lock until the assembly actually arrives.
    if (
      opening.project.peek().storage?.type === 'cloud' &&
      target.path() !== entry.path
    )
      return
    if (mayUpdate()) target.finish()
  }

  let pending = Promise.resolve()
  let phase: 'prepared' | 'following' | 'finishing' = 'prepared'
  const restore = () => {
    pending = pending
      .then(() => {
        if (!busy.peek() && current()) return finish()
      })
      .catch(reportFailure)
    return pending
  }
  const enqueue = (edits: readonly ProjectFileEdit[]) => {
    if (!current() || phase === 'finishing') return
    pending = pending.then(() => reveal(edits)).catch(reportFailure)
    if (phase === 'prepared') {
      phase = 'following'
      const stop = busy.subscribe((running) => {
        if (running) {
          if (phase === 'finishing') controller.abort()
          return
        }
        phase = 'finishing'
        void restore().then(() => {
          stop()
          signal.removeEventListener('abort', stop)
        })
      })
      signal.addEventListener('abort', stop, { once: true })
    }
    return pending
  }
  return {
    requestId,
    current,
    willRestore: () => current() && phase !== 'prepared',
    enqueue,
    restore,
    cancel: () => controller.abort(),
  }
}
