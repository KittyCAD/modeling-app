import type { Client } from '@kittycad/lib'
import type { App } from '@src/lib/app'
import type { ProjectArchiveFile } from '@src/lib/cloudProjects/runtime/types'
import { PENDING_COMMAND_TIMEOUT } from '@src/lib/constants'
import fsZds from '@src/lib/fs-zds'
import type { KclSourceSnapshot } from '@src/lib/kcl/execution/sources'
import { kclGeometryService } from '@src/lib/kcl/registry/contract'
import {
  BodyCheckError,
  capturePart,
  EngineUnavailableError,
  type ModelFile,
  MultipleSolidsError,
  type Part,
  parseSelection,
  partExtension,
  readImports,
} from '@src/lib/manufacturing/part'
import { isErr } from '@src/lib/trap'

type ArchiveFiles = ReadonlyMap<string, Uint8Array>

function kclFiles(files: readonly ProjectArchiveFile[]): ArchiveFiles {
  return new Map(
    files
      .filter((file) => partExtension.test(file.relativePath))
      .map((file) => [file.relativePath, file.data])
  )
}

// Evaluate the bytes that Factory will receive, independently of the visible editor.
async function modelSource(
  part: Part,
  client: Client,
  archives: Map<string, ArchiveFiles>,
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
      archive = kclFiles(saved)
      archives.set(key, archive)
    }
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
    readImports(await wasm),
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

export async function checkBodies(
  app: Pick<App, 'registry' | 'wasmPromise'>,
  client: Client,
  models: readonly Part[],
  lifetime: AbortSignal,
  localFiles?: readonly ProjectArchiveFile[]
): Promise<Map<string, ModelFile[]> | Error> {
  const parts = parseSelection(
    models,
    models[0]?.project?.id ? 'revision' : 'submission'
  )
  if (isErr(parts)) return parts
  const archives = new Map<string, ArchiveFiles>()
  const local = localFiles && kclFiles(localFiles)
  const importsByEntry = new Map<string, ModelFile[]>()
  for (const part of parts) {
    const signal = AbortSignal.any([
      lifetime,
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
        app.wasmPromise,
        signal,
        local
      )
      signal.throwIfAborted()
      if (isErr(model)) return new BodyCheckError(part, model.message)
      const body = await app.registry
        .required(kclGeometryService)
        .inspect(model.snapshot, signal)
      if (signal.aborted) return problem()
      if (body === 'unavailable') return new EngineUnavailableError(part)
      if (body === 'empty')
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
      // A confirmed solid is sufficient for the quote even when the engine
      // could not classify every remaining object.
      if (body !== 'solid' && body !== 'solid-incomplete') return problem()
      importsByEntry.set(part.entry, model.imports)
    } catch {
      return problem()
    }
  }
  return importsByEntry
}
