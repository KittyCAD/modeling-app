import { lazy } from 'react'
import { contribute } from 'plankton'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'

export const projectAreas = [
  contribute(workspaceAreasFacet, () => ({
    id: 'cad' as const,
    scope: 'global' as const,
    label: 'Projects',
    icon: 'model' as const,
    Component: lazy(() => import('@src/lib/designAreas/Design')),
  })),
]
export default projectAreas
