import { constants, type Stats } from 'node:fs'
import {
  lstat,
  mkdir,
  mkdtemp,
  open,
  opendir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
// eslint-disable-next-line no-restricted-imports -- Vite loads this host before its app aliases exist.
import { isDraftPath, maxDepth } from './worldPath'
// eslint-disable-next-line no-restricted-imports -- Vite loads this host before its app aliases exist.
import { type WorldFiles, checkedFiles } from './worldRepo'

const maxBytes = 5 * 1024 * 1024
const maxFiles = 256
const unsafe = 'The world draft contains an unsupported file or path.'
const tooBig = 'A world draft can contain up to 256 files and 5 MiB of text.'
const textOnly = 'World files must be valid UTF-8 text without null bytes.'

function invalidDraft(message: string): never {
  // eslint-disable-next-line suggest-no-throw/suggest-no-throw -- Abort collection and clean up the draft, just like a filesystem rejection.
  throw new Error(message)
}

export function validateDraftFiles(files: WorldFiles): Error | undefined {
  if (Object.keys(files).length > maxFiles) return new Error(tooBig)
  const entries = checkedFiles(files)
  if (entries instanceof Error) return entries
  let bytes = 0
  for (const [name, text] of entries) {
    if (!isDraftPath(name)) return new Error(unsafe)
    bytes += Buffer.byteLength(text)
    if (bytes > maxBytes) return new Error(tooBig)
  }
}

export function applyWorldChanges(
  current: WorldFiles,
  changes: Record<string, string | null>
): WorldFiles | Error {
  const files = { ...current }
  for (const [name, text] of Object.entries(changes)) {
    if (!isDraftPath(name)) return new Error(unsafe)
    if (text === null) {
      if (!Object.hasOwn(current, name)) return new Error('Unknown game file.')
      delete files[name]
    } else {
      files[name] = text
    }
  }
  return validateDraftFiles(files) ?? files
}

// Compile a new portal against exactly the files it gets on its first visit.
export function portalSeed(files: WorldFiles, slug: string): WorldFiles {
  const prefix = `portals/${slug}/`
  return Object.fromEntries(
    Object.entries(files)
      .filter(([name]) => name.startsWith(prefix))
      .map(([name, text]) => [name.slice(prefix.length), text])
  )
}

export async function materialize(cwd: string, files: WorldFiles) {
  const error = validateDraftFiles(files)
  if (error) return Promise.reject(error)
  for (const [name, text] of Object.entries(files)) {
    const path = join(cwd, name)
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    await writeFile(path, text, { flag: 'wx', mode: 0o600 })
  }
}

function sameEntry(before: Stats, after: Stats) {
  return before.dev === after.dev && before.ino === after.ino
}

async function readText(path: string, expected: Stats) {
  // Check the open handle too. Windows does not expose O_NOFOLLOW.
  const file = await open(
    path,
    constants.O_RDONLY |
      (constants.O_NOFOLLOW ?? 0) |
      (constants.O_NONBLOCK ?? 0)
  )
  try {
    const info = await file.stat()
    if (
      !sameEntry(expected, info) ||
      !info.isFile() ||
      info.nlink !== 1 ||
      info.size !== expected.size
    ) {
      invalidDraft(unsafe)
    }
    const data = Buffer.alloc(info.size + 1)
    let offset = 0
    while (offset < data.length) {
      const { bytesRead } = await file.read(
        data,
        offset,
        data.length - offset,
        null
      )
      if (!bytesRead) break
      offset += bytesRead
    }
    if (offset !== info.size) invalidDraft(unsafe)
    const text = new TextDecoder('utf-8', {
      fatal: true,
      ignoreBOM: true,
    }).decode(data.subarray(0, offset))
    if (text.includes('\0')) invalidDraft(textOnly)
    return text
  } finally {
    await file.close()
  }
}

export async function collect(cwd: string, root: Stats): Promise<WorldFiles> {
  const files: WorldFiles = {}
  let bytes = 0
  let count = 0
  let directories = 0
  async function visit(prefix: string, expected: Stats) {
    const dir = join(cwd, prefix)
    const info = await lstat(dir)
    if (
      !info.isDirectory() ||
      !sameEntry(expected, info) ||
      (await realpath(dir)) !== dir
    ) {
      invalidDraft(unsafe)
    }
    for await (const entry of await opendir(dir)) {
      if (entry.name.startsWith('.')) continue
      const name = prefix ? `${prefix}/${entry.name}` : entry.name
      if (!isDraftPath(name, entry.isDirectory())) invalidDraft(unsafe)
      const path = join(cwd, name)
      const stat = await lstat(path)
      if (stat.isDirectory()) {
        if (++directories > maxFiles * maxDepth) invalidDraft(tooBig)
        await visit(name, stat)
        continue
      }
      if (
        !stat.isFile() ||
        stat.nlink !== 1 ||
        (await realpath(path)) !== path
      ) {
        invalidDraft(unsafe)
      }
      bytes += stat.size
      if (++count > maxFiles || bytes > maxBytes) invalidDraft(tooBig)
      files[name] = await readText(path, stat)
    }
  }
  await visit('', root)
  return files
}

export async function withWorldDraft<T>(
  files: WorldFiles,
  edit: (cwd: string) => Promise<T>
): Promise<{ result: T; files: WorldFiles }> {
  const cwd = await mkdtemp(join(await realpath(tmpdir()), 'zoo-world-'))
  try {
    const root = await lstat(cwd)
    await materialize(cwd, files)
    const result = await edit(cwd)
    return { result, files: await collect(cwd, root) }
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 3 })
  }
}
