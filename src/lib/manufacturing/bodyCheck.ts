import type { Client } from '@kittycad/lib'
import type { App } from '@src/lib/app'
import type { ProjectArchiveFile } from '@src/lib/cloudProjects/runtime/types'
import { PENDING_COMMAND_TIMEOUT } from '@src/lib/constants'
import fsZds from '@src/lib/fs-zds'
import type { KclGeometryService } from '@src/lib/kcl/execution/inspectGeometry'
import type { KclSourceSnapshot } from '@src/lib/kcl/execution/sources'
import { kclGeometryService } from '@src/lib/kcl/registry/contract'
import {
  BodyCheckError,
  capturePart,
  EngineUnavailableError,
  type ModelFile,
  type ModelWarning,
  MultipleSolidsError,
  type Part,
  parseSelection,
  partExtension,
  readImports,
  stepExtension,
} from '@src/lib/manufacturing/part'
import { stepSnapshot } from '@src/lib/step/snapshot'
import { isErr } from '@src/lib/trap'

type ArchiveFiles = ReadonlyMap<string, Uint8Array>

function modelFiles(
  files: readonly ProjectArchiveFile[],
  parts: readonly Part[]
): ArchiveFiles {
  const entries = new Set(parts.map((part) => part.entry))
  const needsKcl = parts.some((part) => partExtension.test(part.entry))
  return new Map(
    files
      .filter(
        ({ relativePath }) =>
          (needsKcl && partExtension.test(relativePath)) ||
          entries.has(relativePath)
      )
      .map((file) => [file.relativePath, file.data])
  )
}

// Check the exchange markers and stop at the first entity assignment.
// Read individual records so ordinary models need only a few decoded lines.
function hasStepData(bytes: Uint8Array) {
  const separator = ';'.charCodeAt(0)
  const header = bytes.indexOf(separator)
  const end = bytes.lastIndexOf(separator)
  const trailer = bytes.lastIndexOf(separator, end - 1)
  if (header < 0 || trailer <= header) return false
  const decoder = new TextDecoder()
  const record = (from: number, to: number) =>
    decoder.decode(bytes.subarray(from, to)).trim()
  if (
    record(0, header).toUpperCase() !== 'ISO-10303-21' ||
    record(trailer + 1, end).toUpperCase() !== 'END-ISO-10303-21'
  )
    return false
  let data = false
  for (let start = header + 1; start < trailer; ) {
    const next = bytes.indexOf(separator, start)
    const line = record(start, next)
    if (/\bDATA\b/i.test(line)) data = true
    if (data && /#\d+\s*=\s*(?:[A-Z_][A-Z_0-9]*\s*)?\(/i.test(line)) return true
    start = next + 1
  }
  return false
}

// Evaluate the bytes that Factory will receive, independently of the visible editor.
async function modelSource(
  part: Part,
  client: Client,
  archives: Map<string, ArchiveFiles>,
  parts: readonly Part[],
  wasm: App['wasmPromise'],
  signal: AbortSignal,
  local?: ArchiveFiles
): Promise<{ snapshot: KclSourceSnapshot; imports: ModelFile[] } | Error> {
  const project = part.project
  let archive = local
  if (project.id && project.version) {
    const key = JSON.stringify([project.id, project.version])
    archive = archives.get(key)
    if (!archive) {
      const { downloadRemoteProjectArchive } = await import(
        '@src/lib/cloudProjects/runtime/api'
      )
      const { parseProjectArchive } = await import(
        '@src/lib/cloudProjects/runtime/archive'
      )
      const zip = await downloadRemoteProjectArchive(
        { enabled: true, token: client.token, baseUrl: client.baseUrl },
        project.id,
        project.version,
        undefined,
        signal
      )
      const saved = await parseProjectArchive(zip)
      archive = modelFiles(
        saved,
        parts.filter((p) => p.project.version === project.version)
      )
      archives.set(key, archive)
    }
  }

  if (stepExtension.test(part.entry)) {
    signal.throwIfAborted()
    const bytes = archive
      ? archive.get(part.entry)
      : new Uint8Array(await part.files[0].data.arrayBuffer())
    if (!bytes?.length)
      return new Error(
        part.entry + ' is missing or empty. Save the file and try again.'
      )
    if (!hasStepData(bytes))
      return new Error(
        part.entry + ' is not a complete STEP file. Export it again.'
      )
    return { snapshot: stepSnapshot(bytes, 'brep'), imports: [] }
  }
  const selected = await capturePart(
    part.source,
    part.entry,
    async (path) => {
      signal.throwIfAborted()
      if (archive) {
        const bytes = archive.get(path)
        return bytes && new Blob([bytes.slice()])
      }
      return part.files.find((file) => file.path === path)?.data
    },
    async (data) => readImports(await wasm)(data),
    project
  )
  if (isErr(selected)) return selected
  // Use the editor's source paths for a bound project. Archived revisions
  // without a local opening still execute in an isolated virtual root.
  const root = project.root || '/factory'
  const files = new Map<string, Uint8Array>()
  const imports: ModelFile[] = []
  for (const { path, data } of selected.files) {
    signal.throwIfAborted()
    const bytes = archive?.get(path) ?? new Uint8Array(await data.arrayBuffer())
    files.set(fsZds.join(root, path), bytes)
    if (path !== selected.entry) imports.push({ path, size: bytes.byteLength })
  }
  return { snapshot: { src: fsZds.join(root, selected.entry), files }, imports }
}

// The entry and its imports are captured in traversal order. Ignore the
// project root and unrelated saves when comparing a warning with Review.
async function modelFingerprint(snapshot: KclSourceSnapshot) {
  const hashes = await Promise.all(
    Array.from(snapshot.files.values(), async (bytes) => {
      const hash = await crypto.subtle.digest(
        'SHA-256',
        bytes.buffer instanceof ArrayBuffer
          ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
          : bytes.slice()
      )
      return Array.from(new Uint8Array(hash), (b) =>
        b.toString(16).padStart(2, '0')
      ).join('')
    })
  )
  return hashes.join('')
}

async function inspectWithDeadline(
  geometry: KclGeometryService | undefined,
  snapshot: KclSourceSnapshot,
  signal: AbortSignal
) {
  if (!geometry) return
  // A pending engine command may not settle when its scene is canceled.
  const controller = new AbortController()
  const timeout = Promise.withResolvers<'timeout'>()
  // zds-performance-exception: network-deadline -- Abort geometry inspection if the engine never replies.
  const timer = setTimeout(() => {
    timeout.resolve('timeout')
    controller.abort()
  }, 30_000)
  try {
    return await Promise.race([
      geometry.inspect(snapshot, AbortSignal.any([signal, controller.signal])),
      timeout.promise,
    ])
  } finally {
    clearTimeout(timer)
  }
}

export type BodyCheck = { helpers: ModelFile[]; modelWarning?: ModelWarning }

export async function checkBodies(
  app: Pick<App, 'registry' | 'wasmPromise'>,
  client: Client,
  models: readonly Part[],
  lifetime: AbortSignal,
  localFiles?: readonly ProjectArchiveFile[]
): Promise<Map<string, BodyCheck> | Error> {
  const parts = parseSelection(
    models,
    models[0]?.project?.id ? 'revision' : 'submission'
  )
  if (isErr(parts)) return parts
  const archives = new Map<string, ArchiveFiles>()
  const local = localFiles && modelFiles(localFiles, parts)
  const checks = new Map<string, BodyCheck>()
  for (const part of parts) {
    const signal = AbortSignal.any([
      lifetime,
      // zds-performance-exception: network-deadline -- Bound the pending body check for each selected part.
      AbortSignal.timeout(PENDING_COMMAND_TIMEOUT),
    ])
    const problem = () =>
      new BodyCheckError(
        part,
        'Could not verify the 3D body in ' +
          part.entry +
          '. Check the model and engine connection, then try again.'
      )
    try {
      signal.throwIfAborted()
      const model = await modelSource(
        part,
        client,
        archives,
        parts,
        app.wasmPromise,
        signal,
        local
      )
      signal.throwIfAborted()
      if (isErr(model)) return new BodyCheckError(part, model.message)
      const geometry = app.registry.optional(kclGeometryService)
      const step = stepExtension.test(part.entry)
      const body = await inspectWithDeadline(
        geometry,
        model.snapshot,
        signal
      ).catch((error: unknown) => {
        if (!step || lifetime.aborted) return problem()
        const name = error instanceof Error ? error.name : undefined
        if (signal.aborted || name === 'TimeoutError')
          return 'unavailable' as const
        if (name === 'AbortError') return problem()
        return 'unknown' as const
      })
      if (
        body instanceof Error ||
        lifetime.aborted ||
        (signal.aborted && !step)
      )
        return problem()
      if (body === 'empty' && !step)
        return new BodyCheckError(
          part,
          part.entry + ' has no 3D body. Choose a model with one solid body.'
        )
      if (body === 'multiple') return new MultipleSolidsError(part)
      if (body === 'surface')
        return new BodyCheckError(
          part,
          part.entry +
            ' contains only surfaces. Choose a model with one solid body.'
        )
      // A STEP import can yield no scene IDs or fold multiple solids into one.
      if (step || body === 'timeout') {
        const fingerprint = await modelFingerprint(model.snapshot)
        lifetime.throwIfAborted()
        const unavailable =
          signal.aborted ||
          !body ||
          body === 'unavailable' ||
          body === 'timeout'
        checks.set(part.entry, {
          helpers: model.imports,
          modelWarning: {
            fingerprint,
            reason: unavailable ? 'unavailable' : 'unverified',
          },
        })
        continue
      }
      if (body === 'unavailable') return new EngineUnavailableError(part)
      // A confirmed solid is sufficient for the quote even when the engine
      // could not classify every remaining object.
      if (body !== 'solid' && body !== 'solid-incomplete') return problem()
      checks.set(part.entry, { helpers: model.imports })
    } catch {
      return problem()
    }
  }
  return checks
}
