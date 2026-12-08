import type {
  KclProject,
  OutputFormat3d,
} from '@rust/kcl-lib/bindings/ModelingCmd'
import type { KclManager } from '@src/lang/KclManager'
import { traverse } from '@src/lang/queryAst'
import { namedViewsForExport } from '@src/lang/std/kclNamedViews'
import { parse, resultIsOk } from '@src/lang/wasm'
import { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import fsZds from '@src/lib/fs-zds'
import { isDesktop } from '@src/lib/isDesktop'
import {
  readKclFileExtensions,
  readKclVersion,
} from '@src/lib/kcl/execution/nativeInputs'
import {
  createKclRuntime,
  type KclRuntime,
} from '@src/lib/kcl/execution/runtime'
import type { KclSourceSnapshot } from '@src/lib/kcl/execution/sources'
import { connectScene } from '@src/lib/kcl/scene/connection'
import { activeViewSignal, moduleKeyOf } from '@src/lib/kclNamedViewActivation'
import { getRelativePathIfContained } from '@src/lib/paths'
import {
  createRustContext,
  type default as RustContext,
} from '@src/lib/rustContext'
import { isErr } from '@src/lib/trap'
import type { DeepPartial } from '@src/lib/types'
import { isRecord } from '@src/lib/utils'

type ExportReplayStage = 'rebuilding' | 'generating'
type ExportStageListener = (stage: ExportReplayStage) => void
type ExportFormat = DeepPartial<OutputFormat3d>
type SolidWorksFormat = Parameters<RustContext['exportSolidWorks']>[0]

/** The native importer also loads external buffers referenced by JSON glTF. */
function externalGltfBuffers(path: string, bytes: Uint8Array) {
  if (!/\.(?:gltf|glb)$/i.test(path)) return []
  try {
    const document: unknown = JSON.parse(new TextDecoder().decode(bytes))
    if (!isRecord(document) || !Array.isArray(document.buffers)) return []
    return document.buffers.flatMap((buffer: unknown) => {
      const uri = isRecord(buffer) ? buffer.uri : undefined
      return typeof uri === 'string' && !uri.startsWith('data:') ? [uri] : []
    })
  } catch {
    // Binary GLBs carry their buffers inline. The native parser reports invalid models.
    return []
  }
}

/** Capture editor contents before opening the destination dialog or connecting. */
export async function captureExportReplay(
  kclManager: KclManager,
  signal = new AbortController().signal
) {
  const { systemDeps, rustContext, path, code: contents } = kclManager
  const { wasmInstancePromise: wasm, settings, fileOperations } = systemDeps
  const src = path || 'main.kcl'
  const projectPath = systemDeps.project.peek()?.path
  const token = systemDeps.getExportToken?.()
  const configuration = structuredClone(
    systemDeps.kclExecutionSettings.configuration.peek()
  )
  const activeView = structuredClone(activeViewSignal.peek())
  const { camControls } = kclManager.sceneInfra
  const fallbackDistance = camControls.camera.position.distanceTo(
    camControls.target
  )
  const editorFiles = new Map(
    rustContext.projectSourceFiles.map(({ path, text }) => [
      fsZds.join(path),
      text,
    ])
  )
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  const captureLegacySources = async (): Promise<KclSourceSnapshot> => {
    // Legacy desktop execution uses these same file operations for relative CAD
    // imports. The native executor chooses the common root for the upload.
    const storageFor = systemDeps.projectSession?.storageFor
    const localDesktopProject =
      isDesktop() &&
      !!projectPath &&
      getRelativePathIfContained(projectPath, src) !== undefined &&
      storageFor?.(projectPath).externalChanges !== 'snapshot'
    const instance = await wasm
    const files = new Map<string, Uint8Array>([
      [fsZds.join(src), encoder.encode(contents)],
    ])
    const captureDependency = async (
      from: string,
      name: string,
      isCadDependency: boolean
    ) => {
      signal.throwIfAborted()
      // Reject Unix, Windows/UNC, drive-relative, and URI paths before resolving.
      if (/^(?:[/\\]|[a-z][a-z0-9+.-]*:)/i.test(name)) {
        return Promise.reject(
          new Error(`Import ${name} must use a relative path.`)
        )
      }
      const path = fsZds.resolve(fsZds.dirname(from), name)
      if (
        !projectPath ||
        (getRelativePathIfContained(projectPath, path) === undefined &&
          !(
            localDesktopProject &&
            isCadDependency &&
            storageFor?.(path).externalChanges !== 'snapshot'
          ))
      ) {
        return Promise.reject(
          new Error(`Import ${name} is outside the export project.`)
        )
      }
      if (!files.has(path)) {
        const text = editorFiles.get(path)
        files.set(
          path,
          text === undefined
            ? await fileOperations.readFile(path)
            : encoder.encode(text)
        )
      }
      return path
    }
    const kclFiles = new Set(files.keys())
    for (const filename of kclFiles) {
      signal.throwIfAborted()
      const program = parse(decoder.decode(files.get(filename)), instance)
      if (isErr(program)) return Promise.reject(program)
      if (!resultIsOk(program)) {
        return Promise.reject(
          new Error(program.errors[0]?.message ?? `Unable to parse ${filename}`)
        )
      }
      const imports: { name: string; kcl: boolean }[] = []
      traverse(program.program, {
        enter(node) {
          if (node.type !== 'ImportStatement') return
          if (node.path.type === 'Kcl')
            imports.push({ name: node.path.filename, kcl: true })
          if (node.path.type === 'Foreign')
            imports.push({ name: node.path.path, kcl: false })
        },
      })
      for (const { name, kcl } of imports) {
        const dependency = await captureDependency(filename, name, !kcl)
        if (kcl) {
          kclFiles.add(dependency)
        } else {
          const bytes = files.get(dependency)
          if (!bytes) continue
          for (const buffer of externalGltfBuffers(dependency, bytes)) {
            await captureDependency(dependency, buffer, true)
          }
        }
      }
    }
    return { src, files }
  }
  const captureSources = systemDeps.captureExportSources
  const capture = () => {
    if (!captureSources) return captureLegacySources()
    const extensions = readKclFileExtensions(wasm)
    return Promise.all([
      captureSources({
        document: { src: path || undefined, contents },
        unnamedPath: 'main.kcl',
        signal,
        include: async (path) => {
          const lowerPath = path.toLowerCase()
          return (
            lowerPath.endsWith('.bin') ||
            (await extensions).some((extension) =>
              lowerPath.endsWith(extension)
            )
          )
        },
      }),
      extensions,
    ]).then(([snapshot]) => snapshot)
  }
  const sources = await capture()
  if (isErr(sources)) return Promise.reject(sources)
  signal.throwIfAborted()
  const kclVersion = await readKclVersion(contents, wasm)
  if (isErr(kclVersion)) return Promise.reject(kclVersion)
  signal.throwIfAborted()
  return {
    sources,
    kclVersion,
    token,
    wasm,
    settings,
    configuration,
    activeView,
    fallbackDistance,
  }
}

export type ExportReplaySnapshot = Awaited<
  ReturnType<typeof captureExportReplay>
>

async function withExportSession<T>(
  snapshot: ExportReplaySnapshot,
  signal: AbortSignal,
  exportModel: (
    runtime: KclRuntime,
    manager: ConnectionManager,
    rust: ReturnType<typeof createRustContext>
  ) => Promise<T>
): Promise<T> {
  signal.throwIfAborted()
  const manager = new ConnectionManager({ settingsActor: snapshot.settings })
  const connection = await connectScene({
    manager,
    token: snapshot.token ?? '',
    size: { width: 256, height: 256 },
    presentation: 'local',
    kclVersion: snapshot.kclVersion,
    timeoutMs: 30_000,
    signal,
  })
  if (isErr(connection)) return Promise.reject(connection)
  let runtime: KclRuntime | undefined
  let rust: ReturnType<typeof createRustContext> | undefined
  try {
    signal.throwIfAborted()
    runtime = await createKclRuntime(
      snapshot.wasm,
      manager,
      () => snapshot.configuration
    )
    signal.throwIfAborted()
    rust = createRustContext(
      snapshot.wasm,
      manager,
      snapshot.settings,
      0,
      undefined,
      runtime.nativeContextHost
    )
    return await exportModel(runtime, manager, rust)
  } finally {
    connection.dispose()
    rust?.destroy()
    await runtime?.dispose()
  }
}

export async function exportReplay(
  snapshot: ExportReplaySnapshot,
  format: ExportFormat,
  signal: AbortSignal,
  onStage: ExportStageListener
) {
  onStage('rebuilding')
  return withExportSession(snapshot, signal, async (runtime, manager, rust) => {
    const execution = await runtime.execute(snapshot.sources)
    signal.throwIfAborted()
    const batch = execution.namedViews?.batch
    const active = snapshot.activeView
    const view =
      active &&
      active !== 'kclDefault' &&
      batch?.namedViews.find(
        ({ info }) =>
          info.name === active.name &&
          moduleKeyOf(info.modulePath) === active.moduleKey
      )
    const visibility = view ? view.visibility : batch?.defaultView
    if (visibility)
      await manager.setObjectsHidden(new Map(Object.entries(visibility)))
    signal.throwIfAborted()
    onStage('generating')
    const options =
      format.type === 'gltf' || format.type === 'step'
        ? {
            ...format,
            views: namedViewsForExport({
              namedViewResolution: execution.namedViews,
              fallbackDistance: snapshot.fallbackDistance,
            }),
          }
        : format
    const files = await rust.export(options, snapshot.configuration)
    signal.throwIfAborted()
    if (!files?.length)
      return Promise.reject(new Error('The export returned no files.'))
    return files
  })
}

export async function exportReplaySolidWorks(
  snapshot: ExportReplaySnapshot,
  format: SolidWorksFormat,
  kclSource: KclProject,
  signal: AbortSignal,
  onStage: ExportStageListener
) {
  onStage('generating')
  return withExportSession(
    snapshot,
    signal,
    async (_runtime, _manager, rust) => {
      const files = await rust.exportSolidWorks(
        format,
        snapshot.configuration,
        kclSource
      )
      signal.throwIfAborted()
      return files
    }
  )
}
