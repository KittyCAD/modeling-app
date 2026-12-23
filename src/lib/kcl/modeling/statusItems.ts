import { lazy } from 'react'
import type { ModelingStatusItem } from '@src/lib/kcl/registry/contract'
const item = (
  name:
    | 'ScreenshotItem'
    | 'FirstFrameItem'
    | 'ExecutionItem'
    | 'GeometryModeItem'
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
    workspace: { location: 'project', side: 'start' },
    order: 0,
    Component: item('ExecutionItem'),
  },
  {
    id: 'screenshot',
    workspace: { location: 'area', side: 'start' },
    side: 'end',
    order: 5,
    Component: item('ScreenshotItem'),
  },
  {
    id: 'geometry-mode',
    workspace: { location: 'area', side: 'start' },
    side: 'start',
    order: 5,
    Component: item('GeometryModeItem'),
  },
  {
    id: 'first-frame',
    workspace: { location: 'area', side: 'end' },
    side: 'end',
    order: -5,
    Component: item('FirstFrameItem'),
  },
  {
    id: 'measurement',
    workspace: { location: 'area', side: 'start' },
    side: 'end',
    order: 10,
    Component: item('MeasurementItem'),
  },
  {
    id: 'physical-analysis',
    workspace: { location: 'area', side: 'start' },
    side: 'end',
    order: 20,
    Component: item('PhysicalAnalysisItem'),
  },
  {
    id: 'selection-filter',
    workspace: { location: 'area', side: 'end' },
    side: 'end',
    order: 30,
    Component: item('FilterItem'),
  },
  {
    id: 'selection',
    workspace: { location: 'area', side: 'end' },
    side: 'end',
    order: 40,
    Component: item('SelectionItem'),
  },
  {
    id: 'file-units',
    workspace: { location: 'area', side: 'start' },
    side: 'end',
    order: 50,
    Component: item('UnitsItem'),
  },
  {
    id: 'experimental-features',
    workspace: { location: 'area', side: 'start' },
    side: 'end',
    order: 60,
    Component: lazy(async () => ({
      default: (await import('@src/lib/kcl/modeling/ExperimentalFeaturesItem'))
        .ExperimentalFeaturesItem,
    })),
  },
]
