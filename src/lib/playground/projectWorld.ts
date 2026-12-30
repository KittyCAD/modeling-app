import { createHash } from 'node:crypto'
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rename,
  rm,
} from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import {
  type AgentProgress,
  type AgentResponse,
  isPortalId,
} from '@src/lib/playground/agentProtocol'
import { requestChat } from '@src/lib/playground/projectChats'
import { openWorldRepo, type WorldFiles } from '@src/lib/playground/worldRepo'
import { createStudioHost } from '@src/lib/playground/worldStudio'
import { isArray, isRecord } from '@src/lib/utils'

type Options = {
  legacy?: string
  createProject?: boolean
  preview?: Parameters<typeof createStudioHost>[3]
  run?: Parameters<typeof createStudioHost>[2]
}

export function standaloneProject(
  argv: string[],
  documents: string,
  userData: string
) {
  const index = argv.findIndex(
    (arg) => arg === '--project' || arg.startsWith('--project=')
  )
  if (index !== -1) {
    const requested =
      argv[index] === '--project'
        ? argv[index + 1]
        : argv[index].slice('--project='.length)
    // An invalid explicit choice must never fall through to Pinewater.
    return { project: requested ?? '', createProject: true }
  }
  return {
    project: join(documents, 'Zoo', 'Pinewater Lake'),
    legacy: join(userData, 'worlds', 'pinewater.git'),
  }
}

async function stat(file: string) {
  return lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') {
      return Promise.reject(error)
    }
    return undefined
  })
}

// Create one private directory at a time. Do not follow a project-supplied
// symlink or junction into another workspace.
async function directory(path: string, create: boolean) {
  if (create) {
    await mkdir(path, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') {
        return Promise.reject(error)
      }
    })
  }
  if (!(await lstat(path)).isDirectory()) {
    return Promise.reject(new Error('Invalid project folder'))
  }
  return path
}

async function checkRepo(path: string) {
  if (!(await stat(path))) {
    return false
  }
  await directory(path, false)
  const files = await readdir(path, { recursive: true, withFileTypes: true })
  if (
    files.some(
      (file) =>
        (!file.isDirectory() && !file.isFile()) ||
        /^(commondir|alternates)$/i.test(file.name)
    )
  ) {
    return Promise.reject(new Error('Linked repository'))
  }
  return true
}

// Copy the original bare repository (including all commit IDs) once. Publish
// only a readable complete copy. A second launch can win the rename.
async function migrate(legacy: string, repo: string) {
  if (!(await checkRepo(legacy))) {
    return
  }
  const staged = await mkdtemp(join(dirname(repo), 'migration-'))
  try {
    await copyWorld(legacy, staged, repo)
  } finally {
    await rm(staged, { recursive: true, force: true, maxRetries: 3 })
  }
}

async function copyWorld(legacy: string, staged: string, repo: string) {
  await cp(legacy, staged, { recursive: true })
  await checkRepo(staged)
  if (!(await stat(join(staged, 'HEAD')))?.isFile()) {
    return Promise.reject(new Error('Invalid original world'))
  }
  const snapshot = await (await openWorldRepo(staged, {})).head()
  if (!Object.hasOwn(snapshot.files, 'game.ts')) {
    return Promise.reject(new Error('Incomplete original world'))
  }
  try {
    await rename(staged, repo)
  } catch (error) {
    if (!(await checkRepo(repo))) {
      return Promise.reject(error)
    }
  }
}

async function storage(
  project: string,
  { legacy, createProject }: Options = {}
) {
  if (
    !isAbsolute(project) ||
    (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(project)) ||
    resolve(project) === dirname(resolve(project))
  ) {
    return Promise.reject(new Error('Invalid project'))
  }
  if (legacy) {
    await directory(dirname(project), true)
  }
  const root = await realpath(
    await directory(project, !!legacy || !!createProject)
  )
  const zoo = await directory(join(root, '.zoo'), true)
  const folder = await directory(join(zoo, 'playground'), true)
  const repo = join(folder, 'world.git')
  if (!(await checkRepo(repo)) && legacy) {
    await migrate(legacy, repo)
  }
  const id = createHash('sha256')
    .update(process.platform === 'win32' ? root.toLowerCase() : root)
    .digest('hex')
  return { folder, repo, id, name: basename(root) }
}

type Place = Awaited<ReturnType<typeof storage>> & { seed: WorldFiles }
// A cached session can outlive a directory replacement by a file manager.
async function verify(place: Place) {
  const folder = await realpath(place.folder)
  const repo = await stat(place.repo)
  if (folder !== place.folder || (repo && !repo.isDirectory())) {
    return Promise.reject(new Error('Project storage changed'))
  }
}
async function destination(parent: Place, slug: string): Promise<Place> {
  // Only the parent game's versioned files can declare a destination.
  // They provide its initial source, never the child's saved history.
  await verify(parent)
  const current = await (await openWorldRepo(parent.repo, parent.seed)).head()
  const prefix = `portals/${slug}/`
  if (!Object.hasOwn(current.files, `${prefix}game.ts`)) {
    return Promise.reject(new Error('Unknown portal'))
  }
  const seed = Object.fromEntries(
    Object.entries(current.files)
      .filter(([name]) => name.startsWith(prefix))
      .map(([name, text]) => [name.slice(prefix.length), text])
  )
  const portals = await directory(join(parent.folder, 'portals'), true)
  const project = await directory(join(portals, slug), true)
  const name = slug
    .replace(/-/g, ' ')
    .replace(/\b[a-z]/g, (s) => s.toUpperCase())
  return { ...(await storage(project)), name, seed }
}

const invalid: AgentResponse = {
  ok: false,
  error: 'This Play project is unavailable. Choose a writable local project.',
}
const stale: AgentResponse = {
  ok: false,
  error: 'The Play project changed. Reopen the game and try again.',
}

export function createProjectStudio(
  project: string,
  seed: WorldFiles,
  options: Options = {}
) {
  let root: Promise<Place> | undefined
  let closed = false
  function open(slug: string) {
    root ??= storage(project, options).then((place) => ({
      ...place,
      seed,
    }))
    const folder = slug
      ? root.then((parent) => destination(parent, slug))
      : root
    return {
      slug,
      folder,
      host: undefined as ReturnType<typeof createStudioHost> | undefined,
    }
  }
  let current: ReturnType<typeof open> | undefined

  async function request(
    input: unknown,
    onProgress?: (update: AgentProgress) => void
  ): Promise<AgentResponse> {
    if (closed) {
      return stale
    }
    let slug = ''
    if (isRecord(input) && input.type === 'destination') {
      const path = input.path
      if (!isArray(path) || path.length > 1) {
        return invalid
      }
      if (path.length) {
        if (!isPortalId(path[0])) {
          return invalid
        }
        slug = path[0]
      }
      input = input.request
    }
    if (!isRecord(input) || input.type === 'destination') {
      return invalid
    }
    if (current?.slug !== slug) {
      if (current && input.type !== 'world') {
        return stale
      }
      current?.host?.close()
      current = open(slug)
    }
    const owner = current
    try {
      const place = await owner.folder
      await verify(place)
      if (closed || owner !== current) {
        return stale
      }
      if (input.type === 'chat') {
        const reply = await requestChat(place.folder, input)
        return closed || owner !== current ? stale : reply
      }
      owner.host ??= createStudioHost(
        place.repo,
        place.seed,
        options.run,
        options.preview
      )
      const answer = await owner.host.request(input, onProgress)
      if (closed || current !== owner) {
        return stale
      }
      if (answer.ok && answer.type === 'world' && answer.revision) {
        answer.revision.project = { id: place.id, name: place.name }
        if (!slug && options.legacy) {
          answer.revision.project.legacy = true
        }
      }
      return answer
    } catch {
      if (current === owner) {
        owner.host?.close()
        current = undefined
        root = undefined
      }
      return invalid
    }
  }
  return {
    request,
    close() {
      closed = true
      current?.host?.close()
      current = undefined
    },
  }
}
