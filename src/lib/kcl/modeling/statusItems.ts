import { lazy } from 'react'
import type { ModelingStatusItem } from '@src/lib/kcl/registry/contract'
import { engineExecutionStatusItem } from '@src/registry/extensions/engineScene/executionIndicator/statusItem'
const item = (
  name:
    | 'ScreenshotItem'
    | 'MeasurementItem'
    | 'PhysicalAnalysisItem'
    | 'SelectionItem'
    | 'FilterItem'
    | 'UnitsItem'
) =>
  lazy(async () => ({
    default: (await import('@src/lib/kcl/modeling/statusItemViews'))[name],
  }))
export const defaultModelingStatusItems: readonly ModelingStatusItem[] = [
  {
    id: 'engine-health',
    side: 'start',
    order: -10,
    Component: lazy(async () => ({
      default: (await import('@src/lib/kcl/modeling/EngineHealthItem'))
        .EngineHealthItem,
    })),
  },
  {
    id: 'screenshot',
    side: 'start',
    order: 0,
    Component: item('ScreenshotItem'),
  },
  {
    id: 'execution',
    side: 'end',
    order: 0,
    textItem: (context) => {
      const scene = context.session.resource.value
      return engineExecutionStatusItem(
        scene && {
          isExecuting: scene.runtime.executing,
          executionElapsedMs: scene.runtime.executionElapsedMs,
          getPendingCommandCount: () =>
            Object.keys(scene.commands.pendingCommands).length,
        }
      )
    },
  },
  {
    id: 'measurement',
    side: 'end',
    order: 10,
    Component: item('MeasurementItem'),
  },
  {
    id: 'physical-analysis',
    side: 'end',
    order: 20,
    Component: item('PhysicalAnalysisItem'),
  },
  { id: 'selection', side: 'end', order: 30, Component: item('SelectionItem') },
  {
    id: 'selection-filter',
    side: 'end',
    order: 40,
    Component: item('FilterItem'),
  },
  { id: 'file-units', side: 'end', order: 50, Component: item('UnitsItem') },
  {
    id: 'experimental-features',
    side: 'end',
    order: 60,
    Component: lazy(async () => ({
      default: (await import('@src/lib/kcl/modeling/ExperimentalFeaturesItem'))
        .ExperimentalFeaturesItem,
    })),
  },
]
