import { getProjectContents } from '@src/lib/projectSession/next/contents'
import { isErr } from '@src/lib/trap'
import { batch, computed, signal, type Signal } from '@preact/signals-core'
import fsZds from '@src/lib/fs-zds'
import type { Project } from '@src/lib/projectSession/next/types'
import type { FileEntry } from '@src/lib/project'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type {
  OpenProjectSession,
  ProjectSessionService,
} from '@src/lib/projectSession/next/contract'

/** Internal writable counterpart of `OpenProjectSession`; its public type exposes `project` as a `ReadonlySignal`. */
interface MutableProjectSession extends OpenProjectSession {
  readonly project: Signal<Project>
}

type ProjectStorage = Pick<
  FileOperationsRegistryService,
  'readFile' | 'writeFile' | 'stat' | 'readDirectory'
>

/**
 * Capture the root and write grant for an `OpenProjectSession`. Each file method
 * resolves its argument against this root, so switching project selection cannot
 * redirect an existing `files.readBytes` or `files.write` call into another project.
 */
function createSession(
  project: Project,
  storage: ProjectStorage,
  lifetime: AbortSignal
): MutableProjectSession {
  const root = project.contents.path
  const canWrite = project.metadata.readWriteAccess

  function filePath(relativePath: string): string | Error {
    if (
      !relativePath ||
      relativePath.startsWith('/') ||
      relativePath.startsWith('\\') ||
      /^[a-zA-Z]:/.test(relativePath)
    )
      return new Error('Expected a project-relative file path')
    const path = fsZds.resolve(root, relativePath)
    const relative = fsZds.relative(root, path)
    if (
      !relative ||
      relative === '..' ||
      relative.startsWith(`..${fsZds.sep}`)
    ) {
      return new Error('File path must stay within its project')
    }
    return path
  }
  const readBytes = async (relativePath: string) => {
    const path = filePath(relativePath)
    if (path instanceof Error) return Promise.reject(path)
    return storage.readFile(path)
  }

  return {
    signal: lifetime,
    project: signal(project),
    files: {
      readBytes,
      read: async (relativePath) =>
        new TextDecoder().decode(await readBytes(relativePath)),
      write: async (relativePath, contents) => {
        if (!canWrite) return Promise.reject(new Error('Project is read-only'))
        const path = filePath(relativePath)
        if (path instanceof Error) return Promise.reject(path)
        await storage.writeFile(path, contents)
      },
    },
  }
}

/**
 * Select project data without acquiring editor resources or changing the legacy session.
 * Replacing or clearing the selection leaves captured sessions usable against their original root.
 * File capabilities are captured at construction; reads and writes happen only on request.
 */
export function createProjectSessionService(
  storage: ProjectStorage
): ProjectSessionService {
  const currentSession = signal<MutableProjectSession | undefined>(undefined)
  let lifetime: AbortController | undefined
  let contentsRevision = 0
  const currentProject = computed(() => currentSession.value?.project.value)
  return {
    currentSession,
    currentProject,
    listFiles: () => {
      const files: FileEntry[] = []
      const visit = (entries: readonly FileEntry[]) => {
        for (const entry of entries) {
          if (entry.children === null) files.push(entry)
          else visit(entry.children)
        }
      }
      visit(currentProject.value?.contents.children ?? [])
      return files
    },
    openProject: (project) => {
      const previous = lifetime
      const nextLifetime = new AbortController()
      const next = createSession(project, storage, nextLifetime.signal)
      batch(() => {
        lifetime = nextLifetime
        currentSession.value = next
        previous?.abort()
      })
      return next
    },
    updateProject: (session, project) => {
      const current = currentSession.peek()
      if (current !== session || current.signal.aborted)
        return new Error('The project opening is no longer active')
      const previous = current.project.peek()
      if (
        previous.contents.path !== project.contents.path ||
        previous.storage?.projectId !== project.storage?.projectId
      )
        return new Error('A snapshot cannot change the project identity')
      contentsRevision++
      current.project.value = project
    },
    refreshContents: async (session) => {
      if (currentSession.peek() !== session || session.signal.aborted) return
      const revision = ++contentsRevision
      try {
        const contents = await getProjectContents(
          storage,
          session.project.peek().contents.path,
          session.signal
        )
        const current = currentSession.peek()
        if (
          current !== session ||
          session.signal.aborted ||
          revision !== contentsRevision
        )
          return
        current.project.value = { ...current.project.peek(), contents }
      } catch (cause) {
        if (
          currentSession.peek() !== session ||
          session.signal.aborted ||
          revision !== contentsRevision
        )
          return
        return isErr(cause)
          ? cause
          : new Error('Unable to refresh project files', { cause })
      }
    },
    updateMetadata: (session, metadata) => {
      const current = currentSession.peek()
      if (current !== session || current.signal.aborted) return
      const project = current.project.peek()
      current.project.value = {
        ...project,
        metadata: { ...project.metadata, ...metadata },
      }
    },
    closeProject: () => {
      const previous = lifetime
      batch(() => {
        lifetime = undefined
        currentSession.value = undefined
        previous?.abort()
      })
    },
  }
}
