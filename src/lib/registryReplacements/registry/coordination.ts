import { createReplacementQueue } from '@src/lib/registryReplacements/queue'
import { factory, provide, service } from 'plankton'

// App schedules changes outside a factory. Give it the same queue that
// Plankton injects into feature gates and account-scoped plugin hosts.
export const registryUpdates =
  service<ReturnType<typeof createReplacementQueue>>('registry.updates')

// Plankton shares this dependency across owners in the same registry.
export const registryReplacements = factory({
  create() {
    const { enqueue, settled } = createReplacementQueue()
    return {
      exports: enqueue,
      items: [provide(registryUpdates, { enqueue, settled })],
    }
  },
})
