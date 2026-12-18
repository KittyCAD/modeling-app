import type { ProjectWorkspaceSelection } from '@src/lib/workspaces/projectWorkspace'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'

import { createArrangement } from '@src/lib/workspaces/layout'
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
  areaKeys,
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
  areaKeys?: ProjectShellInputs['areaKeys']['value']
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
  const layout = arrangement?.get()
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
      areaKeys={areaKeys}
      key={workspace?.id}
      layout={layout}
      companions={companions}
      arrangement={arrangement}
      areas={areas}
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
