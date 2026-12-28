import type { PreviewCache } from '@src/lib/kcl/previews/cache'
import { getKclLanguageVersion } from '@src/lang/kclLanguageVersion'
import { getResolvedTheme } from '@src/lib/theme'
import fsZds from '@src/lib/fs-zds'
import { captureDetachedKclThumbnail } from '@src/lib/kcl/scene/open'
import type { FileEntry } from '@src/lib/project'
import { isErr } from '@src/lib/trap'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'
import type {
  AssemblyGraph,
  AssemblyModule,
} from '@src/lib/kcl/assemblyMap/importGraph'
import type {
  OpenPart,
  createModelLoader,
} from '@src/lib/kcl/assemblyMap/partPreview'
import {
  previewSources,
  type PreviewContext,
} from '@src/lib/kcl/assemblyMap/previews'

export type VerticalState = {
  mode?: 'tree' | 'exploded'
  branch?: string[]
  zoom: number
  autoFit?: boolean
  all: boolean
}

type Metadata = {
  title?: string
  sourceOnly?: boolean
  image?: () => Promise<Uint8Array>
}

export async function readPreviewIndex(
  root: string,
  files: readonly FileEntry[],
  readBytes: (relativePath: string) => Promise<Uint8Array>
) {
  const index = new Map<string, Metadata>()
  const paths = new Map(
    files.map(({ path }) => [
      fsZds.relative(root, path).replaceAll('\\', '/'),
      path,
    ])
  )
  const manifest = 'assets/views/index.json'
  let catalog: Record<string, unknown> = {}
  if (paths.has(manifest)) {
    try {
      catalog =
        JSON.parse(new TextDecoder().decode(await readBytes(manifest))) ?? {}
    } catch {
      // A damaged optional catalog should not prevent browsing the imports.
    }
  }
  for (const [name, path] of paths) {
    if (/\.(jpg|jpeg|png|webp)$/i.test(name)) continue
    const entry = catalog[name]
    const metadata: Metadata = {}
    const stem = name.replace(/\.[^/.]+$/, '')
    const images = [`assets/views/${stem}-3d.jpg`, `${stem}.png`, `${stem}.jpg`]
    if (entry && typeof entry === 'object') {
      if ('title' in entry && typeof entry.title === 'string')
        metadata.title = entry.title
      if ('snapshot' in entry) {
        if (typeof entry.snapshot === 'string')
          images.unshift(entry.snapshot.split('?')[0])
        else if (entry.snapshot === null) metadata.sourceOnly = true
      }
    }
    const image = images.find(
      (p) => /\.(jpg|jpeg|png|webp)$/i.test(p) && paths.has(p)
    )
    if (image && !metadata.sourceOnly) metadata.image = () => readBytes(image)
    if (metadata.image || metadata.title || metadata.sourceOnly)
      index.set(fsZds.join(path), metadata)
  }
  return index
}

export function createThumbnailCapture(
  data: PreviewContext,
  getSettings: () => SettingsRegistryService,
  getToken: () => string | undefined
) {
  let queue = Promise.resolve()
  return async (path: string, signal: AbortSignal, annotations?: string) => {
    const module = data.graph.modules.get(path)
    if (!module || module.error) return
    const { src, files, code } = previewSources(data.graph, module, annotations)
    const kclVersion = getKclLanguageVersion(code, data.wasm)
    if (isErr(kclVersion)) return
    const settings = getSettings()
    // Only cache misses queue for the engine. A changed parent must not delay cached siblings.
    const capture = (request: AbortSignal) => {
      const pending = queue.then(() => {
        request.throwIfAborted()
        return captureDetachedKclThumbnail({
          size: { width: 640, height: 640 },
          view: 'isometric',
          settings,
          token: getToken() ?? '',
          wasm: Promise.resolve(data.wasm),
          src,
          files,
          kclVersion,
          signal: request,
        })
      })
      queue = pending.then(
        () => {},
        () => {}
      )
      return pending
    }
    if (!data.cache) return capture(signal)
    const { assets, execution, streamed } = data.cache
    const { app, modeling } = settings.current.peek()
    const revision = JSON.stringify([
      kclVersion,
      execution,
      streamed,
      getResolvedTheme(app.theme.current),
      modeling.viewportRendering.current,
      modeling.enableSSAO.current,
      modeling.highlightEdges.current,
      modeling.backfaceColor.current,
    ])
    return assets.image({ src, files, revision }, signal, capture)
  }
}

export type VerticalResult = {
  graph: AssemblyGraph
  sceneInputs?: {
    cache?: PreviewCache
    wasm: PreviewContext['wasm']
    execution: string
  }
  index: Map<string, Metadata>
  load: ReturnType<typeof createImageLoader>
  getSettings: () => SettingsRegistryService
  loadModel: ReturnType<typeof createModelLoader>
  openPart: OpenPart
}

type AssemblyScene = Pick<VerticalResult, 'graph' | 'sceneInputs' | 'index'>

export function sameAssemblyScene(a: AssemblyScene, b: AssemblyScene) {
  if (a === b) return true
  const first = a.sceneInputs
  const next = b.sceneInputs
  if (
    !first ||
    !next ||
    first.cache !== next.cache ||
    first.wasm !== next.wasm ||
    first.execution !== next.execution ||
    a.graph.root !== b.graph.root
  )
    return false
  const files = a.graph.snapshot.files
  const updated = b.graph.snapshot.files
  if (files.size !== updated.size) return false
  for (const [path, bytes] of files) {
    const other = updated.get(path)
    if (
      !other ||
      bytes.length !== other.length ||
      a.index.get(path)?.title !== b.index.get(path)?.title
    )
      return false
    if (bytes !== other && !bytes.every((byte, i) => byte === other[i]))
      return false
  }
  return true
}

export function createImageLoader({
  index,
  render,
}: {
  index: Map<string, Metadata>
  render: (
    path: string,
    signal: AbortSignal,
    annotations?: string
  ) => Promise<Uint8Array | undefined>
}) {
  const cache = new Map<string, Blob>()
  return async (path: string, signal: AbortSignal, annotations?: string) => {
    const key = JSON.stringify([path, annotations])
    const cached = cache.get(key)
    if (cached) return cached
    const metadata = index.get(path)
    if (metadata?.sourceOnly) return
    const imageBytes = annotations
      ? undefined
      : await metadata?.image?.().catch(() => undefined)
    signal.throwIfAborted()
    const bytes = imageBytes ?? (await render(path, signal, annotations))
    signal.throwIfAborted()
    if (!bytes?.length) return
    const image = new Blob([bytes.slice()])
    cache.set(key, image)
    return image
  }
}

type AssemblyLabels = Pick<VerticalResult, 'graph' | 'index'>

export function assemblyTitle({ graph, index }: AssemblyLabels, path: string) {
  const name = graph.modules.get(path)?.name ?? path
  return (
    index.get(path)?.title || name.replace(/\.kcl$/i, '').replace(/[-_]/g, ' ')
  )
}

export function verticalRows(
  data: AssemblyLabels,
  { branch = [data.graph.root], all }: VerticalState
) {
  const { graph, index } = data
  const ancestors = new Set<string>()
  const rows = []
  let paths = [graph.root]
  while (paths.length) {
    const selected = branch[rows.length]
    const cards = paths.flatMap((path) => {
      const module: AssemblyModule | undefined = graph.modules.get(path)
      if (!module) return []
      const cycle = ancestors.has(path)
      const imports = cycle
        ? []
        : module.imports.filter((p) => all || !index.get(p)?.sourceOnly)
      return [
        {
          path,
          title: assemblyTitle(data, path),
          annotations: graph.modules
            .get(branch[rows.length - 1])
            ?.annotations?.get(path),
          imports,
          cycle,
          name: module.name,
          error: module.error,
          sourceOnly: index.get(path)?.sourceOnly,
        },
      ]
    })
    if (!cards.length) break
    const active = cards.findIndex(
      (c) => c.path === selected && c.imports.length
    )
    rows.push({ cards, active })
    if (active < 0) break
    ancestors.add(selected)
    paths = cards[active].imports
  }
  return rows
}

const size = 192
const pitch = size + 24
const rise = 52
const maxLabelHeight = 33
const labelScale = 72
const padding = 24

export function verticalLayout(
  zoom: number,
  columns: number,
  viewportWidth: number
) {
  const width = size * zoom
  const label = Math.min(maxLabelHeight, labelScale * zoom)
  // Keep the text legible when the pictures shrink, using spare space between siblings.
  const available = (viewportWidth - 2 * padding) / columns
  const step = Math.max(pitch * zoom, Math.min(164, available))
  const gap = rise * zoom
  return { width, step, gap, label, rowHeight: width + gap + label, padding }
}

export function fitVertical(
  rows: number,
  columns: number,
  width: number,
  height: number
) {
  const horizontal = (width - 2 * padding) / (columns * pitch)
  const available = height - 2 * padding
  const images = rows * (size + rise) - rise
  const vertical = Math.max(
    (available - rows * maxLabelHeight) / images,
    available / (images + rows * labelScale)
  )
  return Math.min(1, horizontal, vertical)
}
