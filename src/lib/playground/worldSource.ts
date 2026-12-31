import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
// eslint-disable-next-line no-restricted-imports -- Vite loads this host before its app aliases exist.
import { collect, materialize, validateDraftFiles } from './worldDraft'
// eslint-disable-next-line no-restricted-imports -- Vite loads this host before its app aliases exist.
import { openWorldRepo, type WorldFiles, type WorldSnapshot } from './worldRepo'

export function sameFiles(a: WorldFiles, b: WorldFiles) {
  return (
    Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every((name) => a[name] === b[name])
  )
}

// A shared project needs only play/. Git is local history, created on first use.
export async function openWorldSource(
  history: string,
  seed: WorldFiles,
  source?: string
) {
  if (!source) return openWorldRepo(history, seed)
  const path = resolve(source)
  const versionFile = join(history, 'source-version')
  async function record(snapshot: WorldSnapshot) {
    const staged = await mkdtemp(join(history, 'sync-'))
    try {
      await writeFile(join(staged, 'version'), String(snapshot.version), {
        flag: 'wx',
      })
      await rename(join(staged, 'version'), versionFile)
    } finally {
      await rm(staged, { recursive: true, force: true })
    }
    return snapshot
  }
  async function read() {
    const files = await collect(path, await lstat(path))
    if (!Object.hasOwn(files, 'game.ts')) {
      return Promise.reject(new Error('Missing play/game.ts'))
    }
    return files
  }
  const exists = await lstat(path).catch((error: NodeJS.ErrnoException) =>
    error.code === 'ENOENT' ? undefined : Promise.reject(error)
  )
  const repo = await openWorldRepo(history, exists ? await read() : seed)
  if (!exists) {
    const staged = await mkdtemp(join(dirname(path), '.play-'))
    try {
      const current = await repo.head()
      await materialize(staged, current.files)
      await rename(staged, path)
      await record(current)
    } finally {
      await rm(staged, { recursive: true, force: true })
    }
  }

  async function head() {
    const current = await repo.head()
    const files = await read()
    const saved = await readFile(versionFile, 'utf8').catch(
      (error: NodeJS.ErrnoException) =>
        error.code === 'ENOENT' ? undefined : Promise.reject(error)
    )
    if (sameFiles(current.files, files)) {
      return saved === String(current.version) ? current : record(current)
    }
    // A still-running older player can write directly to history.
    if (saved && Number(saved) !== current.version) {
      return sync(await repo.head(Number(saved)), current)
    }
    return record(await repo.commit(files, 'Edit Play files', current.version))
  }

  async function sync(before: WorldSnapshot, next: WorldSnapshot) {
    if (sameFiles(before.files, next.files)) return record(next)
    const staged = await mkdtemp(join(dirname(history), 'save-'))
    try {
      const changes = Object.fromEntries(
        Object.entries(next.files).filter(
          ([name, text]) => before.files[name] !== text
        )
      )
      await materialize(staged, changes)
      const disk = await read()
      if (sameFiles(next.files, disk)) return await record(next)
      if (!sameFiles(before.files, disk)) {
        // Keep both versions. The next read can now import the external edit.
        await record(next)
        return await Promise.reject(
          new Error('Play files changed. Reload before saving.')
        )
      }
      const removed = new Map<string, string>()
      for (const name of Object.keys(before.files)) {
        if (!Object.hasOwn(next.files, name))
          removed.set(name.toLowerCase(), name)
      }
      for (const name of Object.keys(changes)) {
        const file = join(path, name)
        await mkdir(dirname(file), { recursive: true })
        // Unlinking the old spelling after replacement would delete the new file on Windows.
        const previous = removed.get(name.toLowerCase())
        if (previous) {
          await rename(join(path, previous), file)
          removed.delete(name.toLowerCase())
        }
        await rename(join(staged, name), file)
      }
      for (const name of removed.values()) await unlink(join(path, name))
      return await record(next)
    } finally {
      await rm(staged, { recursive: true, force: true, maxRetries: 3 })
    }
  }

  return {
    head,
    history: (at?: WorldSnapshot) => repo.history(at),
    async commit(files: WorldFiles, summary: string, expected: number) {
      const error = validateDraftFiles(files)
      if (error) return Promise.reject(error)
      if (!Object.hasOwn(files, 'game.ts'))
        return Promise.reject(new Error('Missing play/game.ts'))
      const before = await head()
      return sync(before, await repo.commit(files, summary, expected))
    },
    async rollback(target: number, expected: number) {
      const before = await head()
      return sync(before, await repo.rollback(target, expected))
    },
  }
}
