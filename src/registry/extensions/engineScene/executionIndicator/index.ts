import { computed } from '@preact/signals-core'
import { observations as projectSessionObservations } from '@src/registry/contracts/projectSession'
import {
  nullableStatusBarItem,
  statusBarLocalItemsFacet,
} from '@src/lib/statusBar/registry/contract'
import { factory as defineFactory, contribute, type Factory } from 'plankton'
import { engineExecutionStatusItem } from '@src/lib/engineConnection/executionIndicator/statusItem'

const executionIndicator = defineFactory({
  dependencies: { projectSession: projectSessionObservations },
  key: 'execution-indicator.status-bar-item',
  create: ({ projectSession: projectSessionInputs }) => {
    const session = computed(
      () => projectSessionInputs.projectSession.current.value
    )
    const executionService = computed(
      () => session.value?.executingEditor.value
    )
    const statusBarItem = computed(() => {
      const item = engineExecutionStatusItem(executionService.value)
      return nullableStatusBarItem(item && { ...item, scopes: ['file'] })
    })

    return {
      items: [contribute(statusBarLocalItemsFacet, () => statusBarItem.value)],
    }
  },
}) satisfies Factory
export default executionIndicator
