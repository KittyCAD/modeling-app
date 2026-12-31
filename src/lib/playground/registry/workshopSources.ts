import type { EditorsService } from '@src/lib/editors/registry/contract'
import fsZds from '@src/lib/fs-zds'
import {
  getRelativePathIfContained,
  isExtensionARelevantExtension,
  normalizeFilesystemPathForComparison,
} from '@src/lib/paths'
import type {
  OpenProjectSession,
  ProjectSourceSnapshot,
} from '@src/lib/projectSession/next/contract'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { createProjectSources } from '@src/lib/projectSession/next/sources'
import { getProjectContents } from '@src/lib/projectSession/next/utils'
import type { EditorSave } from '@src/lib/save/registry/contract'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'

export type WorkshopSourceInputs = {
  root: string
  src: string
  files: Pick<
    FileOperationsRegistryService,
    'readDirectory' | 'readFile' | 'stat'
  >
  editors?: Pick<EditorsService, 'editors' | 'openingFor'>
  save?: Pick<EditorSave, 'state'>
  extensions: readonly string[]
}

export function watchWorkshopSources(
  { root, src, files, editors, save, extensions }: WorkshopSourceInputs,
  onChange: () => void
) {
  const lifetime = new AbortController()
  const supported = extensions
    .map((ext) => ext.toLowerCase().replace(/^\./, ''))
    .filter((ext) => ext !== 'md')
  const normalize = normalizeFilesystemPathForComparison
  const visible = (path: string) => {
    const relative = getRelativePathIfContained(root, path)
    return (
      !!relative &&
      !relative.split(fsZds.sep).some((name) => name.startsWith('.'))
    )
  }
  const relevant = (path: string) =>
    visible(path) &&
    (normalize(path) === normalize(src) ||
      isExtensionARelevantExtension(path, supported))

  // Reading another tab's project must not select it or replace its saved tree.
  const projects = createProjectSessionService({
    readFile: files.readFile,
    writeFile: () =>
      Promise.reject(new Error('Workshop previews are read-only.')),
  })
  const documents = () =>
    editors?.editors.value.filter((editor) => {
      if (editor.binary || editor.signal.aborted) return false
      const owner = editors.openingFor(editor)
      if (!owner || owner.signal.aborted) return false
      const project = owner.project.value
      if (
        project.version ||
        project.storage ||
        normalize(project.contents.path) !== normalize(root)
      )
        return false
      const path = editor.src.value
      if (!path || !relevant(path)) return false
      // Clean editors can be suspended in the background while another app saves.
      const state = save?.state(editor).value
      return !state || state.dirty || state.saving
    }) ?? []
  const sources = createProjectSources(() => projects, documents)
  let timer: ReturnType<typeof setTimeout> | undefined
  const invalidate = () => {
    if (lifetime.signal.aborted) return
    clearTimeout(timer)
    timer = setTimeout(onChange, 180)
  }
  // A fresh disk scan opens a private session. Only editor changes within that
  // session should schedule another capture.
  let previous: OpenProjectSession | undefined | null = null
  const stop = sources.revision.subscribe(() => {
    const session = projects.currentSession.peek()
    if (previous === session) invalidate()
    previous = session
  })
  const electron = window.electron
  const key = crypto.randomUUID()
  electron?.watchFileOn(
    root,
    key,
    (event, path) => {
      if (event === 'addDir' || event === 'unlinkDir') {
        if (path === root || visible(path)) invalidate()
      } else if (relevant(path)) invalidate()
    },
    { depth: Infinity }
  )

  async function capture(request: AbortSignal): Promise<ProjectSourceSnapshot> {
    const signal = AbortSignal.any([lifetime.signal, request])
    signal.throwIfAborted()
    const inputs = new Set<string>()
    const contents = await getProjectContents(
      {
        readDirectory: async (path) =>
          (await files.readDirectory(path)).filter(
            (name) => !name.startsWith('.')
          ),
        stat: async (path, options) => {
          const entry = await files.stat(path, options)
          if (entry.kind === 'file' && relevant(path)) inputs.add(path)
          return entry
        },
      },
      root,
      signal
    )
    signal.throwIfAborted()
    if (!inputs.has(src))
      return Promise.reject(
        new Error('The workshop entrypoint is unavailable.')
      )
    const session = projects.openProject({
      contents,
      metadata: { title: contents.name, readWriteAccess: false },
    })
    const entry = documents().find((editor) => editor.src.peek() === src)
    const text =
      entry?.contents.peek() ??
      (await session.files.read(fsZds.relative(root, src)))
    signal.throwIfAborted()
    const snapshot = await sources.capture({
      document: { src, contents: text },
      unnamedPath: 'main.kcl',
      signal,
      include: (path) => inputs.has(path),
    })
    signal.throwIfAborted()
    if (snapshot instanceof Error) return Promise.reject(snapshot)
    return snapshot
  }

  return {
    capture,
    dispose() {
      if (lifetime.signal.aborted) return
      lifetime.abort()
      clearTimeout(timer)
      stop()
      electron?.watchFileOff(root, key)
      projects.closeProject()
    },
  }
}
