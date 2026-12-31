import {
  registryReplacements,
  registryUpdates,
} from '@src/lib/registryReplacements/registry/coordination'
import type { Feature } from '@kittycad/lib'
import { effect } from '@preact/signals-core'
import { reportRejection } from '@src/lib/trap'
import { observations as userFeaturesObservations } from '@src/registry/contracts/userFeatures'
import {
  contribute,
  factory as defineFactory,
  type Extension,
  Facet,
  type Factory,
  type Registry,
  slot,
} from 'plankton'

/** Cancellation stops the route's wait, while the registry still completes its cleanup. */
export async function waitForProjectShellSettled(
  registry: Registry,
  signal?: AbortSignal
) {
  signal?.throwIfAborted()
  const updates = registry.optional(registryUpdates)
  if (!updates) {
    return
  }
  if (!signal) {
    return updates.settled()
  }
  let onAbort = () => {}
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
  })
  try {
    signal.throwIfAborted()
    await Promise.race([updates.settled(), aborted])
    signal.throwIfAborted()
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

export function withUserFeature(
  item: Extension,
  feature: Feature,
  id: string = feature
): Factory {
  const content = slot([])
  const installed = new Facet(
    `${id}.installed`,
    (values: readonly boolean[]) => values.length > 0
  )
  return defineFactory({
    dependencies: {
      userFeatures: userFeaturesObservations,
      replacements: registryReplacements,
    },
    key: `${id}.feature-gate`,
    create: ({ userFeatures: userFeaturesInputs, replacements }, scope) => {
      let disposed = false
      let active = false
      const mounted = scope.observe(installed)
      return {
        // Replacements wait for earlier revocation cleanup and this reconciliation.
        start: () =>
          effect(() => {
            // Publication removes this marker before child cleanup runs. Do not
            // queue a revocation for a gate that is itself being unmounted.
            if (!mounted.value) {
              return
            }
            const enabled =
              userFeaturesInputs.userFeaturesService.current.value?.has(
                feature,
                false
              ) ?? false
            if (active === enabled) {
              return
            }
            active = enabled
            void replacements(() =>
              disposed || !mounted.value
                ? Promise.resolve()
                : scope.replace(content, enabled ? [item] : [])
            ).catch(reportRejection)
          }),
        items: [contribute(installed, () => true), content],
        dispose: () => {
          disposed = true
        },
      }
    },
  })
}
