import {
  applyProjectFileMutation,
  listProjectFiles,
} from '@src/lib/projectSession/next/fileTree'
import { isErr } from '@src/lib/trap'
import { batch, computed, signal, type Signal } from '@preact/signals-core'
import fsZds from '@src/lib/fs-zds'
import type { ProjectSource } from '@src/lib/projectSession/address'
import { projectOrigin, type Project } from '@src/lib/projectSession/next/types'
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
  'readFile' | 'writeFile'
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
  const currentProject = signal(project)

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
    project: currentProject,
    files: {
      readBytes,
      read: async (relativePath) =>
        new TextDecoder().decode(await readBytes(relativePath)),
      write: async (relativePath, contents) => {
        if (!currentProject.peek().metadata.readWriteAccess)
          return Promise.reject(new Error('Project is read-only'))
        const path = filePath(relativePath)
        if (path instanceof Error) return Promise.reject(path)
        await storage.writeFile(path, contents)
      },
    },
  }
}

function matchesSource(project: Project, source: ProjectSource) {
  const origin = projectOrigin(project)
  if (source.type === 'local')
    return (
      origin.type === 'local' && !project.version && origin.path === source.path
    )
  return (
    origin.type === 'cloud' &&
    origin.projectId === source.projectId &&
    project.version?.versionId === source.versionId
  )
}

function sameProject(a: Project, b: Project) {
  return (
    a.contents.path === b.contents.path &&
    a.storage?.projectId === b.storage?.projectId &&
    a.version?.signal === b.version?.signal &&
    a.version?.versionId === b.version?.versionId
  )
}

/** Selection and retained owners share an opening and its editor lifetime. */
export function createProjectSessionService(
  storage: ProjectStorage
): ProjectSessionService {
  const currentSession = signal<MutableProjectSession | undefined>(undefined)
  const openings = new Map<
    OpenProjectSession,
    {
      session: MutableProjectSession
      lifetime: AbortController
      claims: number
    }
  >()
  const retireIfUnused = (session: OpenProjectSession | undefined) => {
    if (!session || session === currentSession.peek()) return
    const record = openings.get(session)
    if (!record || record.claims) return
    openings.delete(session)
    record.lifetime.abort()
  }
  const select = (session?: MutableProjectSession) => {
    const previous = currentSession.peek()
    if (session === previous) return
    batch(() => {
      currentSession.value = session
      retireIfUnused(previous)
    })
  }
  const currentProject = computed(() => currentSession.value?.project.value)
  return {
    currentSession,
    currentProject,
    listFiles: () =>
      listProjectFiles(currentProject.value?.contents.children ?? []),
    openProject: (project, { reuse = false, deferSelection = false } = {}) =>
      batch(() => {
        const current = currentSession.peek()
        const retained = reuse
          ? current && sameProject(current.project.peek(), project)
            ? openings.get(current)
            : [...openings.values()].find(({ session }) =>
                sameProject(session.project.peek(), project)
              )
          : undefined
        if (retained) {
          // The loader may have discovered new files since the opening was
          // created. Resolve the requested file against that same listing.
          retained.session.project.value = project
          if (!deferSelection) select(retained.session)
          return retained.session
        }
        const lifetime = new AbortController()
        const session = createSession(project, storage, lifetime.signal)
        openings.set(session, { session, lifetime, claims: 0 })
        project.version?.signal.addEventListener(
          'abort',
          () => {
            openings.delete(session)
            if (currentSession.peek() === session)
              currentSession.value = undefined
            lifetime.abort()
          },
          { once: true, signal: lifetime.signal }
        )
        if (!deferSelection) select(session)
        return session
      }),
    findRetained: (source) => {
      const current = currentSession.peek()
      if (
        current &&
        openings.get(current)?.claims &&
        matchesSource(current.project.peek(), source)
      )
        return current
      for (const { session, claims } of openings.values()) {
        if (claims && matchesSource(session.project.peek(), source))
          return session
      }
    },
    resume: (session) => {
      const record = openings.get(session)
      if (!record?.claims) return false
      select(record.session)
      return true
    },
    retain: (session) => {
      const record = openings.get(session)
      if (!record) return new Error('The project opening is closed')
      record.claims += 1
      let released = false
      return () => {
        if (released) return
        released = true
        record.claims -= 1
        retireIfUnused(session)
      }
    },
    suspend: () => select(),
    updateProject: (session, project) => {
      const current = openings.get(session)?.session
      if (!current || current.signal.aborted)
        return new Error('The project opening is no longer active')
      const previous = current.project.peek()
      if (!sameProject(previous, project))
        return new Error('A snapshot cannot change the project identity')
      current.project.value = project
    },
    applyFileMutation: (session, mutation) => {
      const current = openings.get(session)?.session
      if (!current || session.signal.aborted) return
      const project = current.project.peek()
      const contents = applyProjectFileMutation(
        project.contents,
        mutation,
        project.storage?.type === 'cloud'
      )
      if (isErr(contents)) return contents
      current.project.value = { ...project, contents }
    },
    updateMetadata: (session, metadata) => {
      const current = openings.get(session)?.session
      if (!current || current.signal.aborted) return
      const project = current.project.peek()
      current.project.value = {
        ...project,
        metadata: { ...project.metadata, ...metadata },
      }
    },
    closeProject: () =>
      batch(() => {
        const records = [...openings.values()]
        openings.clear()
        currentSession.value = undefined
        for (const { lifetime } of records) lifetime.abort()
      }),
  }
}
