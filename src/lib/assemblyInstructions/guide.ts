import { isErr } from '@src/lib/trap'
import { isArray, isRecord } from '@src/lib/utils'
export type Vec = [number, number, number]
export interface Placement {
  part: string
  from?: Vec
  turn?: Vec
}
export interface Composition {
  parts: Placement[]
  camera?: Vec
  section?: { normal: Vec; offset: number; parts?: string[] }
}
export type Block = { text: string } | { scene: Composition }
export interface Step {
  file: string
  title: string
  blocks: Block[]
}
export interface Guide {
  assembly: string
  title: string
  introduction: string
  steps: Step[]
}

function vector(value: unknown): value is Vec {
  return isArray(value) && value.length === 3 && value.every(Number.isFinite)
}
function direction(value: unknown): value is Vec {
  return vector(value) && value.some((n) => n !== 0)
}
export function parseComposition(value: unknown): Composition | Error {
  if (!isRecord(value) || !isArray(value.parts) || !value.parts.length)
    return new Error('A scene needs a nonempty parts list.')
  const parts: Placement[] = []
  const ids = new Set<string>()
  for (const item of value.parts) {
    const p = typeof item === 'string' ? { part: item } : item
    if (!isRecord(p) || typeof p.part !== 'string' || !p.part.trim())
      return new Error('Each part needs a catalog ID.')
    if (ids.has(p.part))
      return new Error('Repeated part in one scene: ' + p.part)
    if (p.from !== undefined && !vector(p.from))
      return new Error('from must be an XYZ offset in millimeters.')
    if (p.turn !== undefined && !vector(p.turn))
      return new Error('turn must be XYZ angles in degrees.')
    ids.add(p.part)
    parts.push({ part: p.part, from: p.from, turn: p.turn })
  }
  if (value.camera !== undefined && !direction(value.camera))
    return new Error('camera must be a nonzero XYZ direction.')
  const section = value.section
  if (section !== undefined) {
    if (
      !isRecord(section) ||
      !direction(section.normal) ||
      typeof section.offset !== 'number' ||
      !Number.isFinite(section.offset)
    )
      return new Error(
        'A section needs a nonzero normal and an offset in millimeters.'
      )
    const cutParts = section.parts
    if (
      cutParts !== undefined &&
      (!isArray(cutParts) ||
        !cutParts.every(
          (p): p is string => typeof p === 'string' && ids.has(p)
        ))
    )
      return new Error('Section parts must appear in the scene.')
    return {
      parts,
      camera: value.camera,
      section: {
        normal: section.normal,
        offset: section.offset,
        parts: cutParts ? [...cutParts] : undefined,
      },
    }
  }
  return { parts, camera: value.camera }
}

function readObject(files: ReadonlyMap<string, string>, file: string) {
  const source = files.get(file)
  if (source === undefined) {
    return new Error('Missing instruction file: ' + file)
  }
  try {
    const value: unknown = JSON.parse(source)
    return isRecord(value)
      ? value
      : new Error(file + ': expected a JSON object.')
  } catch {
    return new Error(file + ': invalid JSON.')
  }
}

function readStep(
  files: ReadonlyMap<string, string>,
  file: string
): Step | Error {
  const step = readObject(files, file)
  if (isErr(step)) return step
  if (typeof step.title !== 'string' || !step.title.trim()) {
    return new Error(file + ': expected a step title.')
  }
  if (!isArray(step.blocks)) {
    return new Error(file + ': expected an ordered list of blocks.')
  }
  const blocks: Block[] = []
  for (const [i, block] of step.blocks.entries()) {
    const location = file + ' block ' + (i + 1) + ': '
    if (isRecord(block) && Object.keys(block).length === 1) {
      if (typeof block.text === 'string') {
        blocks.push({ text: block.text })
        continue
      }
      if ('scene' in block) {
        const scene = parseComposition(block.scene)
        if (isErr(scene)) return new Error(location + scene.message)
        blocks.push({ scene })
        continue
      }
    }
    return new Error(location + 'expected a text string or a scene object.')
  }
  return { file, title: step.title, blocks }
}

export const guideFilename = 'guide.json'

export function parseGuide(files: ReadonlyMap<string, string>): Guide | Error {
  const guide = readObject(files, guideFilename)
  if (isErr(guide)) return guide
  if (typeof guide.title !== 'string' || !guide.title.trim()) {
    return new Error('guide.json: expected a guide title.')
  }
  if (
    typeof guide.assembly !== 'string' ||
    !/^(?!\/)[^:\\\n\r]+\.kcl$/i.test(guide.assembly)
  ) {
    return new Error(
      'guide.json: assembly must be a relative path to a KCL file.'
    )
  }
  if (
    guide.introduction !== undefined &&
    typeof guide.introduction !== 'string'
  ) {
    return new Error('guide.json: introduction must be text.')
  }
  if (!isArray(guide.steps)) {
    return new Error('guide.json: expected an ordered list of step filenames.')
  }
  const steps: Step[] = []
  const seen = new Set<string>()
  for (const file of guide.steps) {
    if (
      typeof file !== 'string' ||
      !/^[^/\\:]+\.json$/i.test(file) ||
      file.toLowerCase() === guideFilename
    ) {
      return new Error('guide.json: each step must name a sibling JSON file.')
    }
    if (seen.has(file)) return new Error('guide.json: repeated step ' + file)
    seen.add(file)
    const step = readStep(files, file)
    if (isErr(step)) return step
    steps.push(step)
  }
  return {
    title: guide.title,
    assembly: guide.assembly,
    introduction: guide.introduction ?? '',
    steps,
  }
}

export interface CatalogEntry {
  id: string
  center: Vec
  size: Vec
}

export function authorPrompt(
  folder: string,
  assembly: string,
  catalog: CatalogEntry[]
) {
  return [
    'Prepare an assembly guide for this model. Inspect the assembly, its source and any existing instructions first. Choose the installation sequence yourself, considering access, alignment and which pieces must already be in place. Call out any operation that needs human confirmation. Use values from the project for tooling or specifications.',
    'Write ' +
      folder +
      '/guide.json. Its steps array lists sibling JSON files in installation order. Keep the assembly path relative to the guide folder. Example:',
    JSON.stringify({
      title: 'Assembly instructions',
      assembly,
      introduction: 'Prepare the assembly.',
      steps: ['seat-pin.json'],
    }),
    'Write one JSON file per step in that folder. Interleave text and inline scenes in its blocks array. Include each scene directly where it should appear in the instructions. Example seat-pin.json (replace the IDs with occurrences from the catalog):',
    JSON.stringify({
      title: 'Seat the pin',
      blocks: [
        { text: 'Align the pin with the bore.' },
        {
          scene: {
            parts: ['base', { part: 'pin', from: [0, -35, 0] }],
            camera: [1, -2, 1],
            section: { normal: [0, 1, 0], offset: 0, parts: ['base'] },
          },
        },
      ],
    }),
    'Every scene is an independent composition of the current KCL assembly. Import individual installed occurrences by exact catalog ID. List all pieces that should be visible, including earlier parts. An ID string places a part at home. An object with part, from (XYZ offset in mm), and optional turn (XYZ degrees about its own center) animates it into place. Coordinates are right-handed CAD XYZ, Z up. camera is the direction from the target to the viewer. section.normal and section.offset in mm define a CAD world plane, keeping dot(normalizedNormal, point) >= offset. Optional section.parts cuts only those parts. A step may contain more than one scene.',
    'Available occurrences with assembled bounding-box centers and sizes in mm:',
    JSON.stringify(catalog),
  ].join('\n\n')
}
