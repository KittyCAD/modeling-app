import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
// eslint-disable-next-line no-restricted-imports -- Vite loads this host before its app aliases exist.
import { isWorldPath } from './worldPath'

export { isWorldPath }

export type WorldFiles = Record<string, string>
export type WorldVersion = { version: number; summary: string }
export type WorldSnapshot = WorldVersion & { files: WorldFiles }
type Revision = WorldVersion & { id: string; tree: string }

export class WorldConflictError extends Error {
  constructor(expected: number, actual: number) {
    super(
      `World changed from v${String(expected)} to v${String(actual)}. Reload before saving.`
    )
    this.name = 'WorldConflictError'
  }
}

const branch = 'refs/heads/main'
const marker = 'zoo-playground-v1'
const emptyId = '0'.repeat(40)

export function checkedFiles(files: WorldFiles) {
  if (Object.prototype.toString.call(files) !== '[object Object]') {
    return new Error('Expected a map of world files.')
  }
  const entries = Object.entries(files)
  const paths = new Map<string, string>()
  for (const [name, value] of entries) {
    if (
      !isWorldPath(name) ||
      typeof value !== 'string' ||
      value.includes('\0') ||
      !value.isWellFormed()
    ) {
      return new Error('Invalid world path or non-text file.')
    }
    // A directory and a file cannot occupy the same path, even on a case-insensitive disk.
    let part = name
    while (part) {
      const key = part.toLowerCase()
      const spelling = part === name ? part : `${part}/`
      if (paths.has(key) && paths.get(key) !== spelling) {
        return new Error('Conflicting world paths.')
      }
      paths.set(key, spelling)
      const end = part.lastIndexOf('/')
      part = end < 0 ? '' : part.slice(0, end)
    }
  }
  return entries
}

function gitRunner(root: string) {
  // Do not inherit the app checkout's index, config, hooks, alternate objects or credentials.
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    TEMP: process.env.TEMP,
    TMP: process.env.TMP,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
    GIT_NO_REPLACE_OBJECTS: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: 'Zoo Playground',
    GIT_AUTHOR_EMAIL: 'playground@localhost',
    GIT_COMMITTER_NAME: 'Zoo Playground',
    GIT_COMMITTER_EMAIL: 'playground@localhost',
  }
  return (args: string[], input = '', scratch?: string) =>
    new Promise<Buffer>((resolve, reject) => {
      const child = execFile(
        process.platform === 'win32' ? 'git.exe' : 'git',
        [
          `--git-dir=${root}`,
          '-c',
          'core.hooksPath=/dev/null',
          '-c',
          'core.fsmonitor=false',
          '-c',
          'commit.gpgSign=false',
          ...args,
        ],
        {
          cwd: scratch ?? root,
          env: scratch
            ? { ...env, GIT_INDEX_FILE: join(scratch, 'index') }
            : env,
          encoding: 'buffer',
          windowsHide: true,
          timeout: 30_000,
          maxBuffer: 32 * 1024 * 1024,
        },
        (error, output) => {
          if (error) {
            reject(error)
          } else {
            resolve(output)
          }
        }
      )
      child.stdin?.on('error', () => {
        // execFile reports the process failure if Git closed the pipe early.
      })
      child.stdin?.end(input)
    })
}

// Probe existing games without calling openWorldRepo, which can initialize a
// missing branch. Older desktop builds saved the blank starter on first visit.
export async function hasSavedWorld(root: string, readSeed: () => WorldFiles) {
  if (!(await readdir(root)).includes(marker)) {
    return false
  }
  const git = gitRunner(root)
  const tree = (await git(['ls-tree', '-z', branch]))
    .toString()
    .split('\0')
    .filter(Boolean)
  if (
    !tree.some((entry) => /^100644 blob [0-9a-f]{40}\tgame\.ts$/.test(entry))
  ) {
    return false
  }

  // Compare the flat starter with Git's blob IDs without loading game assets.
  const seed = Object.entries(readSeed())
  if (tree.length !== seed.length) {
    return true
  }
  for (const [name, text] of seed) {
    const id = createHash('sha1')
      .update(`blob ${Buffer.byteLength(text)}\0`)
      .update(text)
      .digest('hex')
    if (!tree.includes(`100644 blob ${id}\t${name}`)) {
      return true
    }
  }
  const count = await git(['rev-list', '--max-count=2', '--count', branch])
  return count.toString().trim() !== '1'
}

/** Store snapshots in a dedicated bare repo. Only the compare-and-swap publishes a new version. */
export async function openWorldRepo(directory: string, seed: WorldFiles) {
  const root = resolve(directory)
  await mkdir(root, { recursive: true })
  const contents = await readdir(root)
  if (
    !(await lstat(root)).isDirectory() ||
    (contents.length && !contents.includes(marker))
  ) {
    return Promise.reject(
      new Error('Use a dedicated Zoo Playground repository.')
    )
  }
  const git = gitRunner(root)
  if (!contents.includes('HEAD')) {
    await mkdir(join(root, marker), { recursive: true })
    try {
      await git([
        'init',
        '--bare',
        '--quiet',
        '--template=',
        '--initial-branch=main',
        '--object-format=sha1',
      ])
    } catch (error) {
      // Another process starting the same world can win Git's config lock.
      const bare = await git(['rev-parse', '--is-bare-repository']).catch(
        () => undefined
      )
      if (bare?.toString().trim() !== 'true') {
        return Promise.reject(error)
      }
    }
  }

  async function revisions(): Promise<Revision[]> {
    const log = await git([
      'log',
      '--first-parent',
      '--format=%H %T %s',
      branch,
      '--',
    ])
    const lines = log.toString().trimEnd().split('\n')
    return lines.map((line, i) => ({
      version: lines.length - i,
      id: line.slice(0, 40),
      tree: line.slice(41, 81),
      summary: line.slice(82),
    }))
  }

  // Git trees are immutable. Keep just the last validated tree so opening a
  // new turn only needs to read the current branch, even after a large edit.
  let cached:
    | { tree: string; files: WorldFiles; ids: Map<string, string> }
    | undefined

  async function readFiles(tree: string): Promise<WorldFiles> {
    if (cached?.tree === tree) {
      return { ...cached.files }
    }
    const listing = await git(['ls-tree', '-rz', tree])
    const blobs = []
    for (const entry of listing.toString().split('\0')) {
      if (!entry) {
        continue
      }
      const match = /^100644 blob ([0-9a-f]{40})\t(.+)$/.exec(entry)
      if (!match || !isWorldPath(match[2])) {
        return Promise.reject(
          new Error('Only regular world files can be loaded.')
        )
      }
      blobs.push({ id: match[1], name: match[2] })
    }
    const data = await git(
      ['cat-file', '--batch'],
      blobs.map(({ id }) => `${id}\n`).join('')
    )
    const files: WorldFiles = {}
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
    let offset = 0
    for (const { id, name } of blobs) {
      const newline = data.indexOf(10, offset)
      const header = data.toString('ascii', offset, newline)
      const size = Number(header.split(' ')[2])
      const end = newline + 1 + size
      if (header !== `${id} blob ${String(size)}` || data[end] !== 10) {
        return Promise.reject(new Error('Incomplete world data.'))
      }
      files[name] = text.decode(data.subarray(newline + 1, end))
      offset = end + 1
    }
    const result = checkedFiles(files)
    if (result instanceof Error) {
      return Promise.reject(result)
    }
    cached = {
      tree,
      files: { ...files },
      ids: new Map(blobs.map(({ name, id }) => [name, id])),
    }
    return files
  }

  async function writeTree(entries: [string, string][], parent?: Revision) {
    const previous = cached?.tree === parent?.tree ? cached : undefined
    const ids = new Map<string, string>()
    const changes: [string, string][] = []
    for (const [name, value] of entries) {
      const id = previous?.ids.get(name)
      if (id && previous?.files[name] === value) {
        ids.set(name, id)
      } else {
        changes.push([name, value])
      }
    }
    if (previous && !changes.length && previous.ids.size === ids.size) {
      return previous.tree
    }

    // A one-file edit in a flat world needs neither scratch files nor an index.
    const nested = entries.some(([name]) => name.includes('/'))
    const scratch =
      nested || changes.length > 1
        ? await mkdtemp(join(root, 'stage-'))
        : undefined
    try {
      if (changes.length === 1) {
        const [name, value] = changes[0]
        const hash = await git(
          ['hash-object', '-w', '--no-filters', '--stdin'],
          value
        )
        ids.set(name, hash.toString().trim())
      } else if (changes.length && scratch) {
        // Hash a batch in one process. Only numeric names ever touch the filesystem.
        const names = changes.map((_, index) => String(index))
        await Promise.all(
          changes.map(([, text], i) =>
            writeFile(join(scratch, names[i]), text, { flag: 'wx' })
          )
        )
        const output = await git(
          ['hash-object', '-w', '--no-filters', '--', ...names],
          '',
          scratch
        )
        const hashes = output.toString().trim().split('\n')
        changes.forEach(([name], i) => {
          ids.set(name, hashes[i])
        })
      }
      const index = [...ids]
        .map(([name, id]) => `100644 blob ${id}\t${name}\0`)
        .join('')
      let tree: string
      if (nested && scratch) {
        await git(['update-index', '-z', '--index-info'], index, scratch)
        tree = (await git(['write-tree'], '', scratch)).toString().trim()
      } else {
        tree = (await git(['mktree', '-z'], index)).toString().trim()
      }
      cached = { tree, files: Object.fromEntries(entries), ids }
      return tree
    } finally {
      if (scratch) {
        await rm(scratch, { recursive: true, force: true, maxRetries: 2 })
      }
    }
  }

  async function publish(tree: string, summary: string, parent?: Revision) {
    const args = ['commit-tree', tree]
    if (parent) {
      args.push('-p', parent.id)
    }
    const id = (await git(args, `${summary}\n`)).toString().trim()
    try {
      await git(['update-ref', '--no-deref', branch, id, parent?.id ?? emptyId])
    } catch (error) {
      const [latest] = await revisions()
      if (latest.id !== parent?.id) {
        return Promise.reject(
          new WorldConflictError(parent?.version ?? 0, latest.version)
        )
      }
      return Promise.reject(error)
    }
  }

  if (!(await git(['for-each-ref', '--format=%(refname)', branch])).length) {
    const entries = checkedFiles(seed)
    if (entries instanceof Error) {
      return Promise.reject(entries)
    }
    try {
      await publish(await writeTree(entries), 'Initial world')
    } catch (error) {
      // Another window can finish creating the seed first.
      if (!(error instanceof WorldConflictError)) {
        return Promise.reject(error)
      }
    }
  }

  // Keep history in sync with the exact snapshot shown to the player or the
  // agent. A separate writer could advance the branch between those reads.
  const histories = new WeakMap<WorldSnapshot, WorldVersion[]>()
  function snapshot(
    log: Revision[],
    files: WorldFiles,
    change?: string
  ): WorldSnapshot {
    const { version, summary } = log[0]
    const value =
      change === undefined
        ? { version, summary, files }
        : { version: version + 1, summary: change, files }
    histories.set(
      value,
      change === undefined
        ? log
        : [{ version: value.version, summary: change }, ...log]
    )
    return value
  }

  return {
    async head(version?: number): Promise<WorldSnapshot> {
      const log = await revisions()
      if (version === undefined)
        return snapshot(log, await readFiles(log[0].tree))
      const index = log.findIndex((item) => item.version === version)
      if (index < 0) return Promise.reject(new Error('Unknown world version.'))
      return snapshot(log.slice(index), await readFiles(log[index].tree))
    },
    async history(at?: WorldSnapshot): Promise<WorldVersion[]> {
      const log = (at && histories.get(at)) ?? (await revisions())
      return log.map(({ version, summary }) => ({
        version,
        summary,
      }))
    },
    async commit(
      files: WorldFiles,
      summary: string,
      expectedVersion: number
    ): Promise<WorldSnapshot> {
      const entries = checkedFiles(files)
      if (entries instanceof Error) {
        return Promise.reject(entries)
      }
      const log = await revisions()
      const parent = log[0]
      if (parent.version !== expectedVersion) {
        return Promise.reject(
          new WorldConflictError(expectedVersion, parent.version)
        )
      }
      const tree = await writeTree(entries, parent)
      const saved = Object.fromEntries(entries)
      if (tree === parent.tree) {
        return snapshot(log, saved)
      }
      const title = summary.replace(/\s+/g, ' ').trim()
      if (!title || title.includes('\0') || !title.isWellFormed()) {
        return Promise.reject(new Error('A world change needs a summary.'))
      }
      await publish(tree, title, parent)
      return snapshot(log, saved, title)
    },
    async rollback(
      target: number,
      expectedVersion: number
    ): Promise<WorldSnapshot> {
      const log = await revisions()
      const parent = log[0]
      if (parent.version !== expectedVersion) {
        return Promise.reject(
          new WorldConflictError(expectedVersion, parent.version)
        )
      }
      const restore = log.find((item) => item.version === target)
      if (!restore) {
        return Promise.reject(new Error('Unknown world version.'))
      }
      const summary = `Restore v${String(target)}`
      const files = await readFiles(restore.tree)
      await publish(restore.tree, summary, parent)
      return snapshot(log, files, summary)
    },
  }
}
