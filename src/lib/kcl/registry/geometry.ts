import { observations as cloud } from '@src/lib/cloudProjects/registry/contract'
import { APP_VERSION } from '@src/lib/appVersion'
import {
  createPreviewCache,
  type PreviewCache,
} from '@src/lib/kcl/previews/cache'
import { withAPIBaseURL } from '@src/lib/withBaseURL'
import { computed, effect, signal } from '@preact/signals-core'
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
    const geometry: KclGeometryService = {
      async inspect(snapshot, signal) {
        if (!current) return 'unknown'
        return current.inspect(snapshot, signal)
      },
    }
    return {
      exports: geometrySession.bind(null, () => current),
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
            lifetime.abort()
          }
        }),
    }
  },
})

/** Read-only exports outlive an engine session. Never lend them as live, editable geometry. */
export const kclPreviewCache = factory({
  key: 'kcl.preview-cache',
  dependencies: { auth, cloud },
  create: ({ auth, cloud }) => {
    const current = signal<PreviewCache | undefined>(undefined)
    const account = computed(() => {
      const session = auth.authService.current.value
      return session?.isLoggedIn?.value ? session.user.value?.id : undefined
    })
    return {
      exports: computed(() => current.value),
      start: () =>
        effect(() => {
          const id = account.value
          if (!id) return
          const scope = JSON.stringify([withAPIBaseURL(''), APP_VERSION, id])
          const cache = createPreviewCache(
            scope,
            undefined,
            cloud.cloudStorageService.current.value?.artifactsFor
          )
          current.value = cache
          return () => {
            current.value = undefined
            cache.dispose()
          }
        }),
    }
  },
})
