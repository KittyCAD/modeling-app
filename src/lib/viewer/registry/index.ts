import { createElement } from 'react'
import { contribute, factory } from 'plankton'
import {
  type EditorAreaContribution,
  workspaceAreasFacet,
} from '@src/lib/editors/registry/contract'
import { observe } from '@src/registry/inputs'
import { sceneSourcesFacet } from '@src/lib/viewer/registry/contract'
import { inspection } from '@src/lib/viewer/registry/inspection'

export const viewerExtension = factory({
  key: 'viewer',
  dependencies: { sources: observe(sceneSourcesFacet) },
  create: ({ sources }) => {
    const viewer: EditorAreaContribution = {
      ...inspection(sources),
      scope: 'file',
      id: 'viewer',
      label: '3D Viewer',
      icon: 'model',
      independentSurface: true,
      priority: -1,
      Unbound: () =>
        createElement(
          'p',
          { className: 'm-auto p-4 text-center text-2' },
          'Select a supported 3D file to preview it.'
        ),
    }
    return { items: [contribute(workspaceAreasFacet, () => viewer)] }
  },
})
export default viewerExtension
