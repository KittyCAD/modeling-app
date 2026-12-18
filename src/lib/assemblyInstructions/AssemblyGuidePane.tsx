import type { ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { useMemo } from 'react'
import { LayoutPanel, LayoutPanelHeader } from '@src/components/layout/Panel'
import { activeTextFileEdit } from '@src/lib/activeTextFile'
import { GuideBrowser } from '@src/lib/assemblyInstructions/GuideBrowser'
import { ChooseAssemblyProject } from '@src/lib/assemblyInstructions/GuideWelcome'
import type { PageEngine } from '@src/lib/javascriptPages/engine'
import { projectPageSources } from '@src/lib/javascriptPages/projectPageSources'
import type { AreaTypeComponentProps } from '@src/lib/layout/types'
import { listProjectFileEntries } from '@src/lib/projectSession/listProjectFileEntries'
import type { ZDSProject } from '@src/lib/projectSession/project'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { ProjectSessionService } from '@src/registry/contracts/projectSession'

export default function AssemblyGuidePane({
  layout,
  onClose,
  engine,
  session,
  operations,
}: AreaTypeComponentProps & {
  engine: PageEngine
  session: ReadonlySignal<ProjectSessionService | undefined>
  operations: ReadonlySignal<FileOperationsRegistryService | undefined>
}) {
  useSignals()
  const project = session.value?.project.value
  const files = operations.value
  return (
    <LayoutPanel
      id={layout.id + '-pane'}
      title={layout.label}
      className="min-h-0"
    >
      <LayoutPanelHeader
        id={layout.id}
        title={layout.label}
        onClose={onClose}
        icon="file"
      />
      {!project ? (
        <ChooseAssemblyProject />
      ) : files ? (
        <AssemblyGuideBody
          key={project.path}
          project={project}
          operations={files}
          engine={engine}
        />
      ) : (
        <p className="p-3" role="status">
          Waiting for project files…
        </p>
      )}
    </LayoutPanel>
  )
}

function AssemblyGuideBody({
  project,
  operations,
  engine,
}: {
  project: ZDSProject
  engine: PageEngine
  operations: FileOperationsRegistryService
}) {
  useSignals()
  const tree = project.projectIORefSignal.value.children
  const editor = project.executingEditor.value
  const generation = editor?.engineSceneGenerationSignal.value
  const sources = useMemo(
    () =>
      projectPageSources(
        project,
        listProjectFileEntries(tree ?? []),
        operations
      ),
    [project, tree, operations]
  )
  const edit = activeTextFileEdit.value
  const revision = useMemo(
    () => ({ edit, editor, generation }),
    [edit, editor, generation]
  )
  return (
    <GuideBrowser
      entries={tree ?? []}
      sources={sources}
      engine={engine}
      operations={operations}
      revision={revision}
    />
  )
}
