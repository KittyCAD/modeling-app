import { useSignals } from '@preact/signals-react/runtime'
import { createElement, lazy } from 'react'
import { factory, contribute } from 'plankton'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { observeService } from '@src/registry/inputs'
import { editorGeometryService } from '@src/lib/kcl/registry/contract'
import { editorsService } from '@src/lib/editors/registry/contract'
import {
  workspaceAreasFacet,
  type ProjectAreaProps,
} from '@src/lib/workspaces/registry/contract'

const Play = lazy(() => import('@src/lib/play/GameArea'))

const playArea = factory({
  dependencies: {
    geometry: observeService(editorGeometryService),
    editors: observeService(editorsService),
  },
  create: ({ geometry, editors }) => {
    function ProjectGame({ opening }: ProjectAreaProps) {
      useSignals()
      return createElement(Play, {
        opening,
        geometry: geometry.current.value,
        editors: editors.current.value,
      })
    }
    return {
      items: [
        contribute(workspaceAreasFacet, () => ({
          id: 'play.game',
          label: 'Play',
          scope: 'project' as const,
          icon: 'play' as const,
          zookeeper: { placement: 'right' as const },
          Component: ProjectGame,
        })),
      ],
    }
  },
})
export default createZdsPlugin({
  id: 'play',
  title: 'Play',
  description: 'Run the current project’s game with its KCL model.',
  items: [playArea],
})
