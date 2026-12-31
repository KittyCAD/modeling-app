import { createHash } from 'node:crypto'
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import {
  type AgentProgress,
  type AgentResponse,
  isPortalId,
  type PlayExample,
  playExampleNames,
} from '@src/lib/playground/agentProtocol'
import { requestChat } from '@src/lib/playground/projectChats'
import { materialize, portalSeed } from '@src/lib/playground/worldDraft'
import {
  checkedFiles,
  hasSavedWorld,
  openWorldRepo,
  type WorldFiles,
} from '@src/lib/playground/worldRepo'
import { openWorldSource } from '@src/lib/playground/worldSource'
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

function validProject(project: string) {
  return (
    isAbsolute(project) &&
    (process.platform !== 'win32' || /^[a-z]:[\\/]/i.test(project)) &&
    resolve(project) !== dirname(resolve(project))
  )
}

async function hasWorld(project: string, readSeed: () => WorldFiles) {
  if (!validProject(project) || !(await stat(project))?.isDirectory()) {
    return false
  }
  const source = join(project, 'play')
  const info = await stat(source)
  if (info) {
    return (
      info.isDirectory() && !!(await stat(join(source, 'game.ts')))?.isFile()
    )
  }
  let path = join(project, '.zoo')
  for (const segment of ['playground', 'world.git', 'HEAD']) {
    if (!(await stat(path))?.isDirectory()) {
      return false
    }
    path = join(path, segment)
  }
  if (!(await stat(path))?.isFile()) {
    return false
  }
  const repo = dirname(path)
  return (await checkRepo(repo)) && hasSavedWorld(repo, readSeed)
}

async function storage(
  project: string,
  { legacy, createProject }: Options = {}
) {
  if (!validProject(project)) {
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
  return { folder, repo, source: join(root, 'play'), id, name: basename(root) }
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
  const current = await (
    await openWorldSource(parent.repo, parent.seed, parent.source)
  ).head()
  const seed = portalSeed(current.files, slug)
  if (!Object.hasOwn(seed, 'game.ts')) {
    return Promise.reject(new Error('Unknown portal'))
  }
  const projects = await directory(
    join(dirname(parent.source), 'projects'),
    true
  )
  let project = join(projects, slug)
  if (await stat(project)) {
    await directory(project, false)
    await directory(join(project, 'play'), false)
  } else {
    const portals = join(parent.folder, 'portals')
    if (await stat(portals)) await directory(portals, false)
    const previous = join(portals, slug)
    if (await stat(previous)) {
      project = await directory(previous, false)
    } else {
      await directory(project, true)
    }
  }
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

// The main process selects both the bundled source and the destination library.
// Only expose the project once its CAD files and game source are ready.
export async function installExample(
  examples: {
    file: string
    directory: string
    thumbnailToPng?: (thumbnail: string) => Uint8Array
  },
  id: PlayExample,
  current: () => boolean
): Promise<AgentResponse> {
  const { game, files, thumbnail } = JSON.parse(
    await readFile(examples.file, 'utf8')
  )[id] as {
    game: WorldFiles
    files: WorldFiles
    thumbnail?: string
  }
  const entries = checkedFiles(files)
  if (entries instanceof Error || !game['game.ts']) return invalid
  if (!current()) return stale
  const parent = await directory(examples.directory, true)
  const name = playExampleNames[id]
  const staged = await mkdtemp(join(parent, '.play-'))
  try {
    for (const [file, text] of entries) {
      if (!current()) return stale
      if (file.startsWith('.')) return invalid
      const path = join(staged, file)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, text, { flag: 'wx' })
    }
    if (!current()) return stale
    await materialize(join(staged, 'play'), game)
    if (!current()) return stale
    const png = thumbnail && examples.thumbnailToPng?.(thumbnail)
    if (png?.length) {
      const zoo = await directory(join(staged, '.zoo'), true)
      await writeFile(join(zoo, 'thumbnail.png'), png, { flag: 'wx' })
    }
    for (let n = 1; current(); n++) {
      const path = join(parent, n === 1 ? name : `${name} (${n})`)
      if (await stat(path)) continue
      if (!current()) return stale
      try {
        await rename(staged, path)
        return { ok: true, type: 'example', path }
      } catch (error) {
        if (!(await stat(path))) return Promise.reject(error)
      }
    }
    return stale
  } finally {
    await rm(staged, { recursive: true, force: true, maxRetries: 3 })
  }
}

export function createProjectStudio(
  project: string,
  seed: WorldFiles | (() => WorldFiles),
  options: Options = {}
) {
  let initial: WorldFiles | undefined
  const readSeed = () => {
    initial ??= typeof seed === 'function' ? seed() : seed
    return initial
  }
  let root: Promise<Place> | undefined
  let closed = false
  function open(slug: string) {
    root ??= storage(project, options).then(async (place) => ({
      ...place,
      seed: (await stat(place.source)) ? {} : readSeed(),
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
    if (isRecord(input) && input.type === 'hasWorld') {
      if (options.legacy || options.createProject) {
        return invalid
      }
      try {
        const exists = await hasWorld(project, readSeed)
        return closed ? stale : { ok: true, type: 'hasWorld', exists }
      } catch {
        return {
          ok: false,
          error: 'Could not read the Play history for this project.',
        }
      }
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
    if (
      !isRecord(input) ||
      input.type === 'destination' ||
      input.type === 'createExample' ||
      input.type === 'hasWorld'
    ) {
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
        options.preview,
        place.source
      )
      const answer = await owner.host.request(input, onProgress)
      if (closed || current !== owner) {
        return stale
      }
      if (answer.ok && answer.type === 'world' && answer.revision) {
        const settings = join(dirname(place.source), 'project.toml')
        if (!(await stat(settings))) {
          await writeFile(settings, 'default_workspace = "playground"\n', {
            flag: 'wx',
          })
        }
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
