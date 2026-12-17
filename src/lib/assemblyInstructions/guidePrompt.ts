import type { CatalogEntry } from '@src/lib/assemblyInstructions/guide'

export const assemblyGuideEntry = 'instructions/guide.md'

export function assemblyGuideRequest(
  assembly: string,
  catalog: CatalogEntry[]
) {
  const assemblyLink = '../' + assembly.replace(/[^/]+/g, encodeURIComponent)
  const brief = [
    'Inspect the KCL assembly and its imports. Choose an installation order based on access, alignment and subassemblies. Use only specifications supported by the project.',
    'Use your project file tools to write one Markdown file per step under instructions/steps/. Preserve unrelated files. Write instructions/guide.md last. Its standalone assembly link and numbered step links are relative to the index. Example:',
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
      assemblyGuideEntry +
      '.',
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
