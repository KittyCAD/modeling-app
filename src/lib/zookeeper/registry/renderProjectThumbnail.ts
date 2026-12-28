import { getProjectInfo } from '@src/lib/desktop'
import fsZds from '@src/lib/fs-zds'
import { readKclVersion } from '@src/lib/kcl/execution/nativeInputs'
import { captureDetachedKclThumbnail } from '@src/lib/kcl/scene/open'
import { collectProjectFilesForUpload } from '@src/lib/projectSession/projectFiles'
import { isErr } from '@src/lib/trap'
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
  // zds-performance-exception: network-deadline -- Bound the detached engine session used to render a thumbnail; a completed thumbnail returns immediately.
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

  return captureDetachedKclThumbnail({
    settings,
    token,
    wasm,
    signal,
    kclVersion,
    src,
    files,
  })
}
