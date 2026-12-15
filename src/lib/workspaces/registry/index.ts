import { builtInAreas } from '@src/lib/workspaces/registry/areas'
import type { Action } from '@src/lib/layout/types'
import { contribute, factory, provide } from 'plankton'
import { appHeaderStartItemsFacet } from '@src/lib/appHeader/registry/contract'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import { defaultLayoutConfig } from '@src/lib/layout/configs/default'
import { LayoutType, type Layout } from '@src/lib/layout/types'
import { lazy, createElement, Suspense } from 'react'
import {
  createWorkspaceTabs,
  projectWorkspaceHref,
} from '@src/lib/workspaces/tabs'
import type { WorkspaceCandidate } from '@src/lib/workspaces/matching'
import {
  workspaceControlsFacet,
  workspaceDefinitionsFacet,
  workspaceAreasFacet,
  workspaceTabsService,
  navigationFacet,
} from '@src/lib/workspaces/registry/contract'

const Tabs = lazy(async () => ({
  default: (await import('@src/lib/workspaces/WorkspaceTabs')).WorkspaceTabs,
}))

const area = (areaType: string, label: string): Layout => ({
  type: LayoutType.Simple,
  id: areaType,
  areaType,
  label,
})
function withFiles(main: Layout): Layout {
  return {
    type: LayoutType.Splits,
    id: 'project-content',
    label: 'Project',
    orientation: 'inline',
    sizes: [24, 76],
    children: [area('files', 'Files'), main],
  }
}
// LayoutRootNode also serves the legacy route. Extract the toolbar before publishing its preset.
const controls: { pane: string; actions: Action[] }[] = []
function extractControls(layout: Layout) {
  if (layout.type === LayoutType.Simple) return
  if (
    layout.type === LayoutType.Panes &&
    layout.controlBar.type === 'standard'
  ) {
    controls.push({ pane: layout.id, actions: layout.controlBar.actions })
    layout.controlBar.actions = []
  }
  layout.children.forEach(extractControls)
}
const modeling = structuredClone(defaultLayoutConfig)
extractControls(modeling)
export const presets: WorkspaceCandidate[] = [
  {
    workspace: {
      id: 'home',
      label: 'Home',
      defaultScope: 'global',
      defaultVersion: 1,
      layout: area('home.projects', 'Project Browser'),
    },
  },
  {
    workspace: {
      id: 'project',
      label: 'Project',
      defaultScope: 'project',
      defaultVersion: 1,
      layout: withFiles(area('ttc', 'Zookeeper')),
    },
  },
  {
    workspace: {
      id: 'modeling',
      label: 'Modeling',
      defaultScope: 'file',
      defaultVersion: 1,
      layout: modeling,
      fileRules: [
        { kind: 'language', id: 'kcl' },
        { kind: 'extension', extension: '.kcl' },
      ],
    },
  },
  {
    workspace: {
      id: 'code',
      label: 'Code',
      defaultScope: 'file',
      defaultVersion: 1,
      layout: withFiles(area('codeEditor', 'Code')),
    },
  },
]
export default withProjectShellFeature(
  [
    ...presets.map((candidate) =>
      contribute(workspaceDefinitionsFacet, () => candidate)
    ),
    ...builtInAreas.map((area) => contribute(workspaceAreasFacet, () => area)),
    ...controls.map((control) =>
      contribute(workspaceControlsFacet, () => control)
    ),
    contribute(navigationFacet, () => ({
      read: (url: URL) => ({
        file: url.searchParams.get('file'),
        workspace: url.searchParams.get('workspace'),
      }),
      publish: projectWorkspaceHref,
    })),
    contribute(appHeaderStartItemsFacet, () => ({
      id: 'workspace.tabs',
      order: -100,
      Component: () =>
        createElement(Suspense, { fallback: null }, createElement(Tabs)),
    })),
    factory({
      create: () => {
        const tabs = createWorkspaceTabs()
        return {
          items: [provide(workspaceTabsService, tabs)],
          dispose: tabs.dispose,
        }
      },
    }),
  ],
  'workspace-definitions'
)
