import { signal } from '@preact/signals-core'
import {
  maxResultBytes,
  resultFileLimit,
} from '@src/lib/zookeeper/simulation/limits'
import { readResultFile } from '@src/lib/zookeeper/simulation/assets'
import { runJob, isPlot, isSurface } from '@src/lib/zookeeper/simulation/run'
import { REGEXP_UUIDV4 } from '@src/lib/constants'
import { ensureDirectory } from '@src/lib/fileSystem/ensureDirectory'
import { FileAlreadyExists } from '@src/lib/fileSystem/fileOperations'
import { assertProjectPathWithoutSymlinks } from '@src/lib/fileSystem/projectPath'
import fsZds from '@src/lib/fs-zds'
import type {
  OpenProjectSession,
  ProjectSessionService,
} from '@src/lib/projectSession/next/contract'
import { isErr } from '@src/lib/trap'
import { isRecord } from '@src/lib/utils'
import {
  type ClientCommandDefinition,
  ClientCommandError,
} from '@src/lib/zookeeper/clientCommands'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'

const properties: ClientCommandDefinition['input_schema']['properties'] = {
  project_id: { type: 'string' },
  transfer_id: { type: 'string' },
  directory: { type: 'string' },
  path: { type: 'string' },
  offset: { type: 'integer', minimum: 0 },
  size: { type: 'integer', minimum: 1 },
  data: { type: 'string' },
  sha256: { type: 'string' },
  final: { type: 'integer', minimum: 0 },
}

export const saveResultsCommand: ClientCommandDefinition = {
  id: 'project.save_results',
  title: 'Save project results',
  description: 'Reserved for server-generated simulation files.',
  input_schema: {
    type: 'object',
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  },
}

const MiB = 1024 * 1024
const chunkBytes = MiB / 2
const maxFiles = 256 // Keep the entire receipt below the 64 KiB response limit.
const isMesh = (name: string) => name === 'fields.vtu' || isSurface(name)
const invalid = () => new ClientCommandError('Invalid project result transfer.')

function allowedFile(path: string, saved: Map<string, string>) {
  if (
    saved.size >= maxFiles ||
    path.length > 128 ||
    Array.from(saved.keys()).some(
      (name) => name.toLowerCase() === path.toLowerCase()
    )
  ) {
    return false
  }
  if (saved.has('summary.json')) {
    return path === 'report.md'
  }
  return (
    (saved.size === 0 && path === 'report.md') ||
    path === 'summary.json' ||
    isMesh(path) ||
    isPlot(path)
  )
}

function decode(args: Record<string, unknown>, projectId: string) {
  const {
    transfer_id: id,
    directory,
    path,
    offset,
    size,
    data,
    sha256,
    final,
  } = args
  if (
    Object.keys(args).length !==
      saveResultsCommand.input_schema.required.length ||
    args.project_id !== projectId ||
    typeof id !== 'string' ||
    !REGEXP_UUIDV4.test(id) ||
    typeof directory !== 'string' ||
    !runJob(directory) ||
    typeof path !== 'string' ||
    typeof offset !== 'number' ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    typeof size !== 'number' ||
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    size > resultFileLimit(path) ||
    typeof data !== 'string' ||
    data.length === 0 ||
    data.length > Math.ceil(chunkBytes / 3) * 4 ||
    typeof sha256 !== 'string' ||
    !/^[a-f\d]{64}$/.test(sha256) ||
    (final !== 0 && final !== 1)
  ) {
    return invalid()
  }
  const decoded = atob(data)
  const end = offset + decoded.length
  const marker = path === 'report.md'
  if (
    decoded.length > chunkBytes ||
    btoa(decoded) !== data ||
    end > size ||
    Boolean(final) !== (marker && end === size)
  ) {
    return invalid()
  }
  return {
    id,
    directory,
    path,
    offset,
    size,
    sha256,
    final,
    bytes: Uint8Array.from(decoded, (char) => char.charCodeAt(0)),
  }
}

async function digest(bytes: Uint8Array) {
  const data =
    bytes.buffer instanceof ArrayBuffer
      ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      : new Uint8Array(bytes)
  const hash = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('')
}

type Inputs = {
  projectId: string
  opening: OpenProjectSession
  projects: ProjectSessionService
  files: FileOperationsRegistryService
}

type Transfer = {
  id: string
  directory: string
  total: number
  saved: Map<string, string>
  pending?: { path: string; sha256: string; bytes: Uint8Array; offset: number }
}

/** One receiver per outgoing turn. Only save complete files, and publish the report last. */
export function createProjectResultReceiver({
  projectId,
  opening,
  projects,
  files,
}: Inputs) {
  const root = opening.project.peek().contents.path
  const saving = signal(false)
  let expected = 0
  let transfer: Transfer | undefined
  let busy = false
  let unsubscribe: (() => void) | undefined
  const seen = new Set<string>()

  function discard() {
    transfer = undefined
    unsubscribe?.()
    unsubscribe = undefined
    saving.value = expected > 0
  }

  function writable() {
    const project = opening.project.peek()
    return (
      projectId.startsWith('local:') &&
      projectId.length > 6 &&
      !opening.signal.aborted &&
      projects.currentSession.peek() === opening &&
      project.contents.path === root &&
      !project.storage &&
      project.metadata.readWriteAccess
    )
  }

  async function check(path: string, current: () => boolean) {
    await assertProjectPathWithoutSymlinks(files, root, path)
    if (!current()) {
      return Promise.reject(invalid())
    }
  }

  async function reserve(directory: string, current: () => boolean) {
    const parent = fsZds.join(root, 'analysis')
    await check(parent, current)
    await ensureDirectory(files, parent)
    await check(parent, current)
    const target = fsZds.join(root, directory)
    const run = fsZds.dirname(target)
    await check(run, current)
    try {
      await files.createDirectory(run)
    } catch (error) {
      if (error instanceof FileAlreadyExists) {
        return new ClientCommandError('directory_exists')
      }
      return Promise.reject(error)
    }
    await check(target, current)
    await files.createDirectory(target)
    return directory
  }

  function validContent(
    path: string,
    bytes: Uint8Array,
    saved: Map<string, string>
  ) {
    if (isMesh(path)) {
      return true
    }
    if (/\.png$/i.test(path)) {
      return [137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => bytes[i] === n)
    }
    const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    if (!source.trim() || source.includes('\0')) {
      return false
    }
    if (path === 'summary.json') {
      return isRecord(JSON.parse(source))
    }
    if (path === 'report.md') {
      return (
        saved.has('summary.json') ||
        /^# Analysis incomplete(?:\r?\n|$)/.test(source)
      )
    }
    return false
  }

  async function receive(
    args: Record<string, unknown>,
    isCurrent: () => boolean
  ) {
    if (!isCurrent() || !writable()) {
      return invalid()
    }
    const chunk = decode(args, projectId)
    if (isErr(chunk)) {
      return chunk
    }
    const { id, directory, path, offset, size, bytes, sha256, final } = chunk
    if (!transfer) {
      if (seen.has(id) || seen.size >= 16) {
        return invalid()
      }
      seen.add(id)
      transfer = {
        id,
        directory,
        total: 0,
        saved: new Map(),
      }
      // The local receiver requires the same active opening for all chunks,
      // including the intervals between completed files and the final report.
      if (expected) expected--
      saving.value = true
      unsubscribe = projects.currentSession.subscribe((session) => {
        if (session !== opening) {
          discard()
        }
      })
    }
    const active = transfer
    const current = () => transfer === active && isCurrent() && writable()
    if (!current() || active.id !== id || active.directory !== directory) {
      return invalid()
    }
    if (!active.pending) {
      if (
        offset !== 0 ||
        !allowedFile(path, active.saved) ||
        active.total + size > maxResultBytes
      ) {
        return invalid()
      }
      active.total += size
      if (!active.saved.size) {
        const dest = await reserve(directory, current)
        if (isErr(dest)) {
          return dest
        }
        if (!current()) {
          return invalid()
        }
      }
      active.pending = { path, sha256, offset: 0, bytes: new Uint8Array(size) }
    }
    const file = active.pending
    if (
      file.path !== path ||
      file.sha256 !== sha256 ||
      file.offset !== offset ||
      file.bytes.length !== size
    ) {
      return invalid()
    }
    file.bytes.set(bytes, offset)
    file.offset += bytes.length
    if (file.offset !== size) {
      return null
    }
    if (
      (await digest(file.bytes)) !== sha256 ||
      !validContent(path, file.bytes, active.saved) ||
      !current()
    ) {
      return invalid()
    }
    const target = fsZds.join(root, directory, path)
    await check(target, current)
    await files.createFile(target, file.bytes)
    await check(target, current)
    const readback = await readResultFile(opening, files, target, size)
    if (
      readback.length !== size ||
      (await digest(readback)) !== sha256 ||
      !current()
    ) {
      return invalid()
    }
    const error = projects.applyFileMutation(opening, {
      type: 'created',
      path: target,
    })
    if (isErr(error) || !current()) {
      return invalid()
    }
    active.saved.set(path, sha256)
    active.pending = undefined
    if (!final) {
      return null
    }
    return {
      directory,
      sha256: Object.fromEntries(active.saved),
    }
  }

  return {
    saving,
    expectResult() {
      expected++
      saving.value = true
      return () => {
        if (expected) expected--
        saving.value = expected > 0 || !!transfer
      }
    },
    cancelExpected() {
      expected = 0
      saving.value = !!transfer
    },
    discard,
    async accept(
      requestId: string,
      args: Record<string, unknown>,
      isCurrent: () => boolean
    ) {
      // Older brokers may expose all client commands to generic tool calls.
      // Only accept the request ID namespace used by send_result_chunk.
      if (
        busy ||
        !requestId.startsWith('result-') ||
        !REGEXP_UUIDV4.test(requestId.slice(7))
      ) {
        return invalid()
      }
      busy = true
      try {
        const result = await receive(args, isCurrent)
        if (result !== null) {
          discard()
        }
        return result
      } catch {
        // Never expose filesystem paths, source text or chunk data over the socket.
        discard()
        return new ClientCommandError(
          'Could not save and verify project results.'
        )
      } finally {
        busy = false
      }
    },
  }
}
