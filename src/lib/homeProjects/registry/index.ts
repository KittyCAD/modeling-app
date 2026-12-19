import { lazy } from 'react'
import { contribute } from 'plankton'
import {
  workspaceAreasFacet,
  type AreaContribution,
} from '@src/lib/workspaces/registry/contract'

const areas: AreaContribution[] = [
  {
    id: 'cad',
    scope: 'global',
    label: 'Projects',
    icon: 'model',
    Component: lazy(() => import('@src/lib/homeProjects/Projects')),
  },
  {
    id: 'home.files',
    fallbackFor: 'files',
    scope: 'global',
    label: 'Project Files',
    icon: 'folder',
    Component: lazy(async () => ({
      default: (await import('@src/lib/home/Browser')).EmptyFiles,
    })),
  },
  {
    id: 'home.viewer',
    fallbackFor: 'kcl.modeling',
    scope: 'global',
    label: '3D Viewer',
    icon: 'model',
    Component: lazy(async () => ({
      default: (await import('@src/lib/home/Browser')).EmptyViewer,
    })),
  },
]
export default areas.map((area) => contribute(workspaceAreasFacet, () => area))
