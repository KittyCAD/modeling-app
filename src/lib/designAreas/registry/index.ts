import { lazy } from 'react'
import { contribute, type InputOf } from 'plankton'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'

const projects = {
  id: 'cad',
  scope: 'global',
  label: 'Projects',
  icon: 'model',
  Component: lazy(() => import('@src/lib/designAreas/Design')),
} satisfies InputOf<typeof workspaceAreasFacet>

export default [contribute(workspaceAreasFacet, () => projects)]
