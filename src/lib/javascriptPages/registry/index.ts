import { computed, effect, signal, untracked } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { createElement, lazy, Suspense, useEffect } from 'react'
import { contribute, factory } from 'plankton'
import { activeTextFileSignal } from '@src/lib/activeTextFile'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { defineEditorArea } from '@src/lib/editors/areas'
import { acquireAutomaticExecution } from '@src/lib/executors/automatic'
import { executionContext } from '@src/lib/executors/context'
import {
  defineExecutorCapability,
  executorCapabilityFacet,
  observations as executors,
} from '@src/lib/executors/registry/contract'
import { pageEngine } from '@src/lib/javascriptPages/engine'
import { listProjectFileEntries } from '@src/lib/projectSession/listProjectFileEntries'
import { getRelativePathIfContained, toWebSafePath } from '@src/lib/paths'
import { observations as sessionInputs } from '@src/registry/contracts/projectSession'
import { observations as routerInputs } from '@src/registry/contracts/router'
import { isPageScript } from '@src/lib/javascriptPages/script'
import {
  layoutAreaLibraryFacet,
  layoutContributionsFacet,
  observations as layouts,
} from '@src/lib/layout/registry/contract'
import { DefaultLayoutToolbarID } from '@src/lib/layout/configs/default'
import { LayoutType, type LayoutContribution } from '@src/lib/layout/types'
import { observations as projects } from '@src/lib/projectSession/next/contract'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import sources from '@src/lib/projectSession/registry/sources'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'

const Pane = lazy(() => import('../PagePane'))
const View = lazy(() =>
  import('../PageView').then((m) => ({ default: m.PageView }))
)
const id = 'javascript-page'
const label = 'JavaScript Page'
const matches = ({ src }: { src: string }) => isPageScript(src)
const pane = factory({
  dependencies: {
    engine: pageEngine,
    layouts,
    session: sessionInputs,
    router: routerInputs,
  },
  create: ({ engine, layouts, session, router }) => {
    const selected = signal<string | undefined>(undefined)
    return {
      items: [
        contribute(layoutAreaLibraryFacet, () => ({
          [id]: {
            hide: () => false,
            Component: (props) =>
              createElement(
                Suspense,
                { fallback: null },
                createElement(Pane, { ...props, engine, selected })
              ),
          },
        })),
        contribute(
          layoutContributionsFacet,
          () =>
            ({
              id,
              kind: 'area',
              pane: {
                id,
                label,
                type: LayoutType.Simple,
                areaType: id,
                icon: 'code',
              },
              placement: {
                targetPaneId: DefaultLayoutToolbarID.Left,
                afterId: 'files',
              },
            }) satisfies LayoutContribution
        ),
      ],
      start: () => {
        const stopSelection = effect(() => {
          const file = activeTextFileSignal.value
          if (file?.status === 'ready' && isPageScript(file.path)) {
            selected.value = file.path
            untracked(() => layouts.layoutService.current.peek()?.openPane(id))
          }
        })
        // A link opens the requested page once. The picker remains usable afterwards.
        const linked = computed(() => {
          const hash = router.routerService.current.value?.location.value.hash
          const target = new URLSearchParams(hash?.slice(1)).get('page')
          const project = session.projectSession.current.value?.project.value
          if (!target || !project || !isPageScript(target)) return
          return listProjectFileEntries(
            project.projectIORefSignal.value.children ?? []
          ).find(({ path }) => {
            const relative = getRelativePathIfContained(project.path, path)
            return relative !== undefined && toWebSafePath(relative) === target
          })?.path
        })
        const stopLink = effect(() => {
          const path = linked.value
          const layout = layouts.layoutService.current.value
          if (path && layout) {
            selected.value = path
            untracked(() => layout.openPane(id))
          }
        })
        return () => {
          stopSelection()
          stopLink()
        }
      },
    }
  },
})

const editor = factory({
  dependencies: { engine: pageEngine, sources, projects, executors },
  create: ({ engine, sources, projects, executors }) => {
    const capability = defineExecutorCapability({
      id: 'javascript-page.render',
      matches,
      revision: computed(() => [sources.revision.value, engine.revision.value]),
      execute: (contents, context) =>
        engine.execute({
          ...context,
          contents,
          capture: sources.capture,
          projectRoot:
            projects.projectSessionService.current.value?.currentProject.peek()
              ?.contents.path,
        }),
    })
    const view = defineEditorArea(
      executionContext(capability, () => executors.executorsService.required())
    )({
      id,
      label,
      icon: 'code',
      matches,
      priority: 90,
      Component: function JavaScriptEditorPage({ context, active }) {
        useSignals()
        useEffect(() => {
          if (active)
            return acquireAutomaticExecution(context.executor, capability)
        }, [active, context.executor])
        if (!active) return null
        const { data, error } = context.result.value
        if (error) return createElement('p', { role: 'alert' }, error.message)
        if (!data)
          return createElement('p', { role: 'status' }, 'Opening page…')
        return createElement(
          Suspense,
          { fallback: null },
          createElement(View, { result: data, preferences: engine.preferences })
        )
      },
    })
    return {
      items: [
        contribute(executorCapabilityFacet, () => capability),
        contribute(workspaceAreasFacet, () => view),
      ],
    }
  },
})
export default createZdsPlugin({
  id: 'javascriptPages',
  title: label,
  defaultSetting: 'off',
  activationSetting: {
    category: 'plugins',
    settingName: 'javascriptPages',
    userToml: { sectionKey: 'plugins', tomlKey: 'javascriptPages' },
    projectToml: { sectionKey: 'plugins', tomlKey: 'javascriptPages' },
  },
  description:
    'Render project JavaScript files as pages with text and interactive KCL scenes.',
  items: [pane, withProjectShellFeature(editor, 'javascript-pages')],
})
