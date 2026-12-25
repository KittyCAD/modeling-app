import { useSignals } from '@preact/signals-react/runtime'
import { contribute, factory } from 'plankton'
import { createElement } from 'react'
import { statusBarGlobalItemsFacet } from '@src/lib/statusBar/registry/contract'
import { EditorProblems } from '@src/lib/editorProblems/EditorProblems'
import { diagnosticSources } from '@src/lib/editorProblems/registry/contract'
import { editorsService } from '@src/lib/editors/registry/contract'
import { observe, observeService } from '@src/registry/inputs'
import type { StatusContext } from '@src/lib/workspaces/WorkspaceStatus'

export default factory({
  dependencies: {
    editors: observeService(editorsService),
    reports: observe(diagnosticSources),
  },
  create({ editors, reports }) {
    function Problems({ workspace }: { workspace?: StatusContext }) {
      useSignals()
      return createElement(EditorProblems, {
        workspace,
        editors: editors.current.value,
        reports,
      })
    }
    return {
      items: [
        contribute(statusBarGlobalItemsFacet, () => ({
          id: 'editors.problems',
          scopes: ['project'],
          arrangement: {
            label: 'File problems',
            icon: 'triangleExclamation' as const,
          },
          component: ({ workspace }) => createElement(Problems, { workspace }),
        })),
      ],
    }
  },
})
