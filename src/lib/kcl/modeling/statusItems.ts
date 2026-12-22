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
    id: 'execution',
    side: 'end',
    projectSide: 'start',
    order: 0,
    Component: item('ExecutionItem'),
  },
  {
    id: 'measurement',
    areaSide: 'start',
    side: 'end',
    order: 10,
    Component: item('MeasurementItem'),
  },
  {
    id: 'physical-analysis',
    areaSide: 'start',
    side: 'end',
    order: 20,
    Component: item('PhysicalAnalysisItem'),
  },
  {
    id: 'selection-filter',
    areaSide: 'end',
    side: 'end',
    order: 30,
    Component: item('FilterItem'),
  },
  {
    id: 'selection',
    areaSide: 'end',
    side: 'end',
    order: 40,
    Component: item('SelectionItem'),
  },
  {
    id: 'file-units',
    areaSide: 'start',
    side: 'end',
    order: 50,
    Component: item('UnitsItem'),
  },
  {
    id: 'experimental-features',
    areaSide: 'start',
    side: 'end',
    order: 60,
    Component: lazy(async () => ({
      default: (await import('@src/lib/kcl/modeling/ExperimentalFeaturesItem'))
        .ExperimentalFeaturesItem,
    })),
  },
  {
    id: 'screenshot',
    areaSide: 'start',
    side: 'end',
    order: 70,
    Component: item('ScreenshotItem'),
  },
]
