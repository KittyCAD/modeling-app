import { controllerModule } from '@src/lib/personalPlugins/controllerModule'
import { typescriptLanguage, tsxLanguage } from '@codemirror/lang-javascript'
import fsZds from '@src/lib/fs-zds'
import type { ProjectSourcesService } from '@src/lib/projectSession/next/contract'
import {
  children,
  findPluginDeclaration,
  readPluginMetadata,
  readString,
} from '@src/lib/personalPlugins/metadata'
import {
  MAX_PLUGIN_SOURCE_LENGTH,
  readManifestFields,
} from '@src/lib/personalPlugins/source'

export function editorEntry(src: string, source: string) {
  if (!/\.zds\.ts$/i.test(src) || source.length > MAX_PLUGIN_SOURCE_LENGTH)
    return false
  const declaration = findPluginDeclaration(source)
  return !(declaration instanceof Error) && !!declaration.editor
}

function parseEntry(source: string) {
  if (source.length > MAX_PLUGIN_SOURCE_LENGTH)
    return Error('Plugin source exceeds 128 KB.')
  const declaration = findPluginDeclaration(source)
  if (declaration instanceof Error || !declaration.editor)
    return Error(
      'Declare an editor with controller and view paths in the plugin entry.'
    )
  const metadata = readManifestFields(
    readPluginMetadata(source, declaration.metadata)
  )
  if (metadata instanceof Error) return metadata
  if (metadata.permissions.permissions.length)
    return Error('Editor previews cannot use host permissions.')
  const editor = readPluginMetadata(source, declaration.editor)
  if (
    editor instanceof Error ||
    Object.keys(editor).length !== 2 ||
    typeof editor.controller !== 'string' ||
    typeof editor.view !== 'string'
  )
    return Error('Use literal controller and view paths in editor.')
  return {
    name: metadata.name,
    controller: editor.controller,
    view: editor.view,
  }
}

function imports(file: string, source: string) {
  const language = file.endsWith('.tsx') ? tsxLanguage : typescriptLanguage
  const result: string[] = []
  for (const node of children(language.parser.parse(source).topNode)) {
    if (node.name !== 'ImportDeclaration' && node.name !== 'ExportDeclaration')
      continue
    const specifier = children(node).find((child) => child.name === 'String')
    if (!specifier) continue
    const id = readString(source, specifier)
    if (!id) return Error('Invalid import in ' + file)
    result.push(id)
  }
  return result
}

/** Each VM gets only its own reachable modules. The entry is data, never executable code. */
export type ModuleGraph = { entry: string; files: Record<string, string> }
export type PreviewSources = { controller: ModuleGraph; view: ModuleGraph }

export async function capturePackage(
  inputs: ProjectSourcesService,
  entry: string,
  document: { src: string; contents: string },
  paths: string[],
  signal: AbortSignal
) {
  const revision = inputs.revision.peek()
  const available = new Set(paths)
  const folder = fsZds.dirname(entry)
  const cache = new Map<string, string>()
  let bytes = 0
  async function read(path: string) {
    const cached = cache.get(path)
    if (cached !== undefined) return cached
    const captured = await inputs.capture({
      document,
      unnamedPath: entry,
      signal,
      include: (candidate) => candidate === path,
    })
    if (captured instanceof Error) return captured
    if (signal.aborted || inputs.revision.peek() !== revision)
      return Error('Source changed during capture. Rebuild to try again.')
    const data = captured.files.get(path)
    if (!data) return Error('Missing ' + fsZds.basename(path))
    bytes += data.length
    if (bytes > 500000 || cache.size >= 32)
      return Error('Preview supports up to 32 files and 500 KB of source.')
    const text = new TextDecoder('utf-8', { fatal: true }).decode(data)
    cache.set(path, text)
    return text
  }
  function resolve(id: string) {
    if (!/^\.\/[a-zA-Z][\w-]*(?:\.tsx?)?$/.test(id))
      return Error('Expected a local TypeScript file, got ' + id)
    const name = id.slice(2)
    const matches = (
      name.endsWith('.ts') || name.endsWith('.tsx')
        ? [name]
        : [name + '.ts', name + '.tsx']
    ).filter((file) => available.has(fsZds.join(folder, file)))
    if (matches.length !== 1)
      return Error(
        (matches.length ? 'Ambiguous module ' : 'Missing module ') + id
      )
    return matches[0]
  }
  const source = await read(entry)
  if (source instanceof Error) return source
  const manifest = parseEntry(source)
  if (manifest instanceof Error) return manifest
  const logic = resolve(manifest.controller)
  if (logic instanceof Error) return logic
  const panel = resolve(manifest.view)
  if (panel instanceof Error) return panel
  const viewImports = new Set([
    'react',
    '@zoo/ui',
    './controller.generated',
    controllerModule(logic),
  ])
  async function graph(root: string, other: string, view: boolean) {
    const files: Record<string, string> = {}
    const pending = new Set([root])
    for (const file of pending) {
      if (file === other)
        return Error(
          'The controller and view must communicate through the generated API.'
        )
      const text = await read(fsZds.join(folder, file))
      if (text instanceof Error) return text
      files[file] = text
      const dependencies = imports(file, text)
      if (dependencies instanceof Error) return dependencies
      for (const id of dependencies) {
        if (view && viewImports.has(id)) continue
        const dependency = resolve(id)
        if (dependency instanceof Error) return dependency
        pending.add(dependency)
      }
    }
    return { entry: root, files }
  }
  const controller = await graph(logic, panel, false)
  if (controller instanceof Error) return controller
  const view = await graph(panel, logic, true)
  if (view instanceof Error) return view
  return {
    name: manifest.name,
    members: [...cache.keys()],
    sources: { controller, view },
  }
}
