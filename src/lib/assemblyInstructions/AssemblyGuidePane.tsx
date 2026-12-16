import { useMemo } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import { PaneEmptyStateButton } from '@src/components/PaneEmptyStateButton'
import { LayoutPanel, LayoutPanelHeader } from '@src/components/layout/Panel'
import { assemblyGuideEntry } from '@src/lib/assemblyInstructions/guidePrompt'
import {
  generateAssemblyGuide,
  guideProgress,
  type GuideAuthoring,
} from '@src/lib/assemblyInstructions/generateGuide'
import fsZds from '@src/lib/fs-zds'
import { ProjectPage } from '@src/lib/javascriptPages/ProjectPage'
import type { PageEngine } from '@src/lib/javascriptPages/engine'
import type { AreaTypeComponentProps } from '@src/lib/layout/types'
import type { FileEntry } from '@src/lib/project'
import { listProjectFileEntries } from '@src/lib/projectSession/listProjectFileEntries'
import type { ZDSProject } from '@src/lib/projectSession/project'
import { GuideWelcome } from '@src/lib/assemblyInstructions/GuideWelcome'

function GenerateGuide({
  authoring,
  project,
  files,
  engine,
  entry,
  descriptionId,
}: {
  authoring: GuideAuthoring
  project: ZDSProject
  files: FileEntry[]
  engine: PageEngine
  entry: string
  descriptionId: string
}) {
  useSignals()
  const service = authoring.zookeeper.value
  const status = service?.openFileStatus(entry) ?? 'unavailable'
  const availability = authoring.session.value?.storageFor(project.path)
    .writeAvailability.value
  const { phase, error } = guideProgress(project).value
  const filesAvailable = !!authoring.operations.value
  const message = !filesAvailable
    ? 'Waiting for project files…'
    : !availability?.writable
      ? availability?.reason
      : !service
        ? 'Enable Zookeeper in Settings to generate a guide.'
        : status === 'unavailable'
          ? 'Connect Zookeeper to this project to generate a guide.'
          : status === 'busy' && phase === 'idle'
            ? 'Zookeeper is working on this project.'
            : undefined
  return (
    <>
      <PaneEmptyStateButton
        icon="sparkles"
        className="max-w-full"
        aria-describedby={descriptionId}
        disabled={
          phase !== 'idle' ||
          status !== 'ready' ||
          !availability?.writable ||
          !filesAvailable
        }
        onClick={() =>
          void generateAssemblyGuide(authoring, project, files, engine, entry)
        }
      >
        {
          {
            idle: 'Generate Assembly Guide',
            reading: 'Reading assembly…',
            generating: 'Generating assembly guide…',
          }[phase]
        }
      </PaneEmptyStateButton>
      {error ? (
        <p role="alert">{error}</p>
      ) : (
        message && <p role="status">{message}</p>
      )}
    </>
  )
}

export default function AssemblyGuidePane({
  layout,
  onClose,
  engine,
  authoring,
}: AreaTypeComponentProps & { engine: PageEngine; authoring: GuideAuthoring }) {
  useSignals()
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
      <AssemblyGuideBody
        project={authoring.session.value?.project.value}
        engine={engine}
        authoring={authoring}
      />
    </LayoutPanel>
  )
}

function AssemblyGuideBody({
  project,
  engine,
  authoring,
}: {
  project: ZDSProject | undefined
  engine: PageEngine
  authoring: GuideAuthoring
}) {
  useSignals()
  const tree = project?.projectIORefSignal.value.children
  const files = useMemo(() => listProjectFileEntries(tree ?? []), [tree])
  const guide =
    project &&
    (files.find(
      (file) => file.path === fsZds.join(project.path, assemblyGuideEntry)
    ) ??
      files.find(
        (file) =>
          file.path === fsZds.join(project.path, 'instructions/assembly.js')
      ))
  const entry = project?.executingFileEntry.value?.path
  return project && guide ? (
    <ProjectPage
      key={guide.path}
      engine={engine}
      project={project}
      files={files}
      file={guide}
    />
  ) : (
    <GuideWelcome>
      {(descriptionId) =>
        project && entry && /\.kcl$/i.test(entry) ? (
          <GenerateGuide
            authoring={authoring}
            key={entry}
            engine={engine}
            project={project}
            files={files}
            entry={entry}
            descriptionId={descriptionId}
          />
        ) : (
          <p role="status">Open a KCL assembly to generate a guide.</p>
        )
      }
    </GuideWelcome>
  )
}
