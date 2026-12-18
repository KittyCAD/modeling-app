import { workspaceAreas } from '@src/lib/workspaces/matching'
import { projectKey } from '@src/lib/workspaces/projectDefinitions'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'
import {
  modeling,
  area,
  withFiles,
  newProjectHome,
  homePreview,
} from '@src/lib/workspaces/presets'
import {
  arrangementKey,
  createArrangement,
  leaves,
  revealArea,
  type Layout,
} from '@src/lib/workspaces/layout'
import type { useWorkspace } from '@src/lib/workspaces/useWorkspace'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { useSignals } from '@preact/signals-react/runtime'
import {
  isDictating,
  discardDictation,
} from '@src/lib/zookeeper/components/ComposerDictation'
import { useLayoutEffect, useEffect, useMemo, useRef, useState } from 'react'
import type {
  EditorsService,
  EditorAreaGroup,
} from '@src/lib/editors/registry/contract'
import { WorkspaceHost } from '@src/lib/workspaces/WorkspaceHost'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'
import { SceneConnectionPolicyContext } from '@src/lib/kcl/modeling/SceneConnectionPolicyContext'
import { createSceneConnectionHandoff } from '@src/lib/kcl/scene/connectionHandoff'

export interface ProjectPaneContext {
  active: EditorAreaGroup | undefined
}

export function useActiveAreaGroup(
  editors: EditorsService,
  opening: OpenProjectSession
) {
  useSignals()
  const views = editors.areaGroupsForProject(opening)
  const [activeId, setActiveId] = useState<symbol | undefined>(
    () => views.at(-1)?.id
  )
  const previous = useRef(views)
  const active = views.find(({ id }) => id === activeId) ?? views.at(-1)
  useEffect(() => {
    const added = views.findLast((view) => !previous.current.includes(view))
    previous.current = views
    if (added) setActiveId(added.id)
    else if (!views.some(({ id }) => id === activeId))
      setActiveId(views.at(-1)?.id)
  }, [views, activeId])

  const reveal = editors.areaToReveal.value
  useEffect(() => {
    if (reveal) setActiveId(reveal.id)
  }, [reveal])
  return active
}

export function ProjectLayout({
  opening,
  areas,
  selected,
  active,
  editors,
  settings,
  files: Files,
  projectLifetime,
}: {
  opening: OpenProjectSession
  areas: readonly AreaContribution[]
  selected?: ReturnType<typeof useWorkspace>
  active?: EditorAreaGroup
  editors: EditorsService
  settings: SettingsRegistryService
  projectLifetime: AbortSignal
  files: React.ComponentType<ProjectPaneContext>
}) {
  useSignals()
  const connectionPolicy = useMemo(
    () =>
      selected?.tabs?.connectionPolicy ??
      createSceneConnectionHandoff(projectLifetime),
    [projectLifetime, selected?.tabs]
  )
  useEffect(() => editors.attachDockedHost?.(), [editors])
  const values = settings.current.value
  const configs = values.layout.configs.currentSignal.value
  const bindings = selected?.bindings
  const saved =
    configs['project-shell-default']?.layout ?? configs.default?.layout
  const workspace = selected?.workspace
  // Project-defined Workspaces are private to their project. Home belongs
  // to the tab, including when Recent Chats changes the active project.
  const definition = workspace === newProjectHome ? homePreview : workspace
  const namespace = definition?.id.startsWith('shared.')
    ? projectKey(opening)
    : undefined
  const shared =
    definition && selected?.tabId
      ? selected.tabs?.arrangement(
          selected.tabId,
          arrangementKey(definition, namespace),
          () =>
            createArrangement(
              definition,
              definition.id === 'modeling' ? saved : undefined,
              undefined,
              () => bindings?.value ?? [],
              namespace
            )
        )
      : undefined

  // A new project starts with just the chat. Keep that temporary view out
  // of saved layouts until the user or Zookeeper opens Modeling.
  const arrangement =
    workspace === newProjectHome && selected?.tabId
      ? selected.tabs?.arrangement(selected.tabId, 'home.starting', () =>
          createArrangement(
            newProjectHome,
            undefined,
            {
              getItem: () => null,
              setItem: () => {},
            },
            () => bindings?.value ?? []
          )
        )
      : shared
  const startingLayout =
    arrangement !== shared && !arrangement?.arranging.value
      ? arrangement?.savedLayout()
      : undefined
  useLayoutEffect(() => {
    if (
      startingLayout &&
      leaves(startingLayout).some((item) => item.areaId === 'kcl.modeling') &&
      shared &&
      shared.savedLayout() !== startingLayout
    )
      shared.set(startingLayout)
  }, [shared, startingLayout])

  const [fallback, setFallback] = useState<Layout>(modeling)
  const available = active ? editors.areaState(active).value.available : []
  const layout =
    arrangement?.get() ??
    workspace?.layout ??
    (active && !available.some((a) => a.id === 'kcl.modeling')
      ? withFiles(area('code', 'file', 'editors.code'))
      : fallback)
  const hasComposer = areas.some(
    (area) => area.id === 'ttc' && area.scope === 'project'
  )
  useLayoutEffect(() => {
    if (!arrangement || !hasComposer || arrangement.arranging.peek()) return
    const root = arrangement.get()
    const listening = isDictating()
    if (leaves(root).some((item) => item.areaId === 'ttc')) {
      if (listening) arrangement.set(revealArea(root, 'ttc'))
      return
    }
    const collapsed = !listening && arrangement.composerWasRemoved()
    arrangement.set({
      kind: 'split',
      id: crypto.randomUUID(),
      direction: 'horizontal',
      sizes: [70, 30],
      children: [root, area(crypto.randomUUID(), 'project', 'ttc', collapsed)],
    })
  }, [arrangement, hasComposer])
  useEffect(() => {
    if (!arrangement || arrangement.arranging.value) return
    if (
      !leaves(arrangement.get()).some(
        (item) => item.areaId === 'ttc' && !item.collapsed
      )
    )
      discardDictation()
  }, [layout, arrangement, arrangement?.arranging.value])
  const update = (next: Layout) => {
    if (arrangement) {
      arrangement.set(next)
    } else setFallback(next)
  }
  const reveal = editors.areaToReveal.value
  const openCode = useRef(() => {})
  openCode.current = () => update(revealArea(layout, 'editors.code'))
  useEffect(() => {
    if (reveal?.areaId === 'editors.code') openCode.current()
  }, [reveal])
  return (
    <SceneConnectionPolicyContext.Provider value={connectionPolicy}>
      <WorkspaceHost
        key={workspace?.id}
        layout={layout}
        areas={workspaceAreas(areas, workspace?.id)}
        context={{
          scope: active ? 'file' : 'project',
          opening,
          active,
          Files,
          editors,
        }}
        revealHeaders={!values.layout.alwaysShowAreaHeaders.currentSignal.value}
        library={selected?.tabs?.library}
        arrangement={arrangement}
        update={update}
      />
    </SceneConnectionPolicyContext.Provider>
  )
}
