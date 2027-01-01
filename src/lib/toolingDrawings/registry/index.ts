import { lazy } from 'react'
import { contribute, type Extension } from 'plankton'
import { area } from '@src/lib/workspaces/presets'
import {
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
} from '@src/lib/workspaces/registry/contract'

const id = 'tooling.sheet'

// Each copy owns a synthetic project in memory. It never binds to the active editor.
function tooling(): Extension {
  const ToolingArea = lazy(() => import('@src/lib/toolingDrawings/ToolingArea'))
  return [
    contribute(workspaceAreasFacet, () => ({
      id,
      scope: 'global' as const,
      label: 'Tooling layout',
      icon: 'file' as const,
      Component: ToolingArea,
    })),
    contribute(workspaceDefinitionsFacet, () => ({
      priority: -1,
      workspace: {
        id: 'tooling',
        label: 'Drawings',
        defaultScope: 'global' as const,
        defaultVersion: 1,
        layout: area(id, 'global'),
      },
    })),
  ]
}
export default import.meta.env.DEV || import.meta.env.VERCEL_ENV === 'preview'
  ? tooling()
  : []
