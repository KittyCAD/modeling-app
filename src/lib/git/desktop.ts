import { isUtf8 } from 'node:buffer'
import { existsSync } from 'node:fs'
import { delimiter, isAbsolute, join } from 'node:path'
import { GitError, pathspec, simpleGit } from 'simple-git'
import { projectFilePathParts } from '@src/lib/pathUtils'
import type { RevisionPage } from '@src/lib/versionControl/registry/contract'

const objectId = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const lfsPointer =
  /^version https:\/\/git-lfs\.github\.com\/spec\/v1\r?\n(?:ext-[^\n]+\n)*oid sha256:[0-9a-f]{64}\r?\nsize \d+\r?\n?$/
const pageSize = 30
const maxFiles = 10_000
const maxBytes = 128 * 1024 * 1024
const commitOptions = {
  '--encoding': 'UTF-8',
  '--no-show-signature': null,
  '--no-patch': null,
  '--no-notes': null,
}

const installPages: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'mac',
  win32: 'windows',
  linux: 'linux',
}

const gitRequired: RevisionPage = {
  items: [],
  emptyMessage: 'Git is required for local version history.',
  emptyLink: {
    label: 'How to install Git',
    href:
      'https://git-scm.com/install/' + (installPages[process.platform] ?? ''),
  },
}

/** Never run repository hooks or fetch missing objects from a partial clone. */
async function repository(path: string, input?: () => string | undefined) {
  if (typeof path !== 'string' || !isAbsolute(path))
    return Promise.reject(new Error('Expected an absolute project directory.'))

  // Never search the opened project for git.exe on Windows.
  const dirs = process.env.PATH?.split(delimiter).filter(isAbsolute) ?? []
  const binary =
    process.platform === 'win32'
      ? dirs.map((dir) => join(dir, 'git.exe')).find(existsSync)
      : 'git'
  if (!binary || !dirs.length) return

  const env = {
    GIT_NO_REPLACE_OBJECTS: '1',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_NO_LAZY_FETCH: '1',
    GIT_ALLOW_PROTOCOL: '',
    GIT_TERMINAL_PROMPT: '0',
  }
  const controller = new AbortController()
  return simpleGit({
    baseDir: path,
    binary,
    strict: true,
    config: ['core.fsmonitor=false', 'core.hooksPath=/dev/null'],
    allowConfig: ['core.fsmonitor', 'core.hooksPath'],
    allowEnvironment: Object.keys(env),
    timeout: { block: 30_000, stdOut: false, stdErr: false },
    abort: controller.signal,
    input,
    errors(error, { exitCode, stdOut }) {
      if (exitCode)
        return Object.assign(error ?? new GitError(), { code: exitCode })
      if (!input?.() && !isUtf8(Buffer.concat(stdOut)))
        return new Error('Invalid UTF-8 from Git.')
      return error
    },
  })
    .env({
      PATH: dirs.join(delimiter),
      HOME: process.env.HOME,
      TMPDIR: process.env.TMPDIR,
      LC_ALL: 'C',
      ...env,
    })
    .outputHandler((_, stdout, stderr) => {
      // Each batch record adds an object ID, type, size, and two newlines.
      const limit = input?.() ? maxBytes + maxFiles * 96 : 8 * 1024 * 1024
      let bytes = 0
      for (const stream of [stdout, stderr]) {
        stream.on('data', (data: Buffer) => {
          bytes += data.length
          if (bytes > limit) controller.abort()
        })
      }
    })
}

async function localBranches(path: string) {
  const git = await repository(path)
  if (!git) return Promise.reject(new Error(gitRequired.emptyMessage))
  if (!(await git.checkIsRepo()))
    return Promise.reject(new Error('This project is not in a Git repository.'))
  const root = await git.revparse(['--show-toplevel'])
  const { all, current, detached } = await git.branchLocal()
  return {
    git,
    root,
    current: detached ? undefined : current,
    names: detached ? all.filter((name) => name !== current) : all,
  }
}

async function branches(path: string) {
  const { root, current, names } = await localBranches(path)
  return { root, current, names }
}

async function switchBranch(path: string, root: string, name: string) {
  const { git, ...local } = await localBranches(path)
  if (
    root !== local.root ||
    !local.names.includes(name) ||
    name.startsWith('-')
  )
    return Promise.reject(new Error('Choose an existing local branch.'))
  if (name === local.current) return

  // Both status and checkout can run filters configured in the project.
  const { all } = await git.listConfig('local')
  if (
    Object.keys(all).some((key) =>
      /^filter\..+\.(clean|smudge|process)$/i.test(key)
    )
  )
    return Promise.reject(
      new Error(
        'Switch branches outside ZDS for repositories with custom Git filters.'
      )
    )

  // A checkout changes the entire working tree, even for a nested project.
  const status = await git.status([
    '--untracked-files=normal',
    '--ignore-submodules=none',
  ])
  if (!status.isClean())
    return Promise.reject(
      new Error('Commit or stash your changes before switching branches.')
    )
  const type = await git
    .catFile(['-t', 'refs/heads/' + name + ':./'])
    .catch(() => '')
  if (type.trim() !== 'tree')
    return Promise.reject(
      new Error('This project does not exist on that branch.')
    )
  await git.checkout([
    '--no-guess',
    '--no-overwrite-ignore',
    '--no-recurse-submodules',
    name,
    '--',
  ])
}

async function list(path: string, cursor?: string): Promise<RevisionPage> {
  const git = await repository(path)
  if (!git) return gitRequired

  // Pin subsequent pages to one tip, even if a new commit arrives meanwhile.
  let head: string
  let branchLabel: string | undefined
  let offset = 0
  if (cursor !== undefined) {
    const [tip, skip] = cursor.split(':')
    offset = Number(skip)
    if (!objectId.test(tip) || !Number.isSafeInteger(offset) || offset < 0)
      return Promise.reject(new Error('Invalid Git history cursor.'))
    head = tip
  } else {
    try {
      if (!(await git.checkIsRepo()))
        return {
          items: [],
          emptyMessage: 'Could not find a Git repository for this project.',
        }
      const { current } = await git.branch(['--show-current'])
      branchLabel = current || 'Detached HEAD'
      // Resolve the named branch even if the working tree switches meanwhile.
      const ref = current ? 'refs/heads/' + current : 'HEAD'
      head = await git.revparse(['--verify', '--quiet', ref])
    } catch (error) {
      if (!(error instanceof Error)) return Promise.reject(error)
      if ('code' in error && error.code === 1 && branchLabel && !error.message)
        return { items: [], branchLabel, emptyMessage: 'No Git commits yet.' }
      // macOS can have a Git launcher even when the command line tools are missing.
      const missingTools =
        process.platform === 'darwin' &&
        /^(xcode-select:|xcrun: error: invalid active developer path)/m.test(
          error.message
        )
      if (missingTools || !(await git.version()).installed) return gitRequired
      return Promise.reject(error)
    }
  }
  const { all } = await git.log({
    ...commitOptions,
    format: { id: '%H', createdAt: '%cI', title: '%s%x00' },
    splitter: '\n',
    maxCount: pageSize + 1,
    '--skip': offset,
    [head]: null,
    '--': pathspec('.'),
  })
  const items = []
  for (const { id, createdAt, title } of all) {
    // A subject can contain simple-git's record separators. Skip fragments
    // and fetch the subject directly only when its NUL terminator was lost.
    if (!createdAt || !objectId.test(id)) continue
    items.push({
      id,
      label: id.slice(0, 8),
      createdAt,
      title: title.endsWith('\0')
        ? title.slice(0, -1)
        : (
            await git.show({ ...commitOptions, '--format': '%s', [id]: null })
          ).trimEnd(),
      current: id === head,
    })
  }
  return {
    branchLabel,
    items: items.slice(0, pageSize),
    nextCursor:
      items.length > pageSize ? head + ':' + (offset + pageSize) : undefined,
    emptyMessage: 'No Git commits for this project.',
  }
}

async function read(path: string, id: string) {
  if (typeof id !== 'string' || !objectId.test(id))
    return Promise.reject(new Error('Expected a full Git commit ID.'))
  let batchInput: string | undefined
  const git = await repository(path, () => batchInput)
  if (!git) return Promise.reject(new Error(gitRequired.emptyMessage))
  const type = await git.catFile(['-t', id])
  if (type.trim() !== 'commit')
    return Promise.reject(new Error('The requested commit is unavailable.'))

  // simple-git has no ls-tree helper. Read project-relative paths, modes and blob sizes.
  const tree = await git.raw(['ls-tree', '-rlz', id, pathspec('.')])
  const files = []
  let bytes = 0
  for (const entry of tree.split('\0')) {
    // Do not follow symbolic links or descend into submodules.
    if (!entry || entry.startsWith('120000 ') || entry.startsWith('160000 '))
      continue
    const match = /^100(?:644|755) blob ([0-9a-f]+) +(\d+)\t(.*)$/s.exec(entry)
    if (!match) return Promise.reject(new Error('Incomplete Git tree.'))
    const [, oid, size, relativePath] = match
    if (!projectFilePathParts(relativePath))
      return Promise.reject(new Error('Invalid path in Git commit.'))
    bytes += Number(size)
    if (bytes > maxBytes)
      return Promise.reject(new Error('This Git version exceeds 128 MiB.'))
    files.push({ oid, relativePath, size: Number(size) })
    if (files.length > maxFiles)
      return Promise.reject(new Error('Too many files in this Git version.'))
  }
  if (!files.length) return []

  // Read exact blob bytes in one process, without checkout filters or archive substitutions.
  batchInput = files.map(({ oid }) => oid + '\n').join('')
  const data: Buffer = await git.binaryCatFile(['--batch'])
  let offset = 0
  const contents = []
  for (const { oid, relativePath, size } of files) {
    const header = oid + ' blob ' + size + '\n'
    const start = offset + header.length
    const end = start + size
    if (data.toString('ascii', offset, start) !== header || data[end] !== 10)
      return Promise.reject(new Error('Incomplete Git snapshot.'))
    if (size <= 1024 && lfsPointer.test(data.toString('utf8', start, end)))
      return { unsupportedLfsFile: relativePath }
    contents.push({
      relativePath,
      data: new Uint8Array(data.subarray(start, end)),
    })
    offset = end + 1
  }
  return contents
}

export const gitVersions = { list, read, branches, switchBranch }
