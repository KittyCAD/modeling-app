import type { AreaContribution } from '@src/lib/workspaces/registry/contract'

import { createArrangement, revealArea } from '@src/lib/workspaces/layout'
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

export interface ProjectPaneContext {
  active: EditorAreaGroup | undefined
}

export function ProjectLayout({
  opening,
  visibility,
  areas,
  definitions,
  active,
  editors,
  settings,
  files: Files,
}: {
  opening: OpenProjectSession
  visibility?: ProjectShellInputs['visibility']['value']
  areas: readonly AreaContribution[]
  definitions: readonly WorkspaceCandidate[]
  active?: EditorAreaGroup
  editors: EditorsService
  settings: SettingsRegistryService
  files: React.ComponentType<ProjectPaneContext>
}) {
  useSignals()
  const values = settings.current.value
  const configs = values.layout.configs.currentSignal.value
  const project = opening.project.value
  const ref = project.storage
    ? { kind: 'cloud' as const, id: project.storage.projectId }
    : { kind: 'local' as const, path: project.contents.path }
  const workspace = resolveWorkspace(definitions, {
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
  const arrangement = useMemo(
    () =>
      workspace &&
      createArrangement(
        workspace,
        workspace.id === 'modeling' ? saved : undefined,
        undefined,
        () => contributions.current
      ),
    [workspace, saved]
  )
  useLayoutEffect(
    () => arrangement && visibility?.attach(arrangement),
    [arrangement, visibility]
  )
  const layout = arrangement?.get()
  const reveal = editors.areaToReveal.value
  useEffect(() => {
    if (
      reveal?.areaId &&
      reveal.id === active?.id &&
      arrangement &&
      editors.consumeAreaReveal?.(reveal)
    )
      arrangement.set(revealArea(arrangement.get(), reveal.areaId))
  }, [reveal, arrangement, active, editors])
  if (!arrangement || !layout)
    return <p role="status">No compatible Workspace is available.</p>
  return (
    <WorkspaceHost
      key={workspace?.id}
      layout={layout}
      areas={areas}
      context={{
        scope: active ? 'file' : 'project',
        opening,
        active,
        Files,
        editors,
      }}
      update={arrangement.set}
    />
  )
}
