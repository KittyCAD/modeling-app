import type { ReadonlySignal } from '@preact/signals-core'
import type { StatusBarItemType } from '@src/lib/statusBar/statusBarTypes'
import { createElement } from 'react'
import { EXECUTION_INDICATOR_STATUS_BAR_ITEM_ID } from '@src/lib/engineConnection/executionIndicator/constants'
import { EngineExecutionStatusTooltip } from '@src/lib/engineConnection/executionIndicator/EngineExecutionStatusTooltip'

/** Describe the engine's current or most recent execution in the status bar. */
export function engineExecutionStatusItem(
  source:
    | {
        isExecuting: ReadonlySignal<boolean>
        executionElapsedMs: ReadonlySignal<number | null>
        getPendingCommandCount: () => number
      }
    | undefined
): Extract<StatusBarItemType, { element: 'text' }> | null {
  if (!source) return null
  const isExecuting = source.isExecuting.value
  if (!isExecuting && source.executionElapsedMs.value === null) return null
  return {
    id: EXECUTION_INDICATOR_STATUS_BAR_ITEM_ID,
    'data-testid': 'engine-executing-status',
    element: 'text',
    icon: isExecuting ? 'loading' : 'checkmark',
    label: isExecuting ? 'Engine executing' : 'Engine execution finished',
    hideLabel: true,
    order: 0,
    toolTip: {
      children: createElement(EngineExecutionStatusTooltip, {
        isExecuting,
        executionElapsedMs: source.executionElapsedMs,
        getPendingCommandCount: () => source.getPendingCommandCount(),
      }),
    },
  }
}
