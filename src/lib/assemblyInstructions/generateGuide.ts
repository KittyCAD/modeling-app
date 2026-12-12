import {
  effect,
  signal as createSignal,
  type Signal,
} from '@preact/signals-core'
import type { App } from '@src/lib/app'
import {
  assemblyGuideEntry,
  assemblyGuidePrompt,
  parseGuideReply,
} from '@src/lib/assemblyInstructions/guidePrompt'
import { readAssembly } from '@src/lib/assemblyInstructions/model'
import { saveAssemblyGuide } from '@src/lib/assemblyInstructions/saveGuide'
import fsZds from '@src/lib/fs-zds'
import type { PageEngine } from '@src/lib/javascriptPages/engine'
import { projectPageSources } from '@src/lib/javascriptPages/projectPageSources'
import { getRelativePathIfContained, toWebSafePath } from '@src/lib/paths'
import type { FileEntry } from '@src/lib/project'
import type { ZDSProject } from '@src/lib/projectSession/project'
import { isErr } from '@src/lib/trap'
import { zookeeperQuickPromptService } from '@src/lib/zookeeper/registry/contract'

type Progress = {
  phase: 'idle' | 'reading' | 'generating' | 'saving'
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
  app: App,
  project: ZDSProject,
  files: FileEntry[],
  engine: PageEngine,
  entry: string
) {
  const editor = project.executingEditor.peek()
  const relative = getRelativePathIfContained(project.path, entry)
  const service = app.registry.optional(zookeeperQuickPromptService)
  const progress = guideProgress(project)
  if (
    !editor ||
    editor.path !== entry ||
    !relative ||
    !service ||
    progress.peek().phase !== 'idle'
  )
    return
  const assembly = toWebSafePath(relative)
  const storage = app.projectSession.storageFor(project.path)
  const controller = new AbortController()
  const { signal } = controller
  const stop = effect(() => {
    if (app.projectSignal.value !== project) controller.abort()
  })
  const fail = (error: unknown) => {
    progress.value = {
      phase: 'idle',
      error: signal.aborted
        ? undefined
        : isErr(error)
          ? error.message
          : String(error),
    }
  }
  progress.value = { phase: 'reading' }
  try {
    const sources = projectPageSources(project, files, app.fileOperations)
    const geometry = await engine.geometry({
      ...sources,
      src: entry,
      contents: editor.code,
      signal,
    })
    signal.throwIfAborted()
    if (isErr(geometry)) return fail(geometry)
    const model = await readAssembly(geometry.bytes, geometry.owners)
    const parts = [...model.parts.values()].map(({ id, center, size }) => ({
      id,
      center,
      size,
    }))
    model.dispose()
    signal.throwIfAborted()
    if (project.executingEditor.peek() !== editor)
      return fail(
        'The active KCL file changed. Generate the guide from the intended assembly.'
      )
    if (
      !(await app.fileOperations.exists(
        fsZds.join(project.path, assemblyGuideEntry)
      ))
    ) {
      signal.throwIfAborted()
      progress.value = { phase: 'generating' }
      const reply = await service.requestFromOpenFile(
        entry,
        assemblyGuidePrompt(assembly, parts),
        signal
      )
      signal.throwIfAborted()
      if (isErr(reply)) return fail(reply)
      const guide = parseGuideReply(reply, parts)
      if (isErr(guide)) return fail(guide)
      progress.value = { phase: 'saving' }
      await saveAssemblyGuide(storage, assembly, guide, signal)
    }
    signal.throwIfAborted()
    await app.projectSession.refreshProject()
    progress.value = { phase: 'idle' }
  } catch (error) {
    fail(error)
  } finally {
    stop()
  }
}
