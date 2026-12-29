import { execFile } from 'node:child_process'
import { dirname, isAbsolute } from 'node:path'
import { promisify } from 'node:util'
import { projectFilePathParts } from '@src/lib/pathUtils'
import type { RevisionPage } from '@src/lib/versionControl/registry/contract'

const run = promisify(execFile)
const objectId = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const lfsPointer =
  /^version https:\/\/git-lfs\.github\.com\/spec\/v1\r?\n(?:ext-[^\n]+\n)*oid sha256:[0-9a-f]{64}\r?\nsize \d+\r?\n?$/
const pageSize = 30
const maxFiles = 10_000
const maxBytes = 128 * 1024 * 1024

const installPages: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'mac',
  win32: 'windows',
  linux: 'linux',
}

/** Only the two read operations below cross the preload bridge. Never run a
 * shell, check out files, or fetch missing objects from a partial clone. */
async function git(path: string, args: string[], input?: string) {
  if (typeof path !== 'string' || !isAbsolute(path))
    return Promise.reject(new Error('Expected an absolute project directory.'))
  const result = run(
    'git',
    [
      '--no-pager',
      '--no-replace-objects',
      '-C',
      path,
      '-c',
      'core.fsmonitor=false',
      ...args,
    ],
    {
      // Keep executable lookup independent of the project, including on Windows.
      cwd: dirname(process.execPath),
      env: {
        ...process.env,
        // Keep repository discovery diagnostics independent of the user's locale.
        LC_ALL: 'C',
        GIT_DIR: undefined,
        GIT_WORK_TREE: undefined,
        GIT_COMMON_DIR: undefined,
        GIT_OBJECT_DIRECTORY: undefined,
        GIT_OPTIONAL_LOCKS: '0',
        GIT_NO_LAZY_FETCH: '1',
        GIT_ALLOW_PROTOCOL: '',
        GIT_TERMINAL_PROMPT: '0',
      },
      windowsHide: true,
      timeout: 30_000,
      // Each batch record adds an object ID, type, size, and two newlines.
      maxBuffer: input ? maxBytes + maxFiles * 96 : 8 * 1024 * 1024,
      encoding: 'buffer',
    }
  )
  const stdin = result.child.stdin
  // A failed command can close the pipe before all object IDs have been sent.
  stdin?.on('error', () => result.child.kill())
  stdin?.end(input)
  return (await result).stdout
}

async function list(path: string, cursor?: string): Promise<RevisionPage> {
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
      const branch = (await git(path, ['branch', '--show-current']))
        .toString()
        .replace(/\r?\n$/, '')
      branchLabel = branch || 'Detached HEAD'
      // Resolve the named branch even if the working tree switches meanwhile.
      const ref = branch ? 'refs/heads/' + branch : 'HEAD'
      head = (await git(path, ['rev-parse', '--verify', '--quiet', ref]))
        .toString()
        .trim()
    } catch (error) {
      const code = error instanceof Error && 'code' in error && error.code
      const stderr =
        error instanceof Error && 'stderr' in error ? String(error.stderr) : ''
      // macOS can have a Git launcher even when the command line tools are missing.
      const missingTools =
        process.platform === 'darwin' &&
        /^(xcode-select:|xcrun: error: invalid active developer path)/m.test(
          stderr
        )
      if (code === 'ENOENT' || missingTools)
        return {
          items: [],
          emptyMessage: 'Git is required for local version history.',
          emptyLink: {
            label: 'How to install Git',
            href:
              'https://git-scm.com/install/' +
              (installPages[process.platform] ?? ''),
          },
        }
      if (code === 128 && stderr.startsWith('fatal: not a git repository ('))
        return {
          items: [],
          emptyMessage: 'Could not find a Git repository for this project.',
        }
      if (code === 1 && branchLabel && !stderr)
        return { items: [], branchLabel, emptyMessage: 'No Git commits yet.' }
      return Promise.reject(error)
    }
  }
  const log = await git(path, [
    'log',
    '--encoding=UTF-8',
    '--no-show-signature',
    '--no-patch',
    '--no-notes',
    '-z',
    '--format=%H%x00%cI%x00%s',
    '--max-count=' + (pageSize + 1),
    '--skip=' + offset,
    head,
    '--',
    '.',
  ])
  const fields = log.toString().split('\0')
  const items = []
  for (let i = 0; i + 2 < fields.length; i += 3) {
    const id = fields[i]
    items.push({
      id,
      label: id.slice(0, 8),
      createdAt: fields[i + 1],
      title: fields[i + 2],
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
  const type = await git(path, ['cat-file', '-t', id])
  if (type.toString().trim() !== 'commit')
    return Promise.reject(new Error('The requested commit is unavailable.'))

  // By default ls-tree reports paths relative to the project, even in a monorepo.
  const tree = await git(path, ['ls-tree', '-rlz', id, '--', '.'])
  const files = []
  let bytes = 0
  for (const entry of new TextDecoder('utf-8', { fatal: true })
    .decode(tree)
    .split('\0')) {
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
  const data = await git(
    path,
    ['cat-file', '--batch'],
    files.map(({ oid }) => oid + '\n').join('')
  )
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

export const gitVersions = { list, read }
