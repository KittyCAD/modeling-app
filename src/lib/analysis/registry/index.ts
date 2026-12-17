import { useSignals } from '@preact/signals-react/runtime'
import { contribute, factory, type InputOf } from 'plankton'
import { createElement, lazy, Suspense } from 'react'
import { AnalysisShortcut } from '@src/lib/analysis/AnalysisShortcut'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { editorsService } from '@src/lib/editors/registry/contract'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { observeService } from '@src/registry/inputs'

const AnalysisArea = lazy(() => import('@src/lib/analysis/AnalysisArea'))

const analysis = factory({
  dependencies: {
    operations: observeService(fileOperationsService),
    cloud: observeService(cloudStorageService),
    projects: observeService(projectSessionService),
    editors: observeService(editorsService),
  },
  create: ({ operations, projects, editors, cloud }) => {
    const area: InputOf<typeof workspaceAreasFacet> = {
      id: 'analysis',
      label: 'Analysis',
      icon: 'ruler',
      scope: 'project',
      Component: function ProjectAnalysis(props) {
        useSignals()
        return createElement(
          Suspense,
          { fallback: null },
          createElement(AnalysisArea, {
            ...props,
            key: props.opening.project.value.contents.path,
            operations: operations.current.value,
            cloud: cloud.current.value,
            projects: projects.current.value,
            editors: editors.current.value,
          })
        )
      },
    }
    return {
      items: [
        contribute(workspaceAreasFacet, () => area),
        contribute(appHeaderEndItemsFacet, () => ({
          id: 'analysis.open',
          order: 740,
          Component: AnalysisShortcut,
        })),
      ],
    }
  },
})

export default createZdsPlugin({
  id: 'analysis',
  title: 'Analysis',
  description:
    'Ask Zookeeper to run a simulation and review reports and plots in the project.',
  items: [withProjectShellFeature(analysis, 'analysis.area')],
})
