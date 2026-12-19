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

export interface CatalogEntry {
  id: string
  center: Vec
  size: Vec
}
