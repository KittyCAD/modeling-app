import type { FileEntry } from '@src/lib/project'
import fsZds from '@src/lib/fs-zds'
import { getRelativePathIfContained } from '@src/lib/paths'
import { parseGuide } from '@src/lib/assemblyInstructions/guide'
import type { GuideSources } from '@src/lib/assemblyInstructions/markdownGuide'
import type { PageEngine } from '@src/lib/javascriptPages/engine'
import { isErr } from '@src/lib/trap'

export interface SavedGuide {
  path: string
  label: string
  number: number
  jsonFiles?: readonly FileEntry[]
}

function file(entries: readonly FileEntry[], name: string) {
  return entries.find(
    (item) =>
      item.name === name && !item.children && item.metadata?.type !== 'symlink'
  )
}

// Only a published index makes a guide visible. A writer may still be saving
// steps in another directory, and numbering can have gaps.
export function projectGuides(entries: readonly FileEntry[]) {
  const folder =
    entries.find((item) => item.name === 'instructions')?.children ?? []
  const guides: SavedGuide[] = []
  const original = file(folder, 'guide.md') ?? file(folder, 'assembly.js')
  if (original)
    guides.push({ path: original.path, label: 'Guide 1', number: 1 })
  for (const item of folder) {
    if (!item.children || item.metadata?.type === 'symlink') continue
    const number = Number(/^guide-([1-9]\d*)$/.exec(item.name)?.[1])
    if (Number.isSafeInteger(number) && number >= 2) {
      const index = file(item.children, 'guide.md')
      if (index)
        guides.push({ path: index.path, label: 'Guide ' + number, number })
    }
    const manifest = file(item.children, 'guide.json')
    if (manifest)
      guides.push({
        path: manifest.path,
        label: item.name + ' · JSON',
        number: 0,
        jsonFiles: item.children.filter(
          (entry) =>
            !entry.children &&
            entry.metadata?.type !== 'symlink' &&
            /\.json$/i.test(entry.name)
        ),
      })
  }
  return guides.sort(
    (a, b) => b.number - a.number || a.path.localeCompare(b.path)
  )
}

export async function readJsonGuide(
  manifest: string,
  files: readonly FileEntry[],
  sources: GuideSources,
  engine: PageEngine,
  signal: AbortSignal
) {
  const read = async (path: string) =>
    new TextDecoder().decode(await sources.read(path, signal))
  const documents = new Map<string, string>()
  for (const file of files) {
    signal.throwIfAborted()
    documents.set(file.name, await read(file.path))
  }
  const guide = parseGuide(documents)
  if (isErr(guide)) return guide
  const src = fsZds.join(fsZds.dirname(manifest), guide.assembly)
  if (!getRelativePathIfContained(sources.projectRoot, src))
    return new Error('The guide must reference a KCL assembly in this project.')
  const geometry = await engine.geometry({
    ...sources,
    src,
    contents: await read(src),
    signal,
  })
  return isErr(geometry) ? geometry : { guide, geometry }
}
