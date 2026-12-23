import { libraryResource } from '@src/lib/projectLibraries/navigation'
import { lazy } from 'react'
import { contribute } from 'plankton'
import {
  navigationFacet,
  workspaceAreasFacet,
  type AreaContribution,
} from '@src/lib/workspaces/registry/contract'

const homeAreas: AreaContribution[] = [
  {
    id: 'home.welcome',
    scope: 'global',
    label: 'Welcome',
    icon: 'person',
    Component: lazy(() => import('@src/lib/home/Welcome')),
  },
  {
    id: 'home.libraries',
    scope: 'global',
    label: 'Libraries',
    icon: 'library',
    Component: lazy(() => import('@src/lib/home/Libraries')),
  },
]

export default [
  contribute(navigationFacet, () => libraryResource),
  ...homeAreas.map((area) => contribute(workspaceAreasFacet, () => area)),
]
