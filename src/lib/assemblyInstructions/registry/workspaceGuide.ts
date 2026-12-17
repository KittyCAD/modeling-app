import { useSignals } from '@preact/signals-react/runtime'
import { createElement, lazy, Suspense } from 'react'
import { contribute, factory, type InputOf } from 'plankton'
import { editorsService } from '@src/lib/editors/registry/contract'
import { pageEngine } from '@src/lib/javascriptPages/engine'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import projectSources from '@src/lib/projectSession/registry/sources'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { observeService } from '@src/registry/inputs'

const Start = lazy(async () => ({
  default: (await import('../GuideWelcome')).ChooseAssemblyProject,
}))
const Guide = lazy(() => import('../WorkspaceGuideArea'))
export const workspaceGuide = factory({
  dependencies: {
    engine: pageEngine,
    storage: projectSources,
    projects: observeService(projectSessionService),
    editors: observeService(editorsService),
  },
  create: ({ engine, storage, projects, editors }) => {
    const lifetime = new AbortController()
    const area: InputOf<typeof workspaceAreasFacet> = {
      id: 'assembly-guide',
      label: 'Assembly Guide',
      icon: 'file',
      scope: 'project',
      Component: function ProjectAssemblyGuide(props) {
        useSignals()
        return createElement(
          Suspense,
          { fallback: null },
          createElement(Guide, {
            ...props,
            engine,
            storage,
            projects: projects.current.value,
            editors: editors.current.value,
            lifetime: lifetime.signal,
          })
        )
      },
    }
    return {
      items: [
        contribute(workspaceAreasFacet, () => area),
        contribute(workspaceAreasFacet, () => ({
          id: 'assembly-guide.start',
          fallbackFor: area.id,
          label: area.label,
          icon: area.icon,
          scope: 'global' as const,
          Component: Start,
        })),
      ],
      dispose: () => lifetime.abort(),
    }
  },
})
