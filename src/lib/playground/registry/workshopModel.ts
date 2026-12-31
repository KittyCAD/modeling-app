import { effect, type ReadonlySignal } from '@preact/signals-core'
import type { EditorsService } from '@src/lib/editors/registry/contract'
import type { KclGeometryService } from '@src/lib/kcl/execution/inspectGeometry'
import { readKclFileExtensions } from '@src/lib/kcl/execution/nativeInputs'
import type { WorkshopRender } from '@src/lib/playground/bridge'
import { watchWorkshopSources } from '@src/lib/playground/registry/workshopSources'
import type { EditorSave } from '@src/lib/save/registry/contract'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'

export interface WorkshopRendering {
  editors: ReadonlySignal<EditorsService | undefined>
  save: ReadonlySignal<EditorSave | undefined>
  geometry: ReadonlySignal<KclGeometryService | undefined>
  wasm: ReadonlySignal<Promise<ModuleType> | undefined>
  signedIn: () => boolean
}

export function watchWorkshopModel(
  rendering: WorkshopRendering,
  project: { root: string; src: string; files: FileOperationsRegistryService },
  isCurrent: () => boolean,
  report: (render: WorkshopRender) => void
) {
  return effect(() => {
    const wasm = rendering.wasm.value
    const engine = rendering.geometry.value
    const editors = rendering.editors.value
    const save = rendering.save.value
    if (!isCurrent()) return
    if (!rendering.signedIn()) {
      report({
        state: 'error',
        message: 'Sign in to Zoo to render this project.',
      })
      return
    }
    const exportGlb = engine?.exportGlb?.bind(engine)
    if (!wasm || !exportGlb) {
      report({ state: 'error', message: 'The modeling engine is unavailable.' })
      return
    }
    const supported = readKclFileExtensions(wasm)
    let pending: AbortController | undefined
    let sources: ReturnType<typeof watchWorkshopSources> | undefined
    const refresh = () => {
      pending?.abort()
      pending = new AbortController()
      const { signal } = pending
      const current = () => !signal.aborted && isCurrent()
      if (!current()) return
      report({ state: 'loading' })
      const render = async () => {
        if (!sources) {
          const extensions = await supported
          if (!current()) return
          sources = watchWorkshopSources(
            { ...project, editors, save, extensions },
            refresh
          )
        }
        const snapshot = await sources.capture(signal)
        if (!current()) return
        const bytes = await exportGlb(snapshot, signal)
        if (!current()) return
        const { workshopGeometry } = await import(
          '@src/lib/playground/workshopGeometry'
        )
        if (!current()) return
        const geometry = await workshopGeometry(bytes)
        if (current()) report({ state: 'ready', geometry })
      }
      void render().catch(() => {
        if (current())
          report({
            state: 'error',
            message:
              'Could not render the model. Check the KCL in Design or try again.',
          })
      })
    }
    refresh()
    return () => {
      pending?.abort()
      sources?.dispose()
    }
  })
}
