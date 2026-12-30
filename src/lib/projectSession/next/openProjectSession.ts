import { batch } from '@preact/signals-core'
import { isPathNotFoundError } from '@src/lib/desktop'
import type { CloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import type { ProjectLibrarySetting } from '@src/lib/projectLibraries'
import { getProjectLibraryOwnership } from '@src/lib/projectLibraryOwnership'
import type {
  CloudProjectAddress,
  LocalProjectAddress,
  ProjectTarget,
} from '@src/lib/projectSession/address'
import type {
  OpenProjectSession,
  ProjectSessionService,
} from '@src/lib/projectSession/next/contract'
import { projectRouteFile } from '@src/lib/projectSession/next/routeEditor'
import type { Project } from '@src/lib/projectSession/next/types'
import {
  getProjectContents,
  readProject,
} from '@src/lib/projectSession/next/utils'
import type {
  PreparedProjectSettings,
  ProjectSettingsTarget,
} from '@src/lib/settings/project'
import { isErr } from '@src/lib/trap'

type OpeningInputs = {
  stageSelection?: (apply: () => Error | undefined) => void
  projects: ProjectSessionService
  files: Parameters<typeof readProject>[0]
  ownsServices: () => boolean
  libraries: () => readonly ProjectLibrarySetting[]
  prepare: (
    settings: ProjectSettingsTarget,
    signal: AbortSignal
  ) => Promise<PreparedProjectSettings>
  closeLegacyProject: () => void
  openEditor: (
    session: OpenProjectSession,
    file: { path: string }
  ) => Promise<Error | undefined>
}

type OpeningResult = OpenProjectSession | 'superseded'
type Preparation = PreparedProjectSettings | undefined | 'superseded'

/** Reuse a live opening for the same source and revision. Only the caller decides
 * where to navigate if the provider or retained opening disappears during IO. */
export async function openProjectSession(
  source:
    | LocalProjectAddress
    | (CloudProjectAddress & {
        cloud: CloudStorageService
        versionId?: string
      }),
  target: ProjectTarget,
  signal: AbortSignal,
  inputs: OpeningInputs
): Promise<OpeningResult> {
  const { projects, ownsServices } = inputs
  signal.throwIfAborted()
  if (!ownsServices()) return 'superseded'
  function prepareSettings(project: Project) {
    return inputs.prepare(
      {
        name: project.contents.name,
        path: project.contents.path,
        readWriteAccess: project.metadata.readWriteAccess,
        cloudProjectId: project.storage?.projectId,
      },
      signal
    )
  }
  const retained = projects.findRetained(source)
  if (retained) return withRetainedSession(retained, resumeSession)

  async function refreshLocalContents(opening: OpenProjectSession) {
    const previous = opening.project.peek().contents
    const scan = () => getProjectContents(inputs.files, previous.path, signal)
    const contents = await scan().catch((error: unknown) => {
      signal.throwIfAborted()
      if (!isPathNotFoundError(error)) return Promise.reject(error)
      // A reply can replace a file between readDirectory and stat.
      // Prefer its published tree, otherwise repeat the interrupted scan once.
      const latest = opening.project.peek().contents
      if (latest !== previous || !ownsServices() || opening.signal.aborted)
        return latest
      return scan()
    })
    signal.throwIfAborted()
    if (!ownsServices() || opening.signal.aborted) return 'superseded'
    const latest = opening.project.peek()
    if (latest.contents === previous) {
      const error = projects.updateProject(opening, { ...latest, contents })
      if (isErr(error)) return Promise.reject(error)
    }
  }

  async function resumeSession(
    opening: OpenProjectSession
  ): Promise<Preparation> {
    // Inactive local openings miss filesystem events. Refresh the tree before
    // resolving the entrypoint or a link, preserving edits made during the read.
    if (source.type === 'local' && projects.currentSession.peek() !== opening) {
      if ((await refreshLocalContents(opening)) === 'superseded')
        return 'superseded'
    }
    const settings =
      projects.currentSession.peek() === opening
        ? undefined
        : await prepareSettings(opening.project.peek())
    signal.throwIfAborted()
    if (!ownsServices() || opening.signal.aborted) return 'superseded'
    // A background reply can replace the entrypoint while settings load.
    const file = projectRouteFile(target, opening.project.peek())
    if (isErr(file)) return Promise.reject(file)
    return finishOpening(opening, file, settings)
  }

  if (source.type === 'cloud' && source.versionId) {
    const { cloud, projectId, versionId } = source
    const snapshot = await cloud.versions.open(projectId, versionId, signal)
    let owner: OpenProjectSession | undefined
    try {
      const loaded = await readProject(inputs.files, snapshot.path, {
        signal,
      })
      return await startSession(
        {
          ...loaded,
          version: {
            origin: { type: 'cloud', projectId },
            versionId,
            label: snapshot.label,
            signal: snapshot.signal,
            caseSensitive: snapshot.caseSensitive,
          },
          metadata: {
            title: snapshot.title || loaded.metadata.title,
            defaultFile: snapshot.defaultFile || loaded.metadata.defaultFile,
            readWriteAccess: false,
          },
        },
        (session) => {
          owner = session
          session.signal.addEventListener('abort', snapshot.release, {
            once: true,
          })
        }
      )
    } catch (error) {
      if (owner && projects.currentSession.peek() === owner) projects.suspend()
      return Promise.reject(error)
    } finally {
      if (!owner) snapshot.release()
    }
  }
  const path =
    source.type === 'cloud'
      ? await source.cloud.openProject(source.projectId)
      : source.path
  signal.throwIfAborted()
  if (!ownsServices()) return 'superseded'
  const library = await getProjectLibraryOwnership(inputs.libraries(), path)
  signal.throwIfAborted()
  if (!ownsServices()) return 'superseded'
  const loadedProject = await readProject(inputs.files, path, {
    signal,
    library,
  })
  signal.throwIfAborted()
  if (!ownsServices()) return 'superseded'
  const project: Project =
    source.type === 'cloud'
      ? {
          ...loadedProject,
          storage: { type: 'cloud', projectId: source.projectId },
          metadata: {
            ...loadedProject.metadata,
            readWriteAccess:
              loadedProject.metadata.readWriteAccess &&
              !source.cloud.isReadOnlyProject(source.projectId),
            title:
              source.cloud.projects
                .peek()
                .find((item) => item.id === source.projectId)?.title ||
              loadedProject.metadata.title,
          },
        }
      : loadedProject
  return startSession(project)

  async function startSession(
    project: Project,
    onOpen?: (session: OpenProjectSession) => void
  ): Promise<OpeningResult> {
    signal.throwIfAborted()
    if (!ownsServices()) return 'superseded'
    const file = projectRouteFile(target, project)
    if (isErr(file)) return Promise.reject(file)
    const prepared = await prepareSettings(project)
    signal.throwIfAborted()
    if (!ownsServices()) return 'superseded'
    project.version?.signal.throwIfAborted()
    const session = projects.openProject(project, {
      reuse: true,
      deferSelection: true,
    })
    return withRetainedSession(session, () => {
      onOpen?.(session)
      return finishOpening(session, file, prepared)
    })
  }

  // The last background owner can finish while navigation is reading the project.
  async function withRetainedSession(
    session: OpenProjectSession,
    load: (session: OpenProjectSession) => Promise<Preparation>
  ): Promise<OpeningResult> {
    const release = projects.retain(session)
    if (isErr(release)) return Promise.reject(release)
    // A superseding navigation can look up this source before the read settles.
    // Drop the provisional claim immediately so it cannot reuse a cancelled load.
    signal.addEventListener('abort', release, { once: true })
    const cleanup = () => {
      signal.removeEventListener('abort', release)
      release()
    }
    let staged = false
    try {
      const prepared = await load(session)
      signal.throwIfAborted()
      if (
        prepared === 'superseded' ||
        !ownsServices() ||
        session.signal.aborted
      )
        return 'superseded'
      if (!prepared) return session
      const activate = () => {
        if (!ownsServices() || session.signal.aborted)
          return new Error('The project closed before navigation completed.')
        const problem = prepared.applyToSession(session.signal)
        if (isErr(problem)) return problem
        if (source.type === 'cloud') inputs.closeLegacyProject()
        if (!projects.resume(session))
          return new Error('The project is no longer available.')
      }
      if (inputs.stageSelection) {
        // Keep this claim until the router either commits or aborts the visit.
        inputs.stageSelection(() => {
          try {
            return activate()
          } finally {
            cleanup()
          }
        })
        staged = true
      } else {
        const problem = batch(activate)
        if (isErr(problem)) return Promise.reject(problem)
      }
      return session
    } finally {
      if (!staged) cleanup()
    }
  }

  // The outgoing Tab owns selection and project settings until all editor IO
  // succeeds. The pending editor belongs to its own opening throughout.
  async function finishOpening(
    session: OpenProjectSession,
    file: { path: string } | undefined,
    prepared?: PreparedProjectSettings
  ): Promise<Preparation> {
    let rescanned = false
    while (file) {
      const before = session.project.peek()
      const error = await inputs.openEditor(session, file)
      signal.throwIfAborted()
      if (!ownsServices() || session.signal.aborted) return 'superseded'
      // The write lock can release before the reply publishes its new tree.
      // Only a missing local entrypoint permits one extra directory read.
      if (
        !rescanned &&
        target.kind === 'entrypoint' &&
        source.type === 'local' &&
        isPathNotFoundError(error) &&
        session.project.peek().contents === before.contents
      ) {
        rescanned = true
        if ((await refreshLocalContents(session)) === 'superseded')
          return 'superseded'
      }
      // Recheck the choice if a background edit raced the editor read.
      // A failure for the same path still belongs to this visit.
      const latest = session.project.peek()
      if (target.kind === 'entrypoint' && latest !== before) {
        const next = projectRouteFile(target, latest)
        if (isErr(next)) return Promise.reject(next)
        if (next?.path !== file.path) {
          file = next
          continue
        }
      }
      if (isErr(error)) return Promise.reject(error)
      break
    }
    return prepared
  }
}
