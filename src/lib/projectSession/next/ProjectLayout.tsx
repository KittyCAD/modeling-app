import { builtInAreas } from '@src/lib/workspaces/registry/areas'
import type {
  AreaContribution,
  AreaProps,
  PaneControl,
} from '@src/lib/workspaces/registry/contract'
import { modeling, area, withFiles } from '@src/lib/workspaces/presets'
import {
  createArrangement,
  togglePane,
  type Layout,
} from '@src/lib/workspaces/layout'
import type { useWorkspace } from '@src/lib/workspaces/useWorkspace'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { ModelExportTarget } from '@src/lib/kcl/modeling/modelExportActions'
import { useSignals } from '@preact/signals-react/runtime'
import { useEffect, useMemo, useRef, useState } from 'react'
import type {
  EditorsService,
  EditorAreaGroup,
} from '@src/lib/editors/registry/contract'
import { WorkspaceHost } from '@src/lib/workspaces/WorkspaceHost'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'
import type { CommandSystemService } from '@src/registry/contracts/commands'
import { selectCommand } from '@src/lib/commandUtils'
import {
  PROJECT_ARCHIVE_COMMAND,
  PROJECT_IMPORT_COMMAND,
} from '@src/lib/projectSession/registry/menuCommands'
import { isDesktop } from '@src/lib/isDesktop'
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
  controls,
  selected,
  active,
  editors,
  settings,
  commands,
  files: Files,
  modelExportTarget,
  projectLifetime,
}: {
  opening: OpenProjectSession
  areas?: readonly AreaContribution[]
  controls: readonly PaneControl[]
  selected?: ReturnType<typeof useWorkspace>
  active?: EditorAreaGroup
  editors: EditorsService
  settings: SettingsRegistryService
  commands: CommandSystemService
  modelExportTarget?: ModelExportTarget
  projectLifetime: AbortSignal
  files: React.ComponentType<AreaProps & ProjectPaneContext>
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
  const paneOpenBehavior = values.layout.paneOpenBehavior.currentSignal.value
  const showDebugPanel = values.debug.showPanel.currentSignal.value
  const saved =
    configs['project-shell-default']?.layout ?? configs.default?.layout
  const workspace = selected?.workspace
  const arrangement =
    workspace && selected?.tabId
      ? selected.tabs?.arrangement(selected.tabId, workspace.id, () =>
          createArrangement(
            workspace,
            workspace.id === 'modeling' ? saved : undefined,
            undefined,
            areas
          )
        )
      : undefined

  const [, redraw] = useState(0)
  const [fallback, setFallback] = useState<Layout>(modeling)
  const available = active ? editors.areaState(active).value.available : []
  const layout =
    arrangement?.get() ??
    workspace?.layout ??
    (active && !available.some((a) => a.id === 'kcl.modeling')
      ? withFiles(area('code', 'Code', 'code', 'file', 'editors.code'))
      : fallback)
  const update = (next: Layout) => {
    if (arrangement) {
      arrangement.set(next)
      redraw((n) => n + 1)
    } else setFallback(next)
  }
  const reveal = editors.areaToReveal.value
  const openCode = useRef(() => {})
  openCode.current = () =>
    update(togglePane(layout, 'code', paneOpenBehavior === 'single', true))
  useEffect(() => {
    if (reveal?.areaId === 'editors.code') openCode.current()
  }, [reveal])
  function command(id: PaneControl['command']) {
    switch (id) {
      case 'import':
        return {
          execute: () => selectCommand(commands.actor, PROJECT_IMPORT_COMMAND),
        }
      case 'archive':
        return {
          execute: () => selectCommand(commands.actor, PROJECT_ARCHIVE_COMMAND),
        }
      case 'commands':
        return { execute: () => commands.send({ type: 'Open' }) }
      case 'make':
      case 'export': {
        if (
          id === 'make' &&
          (!isDesktop() ||
            !settings.current.value.app.machineApi.currentSignal.value)
        )
          return
        const name = id === 'make' ? 'Make' : 'Export'
        return {
          disabled: modelExportTarget
            ? (modelExportTarget.disabledReason(name) ?? undefined)
            : 'Awaiting a connected Modeling Area',
          execute: () => {
            const command = modelExportTarget?.prepare(name)
            if (!command) return
            commands.send({ type: 'Open' })
            commands.send({ type: 'Select command', data: { command } })
          },
        }
      }
    }
  }
  return (
    <SceneConnectionPolicyContext.Provider value={connectionPolicy}>
      <WorkspaceHost
        key={workspace?.id}
        layout={layout}
        areas={
          selected?.tabs && areas ? areas : [...builtInAreas, ...available]
        }
        context={{
          scope: active ? 'file' : 'project',
          opening,
          active,
          Files,
          editors,
        }}
        controls={controls}
        command={command}
        debug={showDebugPanel}
        toggle={(id) =>
          update(togglePane(layout, id, paneOpenBehavior === 'single'))
        }
        resize={(id, sizes) => {
          const next = structuredClone(layout)
          function resize(node: Layout) {
            if (node.kind === 'area') return
            if (node.id === id) node.sizes = sizes
            else node.children.forEach(resize)
          }
          resize(next)
          update(next)
        }}
      />
    </SceneConnectionPolicyContext.Provider>
  )
}
