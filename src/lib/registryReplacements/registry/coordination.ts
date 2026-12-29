import { createReplacementQueue } from '@src/lib/registryReplacements/queue'
import { factory, provide, service } from 'plankton'

/** Observers can wait for registry changes without gaining permission to schedule them. */
export const registryUpdates = service<{ settled: () => Promise<void> }>(
  'registry.updates'
)

// Plankton shares this dependency across owners in the same registry.
export const registryReplacements = factory({
  create() {
    const { enqueue, settled } = createReplacementQueue()
    return {
      exports: enqueue,
      items: [provide(registryUpdates, { settled })],
    }
  },
})
