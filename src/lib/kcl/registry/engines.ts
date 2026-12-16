import { defaultKclEngine } from '@src/lib/openCascade/previewDefaults'
import type { LocalModelingBackend } from '@src/lib/kcl/scene/open'
import { computed, effect } from '@preact/signals-core'
import { contribute, Facet, factory, slot, type Extension } from 'plankton'
import { projectShellReplacements } from '@src/lib/projectSession/next/feature'
import { observations as settingsInput } from '@src/registry/contracts/settings'
import { observe } from '@src/registry/inputs'
import { reportRejection } from '@src/lib/trap'

/** Views choose any registered backend. Only default-engine services follow the user setting. */
export const kclEnginesFacet = new Facet(
  'kcl.engines',
  (
    engines: readonly {
      id: string
      label: string
      backend?: LocalModelingBackend
      items: readonly Extension[]
    }[]
  ) => engines
)

export const selectedKclEngine = factory({
  dependencies: {
    engines: observe(kclEnginesFacet),
    settings: settingsInput,
    replace: projectShellReplacements,
  },
  create: ({ engines, settings, replace }, scope) => {
    const selected = computed(() => {
      const id =
        settings.settingsService.current.value?.current.value.modeling.kclEngine
          .currentSignal.value ?? defaultKclEngine()
      return engines.value.find((engine) => engine.id === id)
    })
    const content = slot([])
    const installed = new Facet(
      'kcl.engine-selector.installed',
      (values: readonly boolean[]) => values.length > 0
    )
    const mounted = scope.observe(installed)
    let disposed = false
    return {
      items: [contribute(installed, () => true), content],
      start: () =>
        effect(() => {
          if (!mounted.value) return
          const engine = selected.value
          void replace(() =>
            disposed || !mounted.peek() || selected.peek() !== engine
              ? Promise.resolve()
              : scope.replace(content, engine?.items ?? [])
          ).catch(reportRejection)
        }),
      dispose: () => {
        disposed = true
      },
    }
  },
})

export const engineOptions = observe(kclEnginesFacet)
