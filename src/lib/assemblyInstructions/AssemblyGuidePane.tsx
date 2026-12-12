import { useMemo } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import { PaneEmptyStateButton } from '@src/components/PaneEmptyStateButton'
import { LayoutPanel, LayoutPanelHeader } from '@src/components/layout/Panel'
import { assemblyGuideEntry } from '@src/lib/assemblyInstructions/guidePrompt'
import {
  generateAssemblyGuide,
  guideProgress,
} from '@src/lib/assemblyInstructions/generateGuide'
import { useApp } from '@src/lib/boot'
import fsZds from '@src/lib/fs-zds'
import { ProjectPage } from '@src/lib/javascriptPages/ProjectPage'
import type { PageEngine } from '@src/lib/javascriptPages/engine'
import type { AreaTypeComponentProps } from '@src/lib/layout/types'
import type { FileEntry } from '@src/lib/project'
import { listProjectFileEntries } from '@src/lib/projectSession/listProjectFileEntries'
import type { ZDSProject } from '@src/lib/projectSession/project'
import { zookeeperQuickPromptService } from '@src/lib/zookeeper/registry/contract'

function GenerateGuide({
  project,
  files,
  engine,
  entry,
  descriptionId,
}: {
  project: ZDSProject
  files: FileEntry[]
  engine: PageEngine
  entry: string
  descriptionId: string
}) {
  useSignals()
  const app = useApp()
  const service = app.registry.optional(zookeeperQuickPromptService)
  const status = service?.openFileStatus(entry) ?? 'unavailable'
  const availability = app.projectSession.storageFor(project.path)
    .writeAvailability.value
  const { phase, error } = guideProgress(project).value
  const message = !availability.writable
    ? availability.reason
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
        aria-describedby={descriptionId}
        disabled={
          phase !== 'idle' || status !== 'ready' || !availability.writable
        }
        onClick={() =>
          void generateAssemblyGuide(app, project, files, engine, entry)
        }
      >
        {
          {
            idle: 'Generate Assembly Guide',
            reading: 'Reading assembly…',
            generating: 'Generating assembly guide…',
            saving: 'Saving guide…',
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
}: AreaTypeComponentProps & { engine: PageEngine }) {
  useSignals()
  const app = useApp()
  const project = app.projectSignal.value
  const tree = project?.projectIORefSignal.value.children
  const files = useMemo(() => listProjectFileEntries(tree ?? []), [tree])
  const guide =
    project &&
    files.find(
      (file) => file.path === fsZds.join(project.path, assemblyGuideEntry)
    )
  const entry = project?.executingFileEntry.value?.path
  const descriptionId = layout.id + '-description'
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
      {project && guide ? (
        <ProjectPage
          key={guide.path}
          engine={engine}
          project={project}
          files={files}
          file={guide}
        />
      ) : (
        <div className="flex min-h-0 flex-col items-start gap-3 overflow-auto p-3 text-sm text-2">
          <p id={descriptionId} className="max-w-prose leading-snug">
            Zookeeper turns your model into a step-by-step 3D guide showing how
            the parts fit together.
          </p>
          {project && entry && /\.kcl$/i.test(entry) ? (
            <GenerateGuide
              key={entry}
              engine={engine}
              project={project}
              files={files}
              entry={entry}
              descriptionId={descriptionId}
            />
          ) : (
            <p role="status">Open a KCL assembly to generate a guide.</p>
          )}
        </div>
      )}
    </LayoutPanel>
  )
}
