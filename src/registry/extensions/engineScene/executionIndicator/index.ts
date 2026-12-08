import { computed } from '@preact/signals-core'
import { observations as projectSessionObservations } from '@src/registry/contracts/projectSession'
import {
  nullableStatusBarItem,
  statusBarLocalItemsFacet,
} from '@src/registry/contracts/statusBar'
import { factory as defineFactory, contribute, type Factory } from 'plankton'
import { createElement } from 'react'
import { EXECUTION_INDICATOR_STATUS_BAR_ITEM_ID } from './constants'
import { EngineExecutionStatusTooltip } from './EngineExecutionStatusTooltip'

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
    const statusBarItem = computed(() =>
      nullableStatusBarItem(
        (() => {
          const service = executionService.value
          if (!service) return null

          const isExecuting = service.isExecuting.value
          const offlinePending =
            service.hasPendingOnlineExecution?.value === true
          const offlineLabel =
            'Model is out of date. It’ll update when you’re back online.'
          return isExecuting ||
            offlinePending ||
            service.executionElapsedMs.value !== null
            ? {
                id: EXECUTION_INDICATOR_STATUS_BAR_ITEM_ID,
                'data-testid': 'engine-executing-status',
                element: 'text' as const,
                icon:
                  isExecuting || offlinePending
                    ? ('loading' as const)
                    : ('checkmark' as const),
                label: offlinePending
                  ? offlineLabel
                  : isExecuting
                    ? 'Engine executing'
                    : 'Engine execution finished',
                hideLabel: !offlinePending,
                order: 0,
                scopes: ['file'],
                toolTip: {
                  children: offlinePending
                    ? offlineLabel
                    : createElement(EngineExecutionStatusTooltip, {
                        isExecuting,
                        executionElapsedMs: service.executionElapsedMs,
                        getPendingCommandCount: () =>
                          executionService.value?.getPendingCommandCount() ?? 0,
                      }),
                },
              }
            : null
        })()
      )
    )

    return {
      items: [contribute(statusBarLocalItemsFacet, () => statusBarItem.value)],
    }
  },
}) satisfies Factory
export default executionIndicator
