import { effect, untracked } from '@preact/signals-core'
import { factory } from 'plankton'
import { leaves } from '@src/lib/workspaces/layout'
import {
  dockArea,
  workspaceVisibilityService,
} from '@src/lib/workspaces/registry/visibility'
import {
  discardDictation,
  isDictating,
} from '@src/lib/zookeeper/components/ComposerDictation'
import { zookeeperArea } from '@src/lib/zookeeper/registry/area'
import { observeService } from '@src/registry/inputs'

export const zookeeperDocking = factory({
  dependencies: { visibility: observeService(workspaceVisibilityService) },
  create: ({ visibility }) => ({
    start: () =>
      effect(() => {
        const service = visibility.current.value
        const arrangement = service?.active.value
        if (
          !service ||
          !arrangement ||
          arrangement.definition.defaultScope === 'global'
        )
          return

        // Only dock on entry. Removing a placement leaves it absent until the next visit.
        untracked(() => {
          if (arrangement.arranging.peek()) return
          if (isDictating()) {
            service.setOpen(zookeeperArea, true)
            return
          }
          const root = arrangement.get()
          if (!leaves(root).some((item) => item.areaId === zookeeperArea.id)) {
            arrangement.set(
              dockArea(
                root,
                zookeeperArea,
                arrangement.wasRemoved(zookeeperArea.id)
              )
            )
          }
        })
        return effect(() => {
          if (!arrangement.arranging.value && !service.isOpen(zookeeperArea.id))
            discardDictation()
        })
      }),
  }),
})
