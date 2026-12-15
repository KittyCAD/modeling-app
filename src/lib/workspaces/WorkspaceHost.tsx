import { LayoutRootNode } from '@src/lib/layout/components'
import {
  LayoutType,
  type Layout,
  type Action,
  type AreaLibrary,
} from '@src/lib/layout/types'
import {
  createContext,
  useContext,
  useMemo,
  type ReactNode,
  type ComponentProps,
} from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import type { Registry } from 'plankton'
import {
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
  workspaceTabsService,
  type AreaContext,
  type AreaFactories,
  type AreaContribution,
} from '@src/lib/workspaces/registry/contract'
import { resolveWorkspace } from '@src/lib/workspaces/matching'
import { PATHS } from '@src/lib/routePaths'
import { useEffect } from 'react'

type HostProps = Omit<ComponentProps<typeof LayoutRootNode>, 'areaLibrary'> & {
  contexts: Partial<Record<AreaContext['scope'], AreaContext>>
  areas: readonly AreaContribution[]
  factories: AreaFactories
  controls?: readonly { pane: string; actions: Action[] }[]
}
export function WorkspaceHost({
  contexts,
  areas,
  factories,
  controls = [],
  ...layout
}: HostProps) {
  const library = useMemo(() => {
    const result: AreaLibrary = {}
    for (const area of areas) {
      const context = contexts[area.scope]
      if (!context) continue
      const definition = area.bind(context, factories)
      if (definition) result[area.id] = definition
    }
    return result
  }, [areas, contexts, factories])
  const rendered = useMemo(() => {
    if (!controls.length) return layout.layout
    const root = structuredClone(layout.layout)
    function attach(node: Layout) {
      if (node.type === LayoutType.Simple) return
      if (
        node.type === LayoutType.Panes &&
        node.controlBar.type === 'standard'
      ) {
        node.controlBar.actions = controls
          .filter((item) => item.pane === node.id)
          .flatMap((item) => item.actions)
      }
      node.children.forEach(attach)
    }
    attach(root)
    return root
  }, [layout.layout, controls])
  return <LayoutRootNode {...layout} layout={rendered} areaLibrary={library} />
}
const BrowserContent = createContext<ReactNode>(null)
const globalContexts = { global: { scope: 'global' as const } }
const homeAreas: AreaLibrary = {
  'home.projects': {
    hide: () => false,
    Component: function ProjectBrowser() {
      return <>{useContext(BrowserContent)}</>
    },
  },
}
export function HomeWorkspace({
  registry,
  children,
}: {
  registry: Registry
  children: ReactNode
}) {
  useSignals()
  const tabs = registry.optional(workspaceTabsService)
  const workspace = resolveWorkspace(
    registry.observe(workspaceDefinitionsFacet).value,
    { tab: { scope: 'global' } }
  )
  useEffect(() => {
    tabs?.visitHome(PATHS.HOME)
  }, [tabs])
  if (!tabs || !workspace) return <>{children}</>
  return (
    <BrowserContent.Provider value={children}>
      <WorkspaceHost
        contexts={globalContexts}
        areas={registry.observe(workspaceAreasFacet).value}
        factories={{ surfaces: homeAreas }}
        layout={workspace.layout}
        getLayout={() => workspace.layout}
        setLayout={() => {}}
        showDebugPanel={false}
        notifications={[]}
        artifactGraph={new Map()}
      />
    </BrowserContent.Provider>
  )
}
