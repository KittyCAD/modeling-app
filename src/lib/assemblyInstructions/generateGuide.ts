import {
  effect,
  signal as createSignal,
  type Signal,
  type ReadonlySignal,
} from '@preact/signals-core'
import type { CapabilityOf } from 'plankton'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { ProjectSessionService } from '@src/registry/contracts/projectSession'
import {
  assemblyGuideEntry,
  assemblyGuideRequest,
  type GuideOptions,
} from '@src/lib/assemblyInstructions/guidePrompt'
import { readAssembly } from '@src/lib/assemblyInstructions/model'
import type { GuideSources } from '@src/lib/assemblyInstructions/markdownGuide'
import fsZds from '@src/lib/fs-zds'
import type { PageEngine } from '@src/lib/javascriptPages/engine'
import { projectPageSources } from '@src/lib/javascriptPages/projectPageSources'
import { getRelativePathIfContained, toWebSafePath } from '@src/lib/paths'
import type { FileEntry } from '@src/lib/project'
import type { ZDSProject } from '@src/lib/projectSession/project'
import { isErr } from '@src/lib/trap'
import type { zookeeperQuickPromptService } from '@src/lib/zookeeper/registry/contract'

export type GuideAuthoring = {
  session: ReadonlySignal<ProjectSessionService | undefined>
  operations: ReadonlySignal<FileOperationsRegistryService | undefined>
  zookeeper: ReadonlySignal<
    CapabilityOf<typeof zookeeperQuickPromptService> | undefined
  >
  lifetime: AbortSignal
}

type Progress = {
  phase: 'idle' | 'reading' | 'generating'
  error?: string
}
// A generation belongs to the open project. Closing the pane keeps it running; switching projects cancels it.
const jobs = new WeakMap<ZDSProject, Signal<Progress>>()

export function guideProgress(project: ZDSProject) {
  let progress = jobs.get(project)
  if (!progress) {
    progress = createSignal<Progress>({ phase: 'idle' })
    jobs.set(project, progress)
  }
  return progress
}

export async function generateAssemblyGuide(
  authoring: GuideAuthoring,
  project: ZDSProject,
  files: FileEntry[],
  engine: Pick<PageEngine, 'geometry'>,
  entry: string
) {
  const editor = project.executingEditor.peek()
  const relative = getRelativePathIfContained(project.path, entry)
  const service = authoring.zookeeper.peek()
  const session = authoring.session.peek()
  const operations = authoring.operations.peek()
  const progress = guideProgress(project)
  if (
    !editor ||
    editor.path !== entry ||
    !relative ||
    !service ||
    !session ||
    !operations ||
    authoring.lifetime.aborted ||
    session.project.peek() !== project ||
    progress.peek().phase !== 'idle'
  )
    return
  const assembly = toWebSafePath(relative)
  const controller = new AbortController()
  const signal = AbortSignal.any([controller.signal, authoring.lifetime])
  const reset = () => {
    progress.value = { phase: 'idle' }
  }
  signal.addEventListener('abort', reset, { once: true })
  progress.value = { phase: 'reading' }
  const stop = effect(() => {
    if (
      session.project.value !== project ||
      authoring.session.value !== session ||
      authoring.operations.value !== operations ||
      authoring.zookeeper.value !== service
    )
      controller.abort()
  })
  const fail = (error: unknown) => {
    if (!signal.aborted)
      progress.value = {
        phase: 'idle',
        error: isErr(error) ? error.message : String(error),
      }
  }
  try {
    const sources = projectPageSources(project, files, operations)
    const request = await prepareGuideRequest(
      sources,
      engine,
      entry,
      editor.code,
      assembly,
      signal
    )
    signal.throwIfAborted()
    if (isErr(request)) return fail(request)
    const guidePath = fsZds.join(project.path, assemblyGuideEntry)
    if (!(await operations.exists(guidePath))) {
      signal.throwIfAborted()
      if (project.executingEditor.peek() !== editor)
        return fail(
          'The active KCL file changed. Generate the guide from the intended assembly.'
        )
      progress.value = { phase: 'generating' }
      const { prompt, attachments } = request
      const error = await service.requestFromOpenFile(
        entry,
        prompt,
        attachments,
        signal
      )
      signal.throwIfAborted()
      if (isErr(error)) return fail(error)
      if (!(await operations.exists(guidePath)))
        return fail(
          'Zookeeper finished without creating ' +
            assemblyGuideEntry +
            '. Check the project conversation and try again.'
        )
    }
    signal.throwIfAborted()
    await session.refreshProject()
    if (!signal.aborted) reset()
  } catch (error) {
    fail(error)
  } finally {
    stop()
    signal.removeEventListener('abort', reset)
  }
}

export async function prepareGuideRequest(
  sources: GuideSources,
  engine: Pick<PageEngine, 'geometry'>,
  entry: string,
  contents: string,
  assembly: string,
  signal: AbortSignal,
  options?: GuideOptions
) {
  const geometry = await engine.geometry({
    ...sources,
    src: entry,
    contents,
    signal,
  })
  signal.throwIfAborted()
  if (isErr(geometry)) return geometry
  const model = await readAssembly(geometry.bytes, geometry.owners)
  const parts = [...model.parts.values()].map(({ id, center, size }) => ({
    id,
    center,
    size,
  }))
  model.dispose()
  signal.throwIfAborted()
  return assemblyGuideRequest(assembly, parts, options)
}
