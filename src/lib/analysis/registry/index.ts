import { useSignals } from '@preact/signals-react/runtime'
import { contribute, factory, type InputOf } from 'plankton'
import { createElement, lazy, Suspense } from 'react'
import { createRunHistory } from '@src/lib/analysis/runs'
import { AnalysisShortcut } from '@src/lib/analysis/AnalysisShortcut'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import { authService } from '@src/lib/auth/registry/contract'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { editorsService } from '@src/lib/editors/registry/contract'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import {
  workspaceAreasFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { projectResultActionsFacet } from '@src/lib/zookeeper/registry/contract'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { observeService } from '@src/registry/inputs'

const AnalysisResultAction = lazy(
  () => import('@src/lib/analysis/AnalysisResultAction')
)
const AnalysisArea = lazy(() => import('@src/lib/analysis/AnalysisArea'))

const Start = lazy(async () => ({
  default: (await import('@src/lib/analysis/EmptyAnalysis')).EmptyAnalysis,
}))

const analysis = factory({
  dependencies: {
    auth: observeService(authService),
    operations: observeService(fileOperationsService),
    tabs: observeService(workspaceTabsService),
    cloud: observeService(cloudStorageService),
    projects: observeService(projectSessionService),
    editors: observeService(editorsService),
  },
  create: ({ operations, projects, editors, cloud, auth, tabs }) => {
    const lifetime = new AbortController()
    const historyFor = createRunHistory(lifetime.signal)
    const area: InputOf<typeof workspaceAreasFacet> = {
      id: 'analysis',
      zookeeper: { placement: 'left' },
      label: 'Analysis',
      icon: 'ruler',
      scope: 'project',
      Component: function ProjectAnalysis(props) {
        useSignals()
        const history = historyFor(props.opening)
        return createElement(
          Suspense,
          { fallback: null },
          createElement(AnalysisArea, {
            ...props,
            key: history.key,
            auth: auth.current.value,
            history,
            operations: operations.current.value,
            cloud: cloud.current.value,
            projects: projects.current.value,
            editors: editors.current.value,
          })
        )
      },
    }
    return {
      dispose: () => lifetime.abort(),
      items: [
        contribute(workspaceAreasFacet, () => area),
        contribute(projectResultActionsFacet, () => ({
          id: 'analysis.open',
          Component: function ProjectAnalysisAction(props) {
            useSignals()
            return createElement(
              Suspense,
              { fallback: null },
              createElement(AnalysisResultAction, {
                ...props,
                history: historyFor(props.opening),
                projects: projects.current.value,
                operations: operations.current.value,
                tabs: tabs.current.value,
              })
            )
          },
        })),
        contribute(workspaceAreasFacet, () => ({
          id: 'home.analysis',
          fallbackFor: area.id,
          label: area.label,
          icon: area.icon,
          scope: 'global' as const,
          Component: function GlobalAnalysis() {
            useSignals()
            return createElement(
              Suspense,
              { fallback: null },
              createElement(Start, { auth: auth.current.value })
            )
          },
        })),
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
    'Review saved simulation reports, plots and 3D results in this project.',
  items: [analysis],
})
