import { workspaceAreas } from '@src/lib/workspaces/matching'
import { area, newProjectHome } from '@src/lib/workspaces/presets'
import {
  isDictating,
  discardDictation,
} from '@src/lib/zookeeper/components/ComposerDictation'
import type { ProjectWorkspaceSelection } from '@src/lib/workspaces/projectWorkspace'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'

import {
  createArrangement,
  leaves,
  revealArea,
} from '@src/lib/workspaces/layout'
import {
  resolveWorkspace,
  type WorkspaceCandidate,
} from '@src/lib/workspaces/matching'
import fsZds from '@src/lib/fs-zds'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { useSignals } from '@preact/signals-react/runtime'
import { useLayoutEffect, useEffect, useMemo, useRef } from 'react'
import type {
  EditorsService,
  EditorAreaGroup,
} from '@src/lib/editors/registry/contract'
import type { ProjectShellInputs } from '@src/lib/projectSession/next/shellInputs'
import { WorkspaceHost } from '@src/lib/workspaces/WorkspaceHost'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'

export function ProjectLayout({
  selected,
  opening,
  visibility,
  areas,
  companions,
  definitions,
  active,
  editors,
  settings,
}: {
  selected?: ProjectWorkspaceSelection
  opening: OpenProjectSession
  visibility?: ProjectShellInputs['visibility']['value']
  companions?: ProjectShellInputs['companions']['value']
  areas: readonly AreaContribution[]
  definitions: readonly WorkspaceCandidate[]
  active?: EditorAreaGroup
  editors: EditorsService
  settings: SettingsRegistryService
}) {
  useSignals()
  const values = settings.current.value
  const configs = values.layout.configs.currentSignal.value
  const project = opening.project.value
  const ref = project.storage
    ? { kind: 'cloud' as const, id: project.storage.projectId }
    : { kind: 'local' as const, path: project.contents.path }
  const workspace = selected?.tabs
    ? selected.workspace
    : resolveWorkspace(definitions, {
        tab: active
          ? {
              scope: 'file',
              file: {
                project: ref,
                path: fsZds.relative(
                  project.contents.path,
                  active.editor.src.value ?? project.contents.path
                ),
              },
            }
          : { scope: 'project', project: ref },
        ...active?.editor.classification.value,
        available: active ? editors.areaState(active).value.available : [],
      })
  const saved =
    configs['project-shell-default']?.layout ?? configs.default?.layout
  const contributions = useRef(areas)
  contributions.current = areas
  const fallback = useMemo(
    () =>
      !selected?.arrangement && workspace
        ? createArrangement(
            workspace,
            workspace.id === 'modeling' ? saved : undefined,
            undefined,
            () => contributions.current
          )
        : undefined,
    [workspace, saved, selected?.arrangement]
  )
  const arrangement = selected?.arrangement ?? fallback
  useLayoutEffect(
    () => arrangement && visibility?.attach(arrangement),
    [arrangement, visibility]
  )
  const shared = selected?.shared
  const layout = arrangement?.get()
  const startingLayout =
    workspace === newProjectHome &&
    arrangement !== shared &&
    !arrangement?.arranging.value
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
  const reveal = editors.areaToReveal.value
  useEffect(() => {
    if (
      !reveal?.areaId ||
      reveal.id !== active?.id ||
      !arrangement ||
      !visibility
    )
      return
    const target = areas.find(
      (area) => area.id === reveal.areaId && area.scope === 'file'
    )
    if (target && editors.consumeAreaReveal?.(reveal))
      visibility.setOpen(target, true)
  }, [reveal, arrangement, active, editors, areas, visibility])
  if (!arrangement || !layout)
    return <p role="status">No compatible Workspace is available.</p>
  return (
    <WorkspaceHost
      key={workspace?.id}
      layout={layout}
      companions={companions}
      arrangement={arrangement}
      areas={workspaceAreas(areas, workspace?.id)}
      library={selected?.tabs?.library}
      context={{
        scope: active ? 'file' : 'project',
        openFile: selected?.tabs ? selected.openFile : undefined,
        sceneLifetime: selected?.tabs?.sceneLifetime,
        opening,
        active,
        editors,
      }}
      update={arrangement.set}
    />
  )
}
