import type { FileEntry } from '@src/lib/project'
import type { CatalogEntry } from '@src/lib/assemblyInstructions/guide'

export const assemblyGuideEntry = 'instructions/guide.md'

export const guideSample = 'Show the assembly order and how each part fits.'

export type GuideOptions = { number: number; details: string }

export function projectGuides(entries: readonly FileEntry[]) {
  const folder =
    entries.find((item) => item.name === 'instructions')?.children ?? []
  const original =
    folder.find((item) => item.name === 'guide.md' && !item.children) ??
    folder.find((item) => item.name === 'assembly.js' && !item.children)
  const guides = original ? [{ number: 1, path: original.path }] : []
  let next = original || folder.some((item) => item.name === 'steps') ? 2 : 1
  for (const item of folder) {
    const number = Number(/^guide-([1-9]\d*)$/.exec(item.name)?.[1])
    if (!Number.isSafeInteger(number) || number < 2) continue
    next = Math.max(next, number + 1)
    const index = item.children?.find(
      (file) => file.name === 'guide.md' && !file.children
    )
    if (index) guides.push({ number, path: index.path })
  }
  guides.sort((a, b) => b.number - a.number)
  return { guides, next }
}

export function assemblyGuideRequest(
  assembly: string,
  catalog: CatalogEntry[],
  options?: GuideOptions
) {
  const nested = options && options.number > 1
  const folder = nested
    ? 'instructions/guide-' + options.number
    : 'instructions'
  const index = nested ? folder + '/guide.md' : assemblyGuideEntry
  const assemblyLink =
    (nested ? '../../' : '../') + assembly.replace(/[^/]+/g, encodeURIComponent)
  const brief = [
    'Inspect the KCL assembly and its imports. Choose an installation order based on access, alignment and subassemblies. Use only specifications supported by the project.',
    'Use your project file tools to write one Markdown file per step under ' +
      folder +
      '/steps/. Preserve all existing guides and unrelated files. Write ' +
      index +
      ' last. Its standalone assembly link and numbered step links are relative to the index. Example:',
    '# Assembly guide\n\n[Assembly](<' +
      assemblyLink +
      '>)\n\n1. [Fit the first part](steps/fit-first-part.md)',
    'Each step has a heading, short instructions, and one or more standalone zoo-scene fenced code blocks where the interactive models should appear. Use valid JSON in those fences. Example:',
    '## Fit the first part\n\nAlign the part with its seat.\n\n```zoo-scene\n' +
      JSON.stringify({
        parts: [{ part: catalog[0]?.id, from: [0, 0, 25] }],
        camera: [1, -2, 1],
      }) +
      '\n```',
    'List all visible installed occurrences in each scene. A string ID places a part at home. For an arriving part use {"part":id,"from":[x,y,z]} with its true insertion axis and a relative XYZ offset in millimeters. Optional turn is XYZ degrees about its center. camera points from target to viewer. For an internal fit use section: {"normal":[x,y,z],"offset":mm,"parts":[id]} in CAD world coordinates. Derive values from the assembly. Finish with a brief chat confirmation once the files exist.',
    'Installed occurrences (exact id, center and size in millimeters, Z up):',
    JSON.stringify(catalog),
  ].join('\n\n')
  return {
    prompt:
      'Generate an assembly guide for ' +
      assembly +
      ' using the attached brief. Save it in ' +
      index +
      '.' +
      (options ? '\n' + (options.details.trim() || guideSample) : ''),
    attachments: [
      new File(
        [brief],
        'Assembly guide brief (' + crypto.randomUUID() + ').txt',
        {
          type: 'text/plain',
        }
      ),
    ],
  }
}
