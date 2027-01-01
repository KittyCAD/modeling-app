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
  let decoded: string
  try {
    decoded = atob(data)
  } catch {
    return invalid()
  }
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
  ownsOpening?: () => boolean
  files: FileOperationsRegistryService
}

type Transfer = {
  approved: boolean
  id: string
  directory: string
  total: number
  saved: Map<string, string>
  pending?: { path: string; sha256: string; bytes: Uint8Array; offset: number }
}

type Chunk = Exclude<ReturnType<typeof decode>, Error>

function canAppend(active: Transfer, chunk: Chunk) {
  if (active.id !== chunk.id || active.directory !== chunk.directory)
    return false
  const file = active.pending
  return file
    ? file.path === chunk.path &&
        file.sha256 === chunk.sha256 &&
        file.offset === chunk.offset &&
        file.bytes.length === chunk.size
    : chunk.offset === 0 &&
        allowedFile(chunk.path, active.saved) &&
        active.total + chunk.size <= maxResultBytes
}

/** One receiver per outgoing turn. Only save complete files, and publish the report last. */
export function createProjectResultReceiver({
  projectId,
  opening,
  projects,
  ownsOpening,
  files,
}: Inputs) {
  const root = opening.project.peek().contents.path
  const saving = signal(false)
  let approvals = 0
  let transfer: Transfer | undefined
  let last:
    | {
        args: Record<string, unknown>
        connected: () => boolean
        wake?: () => void
        completed?: boolean
        response: ReturnType<typeof receive>
      }
    | undefined
  let busy = false
  let unsubscribe: (() => void) | undefined
  const seen = new Set<string>()

  function finish() {
    transfer = undefined
    unsubscribe?.()
    unsubscribe = undefined
    saving.value = false
  }

  function discard() {
    approvals = 0
    last?.wake?.()
    last = undefined
    finish()
  }

  // Only an explicit decision on this turn can authorize one late transfer
  // to its original opening. A tab claim alone does not own the write lock.
  function ownsApprovedResult() {
    return (
      (transfer?.approved ?? approvals > 0) &&
      !!ownsOpening?.() &&
      projects.findRetained({ type: 'local', path: root }) === opening
    )
  }

  function writable() {
    const project = opening.project.peek()
    return (
      projectId.startsWith('local:') &&
      projectId.length > 6 &&
      !opening.signal.aborted &&
      (projects.currentSession.peek() === opening || ownsApprovedResult()) &&
      project.contents.path === root &&
      !project.storage &&
      project.metadata.readWriteAccess
    )
  }

  // An unacknowledged chunk belongs to the turn. Pause at the next check
  // until the new socket retries that exact chunk, or the turn ends.
  async function waitForRetry() {
    while (last && !last.connected() && writable()) {
      const retry = Promise.withResolvers<undefined>()
      last.wake = () => retry.resolve(undefined)
      await retry.promise
    }
  }

  async function verify(current: () => boolean, read: () => Promise<boolean>) {
    // Repeat read-only checks if we changed sockets during the filesystem call.
    while (last) {
      await waitForRetry()
      if (!current()) return Promise.reject(invalid())
      const connected = last.connected
      const valid = await read()
      if (connected !== last?.connected || !connected()) continue
      if (valid && current()) return
      break
    }
    return Promise.reject(invalid())
  }

  function check(path: string, current: () => boolean) {
    return verify(current, async () => {
      await assertProjectPathWithoutSymlinks(files, root, path)
      return true
    })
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

  async function receive(chunk: Chunk, isCurrent: () => boolean) {
    if (!isCurrent() || !writable()) {
      return invalid()
    }
    const { id, directory, path, offset, size, bytes, sha256, final } = chunk
    if (!transfer) {
      if (seen.has(id) || seen.size >= 16) {
        return invalid()
      }
      seen.add(id)
      transfer = {
        approved: approvals > 0,
        id,
        directory,
        total: 0,
        saved: new Map(),
      }
      saving.value = true
      unsubscribe = projects.currentSession.subscribe((session) => {
        if (session !== opening && !ownsApprovedResult()) {
          discard()
        }
      })
    }
    const active = transfer
    const current = () =>
      transfer === active && isCurrent() && writable() && !!last?.connected()
    if (!current() || !canAppend(active, chunk)) return invalid()
    if (!active.pending) {
      active.total += size
      if (!active.saved.size) {
        const dest = await reserve(directory, current)
        if (isErr(dest)) {
          return dest
        }
        await waitForRetry()
        if (!current()) {
          return invalid()
        }
        // A directory collision can be retried under a fresh transfer ID.
        if (active.approved) approvals--
      }
      active.pending = { path, sha256, offset: 0, bytes: new Uint8Array(size) }
    }
    const file = active.pending
    file.bytes.set(bytes, offset)
    file.offset += bytes.length
    if (file.offset !== size) {
      return null
    }
    const hash = await digest(file.bytes)
    await waitForRetry()
    if (
      hash !== sha256 ||
      !validContent(path, file.bytes, active.saved) ||
      !current()
    ) {
      return invalid()
    }
    const target = fsZds.join(root, directory, path)
    await check(target, current)
    await files.createFile(target, file.bytes)
    await verify(current, async () => {
      const readback = await readResultFile(opening, files, target, size)
      return readback.length === size && (await digest(readback)) === sha256
    })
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
    projectId,
    saving,
    approveResult() {
      approvals++
    },
    discard,
    async accept(
      requestId: string,
      args: Record<string, unknown>,
      sameTurn: () => boolean,
      connected: () => boolean,
      attached: () => boolean
    ) {
      // Older brokers may expose all client commands to generic tool calls.
      // Only accept the request ID namespace used by send_result_chunk.
      if (
        !connected() ||
        !sameTurn() ||
        opening.signal.aborted ||
        !requestId.startsWith('result-') ||
        !REGEXP_UUIDV4.test(requestId.slice(7))
      ) {
        return invalid()
      }
      const isCurrent = () => sameTurn() && (attached() || ownsApprovedResult())
      const canWrite = isCurrent() && writable()
      // Replaying a verified receipt needs no new write. An in-flight chunk
      // still requires permission for the original opening.
      if (
        last &&
        (last.completed || canWrite) &&
        !last.connected() &&
        Object.keys(args).length ===
          saveResultsCommand.input_schema.required.length &&
        saveResultsCommand.input_schema.required.every(
          (key) => last?.args[key] === args[key]
        )
      ) {
        last.connected = connected
        last.wake?.()
        return last.response
      }
      if (busy || !canWrite) return invalid()
      // On reconnect the broker can retry the last chunk or advance to
      // the next one. Reject a mismatch before replacing the pending receipt.
      const chunk = decode(args, projectId)
      if (
        transfer &&
        last &&
        !last.connected() &&
        (isErr(chunk) || !canAppend(transfer, chunk))
      )
        return invalid()
      busy = true
      const reply = Promise.withResolvers<Awaited<ReturnType<typeof receive>>>()
      const completed = last?.completed ? last : undefined
      last = { args, connected, response: reply.promise }
      function rejectChunk() {
        // A bad retry cannot erase a verified receipt or revive a canceled turn.
        if (last?.response === reply.promise) last = completed
        finish()
      }
      try {
        const result = isErr(chunk) ? chunk : await receive(chunk, isCurrent)
        if (isErr(result)) rejectChunk()
        else if (result !== null) {
          if (last) last.completed = true
          finish()
        }
        reply.resolve(result)
      } catch {
        // Never expose filesystem paths, source text or chunk data over the socket.
        rejectChunk()
        reply.resolve(
          new ClientCommandError('Could not save and verify project results.')
        )
      } finally {
        busy = false
      }
      return reply.promise
    },
  }
}
