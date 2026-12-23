import { signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import type {
  EditorAreaGroup,
  EditorsService,
} from '@src/lib/editors/registry/contract'
import fsZds from '@src/lib/fs-zds'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import {
  type AreaCapture,
  AreaCaptureContext,
} from '@src/lib/workspaces/AreaCaptureContext'
import { createArrangement } from '@src/lib/workspaces/layout'
import {
  resolveWorkspace,
  type WorkspaceCandidate,
  workspaceAreas,
} from '@src/lib/workspaces/matching'
import type { ProjectWorkspaceSelection } from '@src/lib/workspaces/projectWorkspace'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'
import type { WorkspaceShellInputs } from '@src/lib/workspaces/registry/shellInputs'
import { WorkspaceHost } from '@src/lib/workspaces/WorkspaceHost'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'
import { useLayoutEffect, useMemo, useRef } from 'react'

export function ProjectLayout({
  selected,
  opening,
  visibility,
  areas,
  reports,
  companions,
  definitions,
  active,
  editors,
  settings,
}: {
  selected?: ProjectWorkspaceSelection
  opening: OpenProjectSession
  visibility?: WorkspaceShellInputs['visibility']['value']
  reports?: WorkspaceShellInputs['reports']
  companions?: WorkspaceShellInputs['companions']['value']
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
  const editorId = active?.editor.id
  const capture = useMemo(
    () => editorId && { editorId, source: signal<AreaCapture>() },
    [editorId]
  )
  const layout = arrangement?.get()
  if (!arrangement || !layout)
    return <p role="status">No compatible Workspace is available.</p>
  return (
    <AreaCaptureContext.Provider value={capture}>
      <WorkspaceHost
        key={workspace?.id}
        layout={layout}
        reports={reports}
        companions={companions}
        arrangement={arrangement}
        areas={workspaceAreas(areas, workspace)}
        tabs={selected?.tabs}
        selection={selected?.tabs?.selection}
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
    </AreaCaptureContext.Provider>
  )
}
