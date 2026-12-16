import {
  loadInstructionGeometry,
  type SceneExecutionInput,
} from '@src/lib/assemblyInstructions/execute'
import {
  isPageScript,
  runPageScript,
  type ScriptPage,
} from '@src/lib/javascriptPages/script'
import fsZds from '@src/lib/fs-zds'
import { getRelativePathIfContained, toWebSafePath } from '@src/lib/paths'
import { isErr } from '@src/lib/trap'

export type PageResult = {
  page: ScriptPage
  geometry?: { bytes: Uint8Array; owners: Map<string, string> }
}

export type CurrentAssembly = (
  entry: string,
  signal: AbortSignal
) => Promise<NonNullable<PageResult['geometry']> | undefined>

export async function pageGeometry(
  input: SceneExecutionInput & { currentAssembly?: CurrentAssembly },
  assembly: string
) {
  // A stale or disconnected viewport can still be rebuilt from the project snapshot.
  const live = await input
    .currentAssembly?.(assembly, input.signal)
    .catch(() => undefined)
  input.signal.throwIfAborted()
  return live ?? loadInstructionGeometry(input, assembly)
}

export async function executePage(
  input: SceneExecutionInput & { currentAssembly?: CurrentAssembly }
): Promise<PageResult | Error> {
  const { src, contents, signal, capture } = input
  const root = input.projectRoot ?? fsZds.dirname(src)
  const snapshot = await capture({
    document: { src, contents },
    unnamedPath: 'page.js',
    signal,
    include: isPageScript,
  })
  if (isErr(snapshot)) return snapshot
  const modules = new Map<string, string>()
  const virtualPath = (path: string) => {
    const relative = getRelativePathIfContained(root, path)
    return relative === undefined
      ? undefined
      : 'project/' + toWebSafePath(relative)
  }
  for (const [file, bytes] of snapshot.files) {
    const key = virtualPath(file)
    if (key && isPageScript(file))
      modules.set(key, new TextDecoder().decode(bytes))
  }
  const entry = virtualPath(src)
  if (!entry || !modules.has(entry))
    return new Error('Select a JavaScript file in this project.')
  const page = await runPageScript({ entry, modules }, signal)
  if (isErr(page)) return page
  if (!page.assembly || !page.blocks.some((block) => 'scene' in block))
    return { page }
  const assembly = fsZds.join(fsZds.dirname(src), page.assembly)
  if (getRelativePathIfContained(root, assembly) === undefined)
    return new Error('The KCL assembly must belong to this project.')
  const geometry = await pageGeometry(input, assembly)
  return isErr(geometry) ? geometry : { page, geometry }
}
