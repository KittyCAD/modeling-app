import { base64ToBytes } from '@src/lib/base64'
import { getProjectInfo } from '@src/lib/desktop'
import { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import fsZds from '@src/lib/fs-zds'
import { readKclVersion } from '@src/lib/kcl/execution/nativeInputs'
import { createKclRuntime } from '@src/lib/kcl/execution/runtime'
import { connectScene } from '@src/lib/kcl/scene/connection'
import { collectProjectFilesForUpload } from '@src/lib/projectSession/projectFiles'
import { PROJECT_THUMBNAIL_SIZE } from '@src/lib/screenshot'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import { isErr } from '@src/lib/trap'
import { isArray } from '@src/lib/utils'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'

/** Render the saved project in a separate engine session without touching the active editor. */
export async function renderProjectThumbnail({
  fileOperations,
  projectPath,
  settings,
  token,
  wasm,
  signal: canceled,
}: {
  fileOperations: FileOperationsRegistryService
  projectPath: string
  settings: SettingsRegistryService
  token: string
  wasm: Promise<ModuleType>
  signal: AbortSignal
}): Promise<Uint8Array | undefined> {
  const signal = AbortSignal.any([canceled, AbortSignal.timeout(60_000)])
  const project = await getProjectInfo(
    fileOperations,
    projectPath,
    await wasm,
    {
      createMissingEntrypoint: false,
      readOnly: true,
    }
  )
  if (signal.aborted || !project.default_file) return
  const sourceFiles = await collectProjectFilesForUpload({
    fileOperations,
    projectRoot: projectPath,
  })
  const files = new Map(
    sourceFiles.map(({ relativePath, data }) => [
      fsZds.join(projectPath, relativePath),
      data,
    ])
  )
  const src = fsZds.join(project.default_file)
  const entrypoint = files.get(src)
  if (!entrypoint || signal.aborted) return
  const kclVersion = await readKclVersion(
    new TextDecoder().decode(entrypoint),
    wasm
  )
  if (isErr(kclVersion)) return

  const manager = new ConnectionManager({ settingsActor: settings.actor })
  const scene = await connectScene({
    manager,
    token,
    size: PROJECT_THUMBNAIL_SIZE,
    presentation: 'streamed',
    receiveVideo: false,
    signal,
    timeoutMs: 30_000,
    kclVersion,
  })
  if (isErr(scene)) {
    if (!signal.aborted) return Promise.reject(scene)
    return
  }
  let runtime: Awaited<ReturnType<typeof createKclRuntime>> | undefined
  try {
    runtime = await createKclRuntime(wasm, manager, () =>
      jsAppSettings(settings.current.peek())
    )
    if (signal.aborted) return
    await runtime.execute({ src, files })
    if (signal.aborted) return
    await scene.send({
      type: 'modeling_cmd_req',
      cmd_id: crypto.randomUUID(),
      cmd: {
        type: 'zoom_to_fit',
        animated: false,
        object_ids: [],
        padding: 0.1,
      },
    })
    if (signal.aborted) return
    const result = await scene.send({
      type: 'modeling_cmd_req',
      cmd_id: crypto.randomUUID(),
      cmd: { type: 'take_snapshot', format: 'png' },
    })
    if (
      signal.aborted ||
      !result ||
      isArray(result) ||
      !('resp' in result) ||
      result.resp.type !== 'modeling' ||
      result.resp.data.modeling_response.type !== 'take_snapshot'
    )
      return
    return base64ToBytes(result.resp.data.modeling_response.data.contents)
  } finally {
    scene.dispose()
    await runtime?.dispose()
  }
}
