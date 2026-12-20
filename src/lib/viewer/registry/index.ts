import { createElement } from 'react'
import { contribute, factory } from 'plankton'
import { useSignals } from '@preact/signals-react/runtime'
import { defineEditorArea } from '@src/lib/editors/areas'
import { editorMatchContext } from '@src/lib/editors/matching'
import { workspaceAreasFacet } from '@src/lib/editors/registry/contract'
import { observe } from '@src/registry/inputs'
import { Viewer } from '@src/lib/viewer/Viewer'
import { sceneSourcesFacet } from '@src/lib/viewer/registry/contract'

export const viewerExtension = factory({
  key: 'viewer',
  dependencies: { sources: observe(sceneSourcesFacet) },
  create: ({ sources }) => ({
    items: [
      contribute(workspaceAreasFacet, () => {
        const available = sources.value
        return defineEditorArea((host) => {
          const input = editorMatchContext(host.editor)
          const matches = available.filter((source) => source.matches(input))
          if (matches.length !== 1)
            return new Error(
              matches.length
                ? 'Multiple scene sources match this file.'
                : 'No scene source matches this file.'
            )
          return matches[0].open(host)
        })({
          id: 'viewer',
          label: '3D Viewer',
          icon: 'model',
          pinnable: true,
          independentSurface: true,
          priority: -1,
          matches: (input) => available.some((source) => source.matches(input)),
          Unbound: () =>
            createElement(
              'p',
              { className: 'm-auto p-4 text-center text-2' },
              'Select a supported 3D file to preview it.'
            ),
          Component: ({ context, presentationLifetime }) => {
            useSignals()
            const problem = context.error?.value
            return createElement(
              Viewer,
              { context, presentationLifetime },
              problem &&
                createElement(
                  'p',
                  {
                    role: 'alert',
                    className: 'absolute inset-x-0 top-0 bg-1 p-3',
                  },
                  problem.message
                )
            )
          },
        })
      }),
    ],
  }),
})
export default viewerExtension
