import { lazy } from 'react'
import { contribute } from 'plankton'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'

const Projects = lazy(() => import('@src/lib/designAreas/Design'))

export const projectAreas = [
  contribute(workspaceAreasFacet, () => ({
    id: 'cad' as const,
    scope: 'global' as const,
    label: 'Projects',
    icon: 'model' as const,
    Component: Projects,
  })),
]
export default projectAreas
