import { lazy } from 'react'
import type { ModelingStatusItem } from '@src/lib/kcl/registry/contract'
const item = (
  name:
    | 'ScreenshotItem'
    | 'ExecutionItem'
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
    arrangement: { label: 'Connection', icon: 'network' },
    side: 'start',
    order: -10,
    Component: lazy(async () => ({
      default: (await import('@src/lib/kcl/modeling/EngineHealthItem'))
        .EngineHealthItem,
    })),
  },
  {
    id: 'screenshot',
    arrangement: { label: 'Screenshot', icon: 'camera' },
    side: 'start',
    order: 0,
    Component: item('ScreenshotItem'),
  },
  {
    id: 'execution',
    arrangement: { label: 'Execution', icon: 'checkmark' },
    side: 'end',
    order: 0,
    Component: item('ExecutionItem'),
  },
  {
    id: 'measurement',
    arrangement: { label: 'Measure', icon: 'ruler' },
    side: 'end',
    order: 10,
    Component: item('MeasurementItem'),
  },
  {
    id: 'physical-analysis',
    arrangement: { label: 'Properties', icon: 'scales' },
    side: 'end',
    order: 20,
    Component: item('PhysicalAnalysisItem'),
  },
  {
    id: 'selection',
    arrangement: { label: 'Selection', icon: 'gdtPosition' },
    side: 'end',
    order: 30,
    Component: item('SelectionItem'),
  },
  {
    id: 'selection-filter',
    arrangement: { label: 'Filter', icon: 'settings' },
    side: 'end',
    order: 40,
    Component: item('FilterItem'),
  },
  {
    id: 'file-units',
    arrangement: { label: 'File units', icon: 'horizontalDimension' },
    side: 'end',
    order: 50,
    Component: item('UnitsItem'),
  },
]
