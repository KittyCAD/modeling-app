import type { KclSourceSnapshot } from '@src/lib/kcl/execution/sources'
import { effect, signal } from '@preact/signals-core'
import { kclGeometryService } from '@src/lib/kcl/registry/contract'
import { factory, provide } from 'plankton'
import { observations as auth } from '@src/lib/auth/registry/contract'
import { observations as settings } from '@src/registry/contracts/settings'
import { observations as wasm } from '@src/registry/contracts/wasm'
import { observations as execution } from '@src/lib/kcl/scene/executionSettingsContract'
import type { KclGeometryService } from '@src/lib/kcl/execution/inspectGeometry'
import {
  createGeometryExecution,
  geometrySession,
} from '@src/lib/kcl/execution/geometry'

/** Retire outstanding engine work and cached geometry when the execution inputs change. */
export const kclGeometryExtension = factory({
  key: 'kcl.geometry',
  dependencies: { auth, settings, wasm, execution },
  create: ({ auth, settings, wasm, execution }) => {
    let current: ReturnType<typeof createGeometryExecution> | undefined
    // The snapshot key must not retain a connection, credential or prior provider.
    const revision = signal(Symbol())
    const geometry: KclGeometryService = {
      async inspect(snapshot, signal) {
        if (!current) return 'unknown'
        return current.inspect(snapshot, signal)
      },
    }
    return {
      exports: {
        bind: geometrySession.bind(null, () => current),
        detached: (sources: KclSourceSnapshot) => current?.detached(sources),
        revision,
      },
      items: [provide(kclGeometryService, geometry)],
      start: () =>
        effect(() => {
          const nativeSettings =
            execution.kclExecutionSettingsService.current.value
          const service = settings.settingsService.current.value
          const module = wasm.wasmPromiseFacet.value
          const token = auth.authService.current.value?.token.value
          if (!nativeSettings || !service || !module) return
          void nativeSettings.executeRevision.value
          const lifetime = new AbortController()
          current = createGeometryExecution(
            { wasm: module, settings: service, nativeSettings, token },
            lifetime.signal
          )
          return () => {
            current = undefined
            revision.value = Symbol()
            lifetime.abort()
          }
        }),
    }
  },
})
