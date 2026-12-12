export interface FaceReference {
  readonly body: number
  readonly face: number
  readonly id?: string
}

interface CadDocument {
  readonly meshes?: readonly {
    readonly primitives?: readonly {
      readonly extras?: { readonly KITTYCAD?: { readonly faceIndex?: unknown } }
    }[]
  }[]
}

type OrientedIndex = readonly [number, number]
type Point = [number, number, number]

export type Edge = {
  readonly curve: OrientedIndex
  readonly t: readonly [number, number]
  readonly start?: number | null
  readonly end?: number | null
  readonly closed?: boolean
  readonly extras?: { readonly KITTYCAD?: { readonly uuid?: string } }
}

export type Curve =
  | { type: 'line'; line: { origin?: Point; direction: Point } }
  | { type: 'circle'; circle: { origin?: Point; xAxis?: Point; yAxis?: Point; radius: number } }
  | { type: 'nurbs'; nurbs: { controlPoints: Point[]; order: number; knotVector: number[]; weights?: number[] } }

export interface BoundaryRepresentation {
  readonly solids?: readonly { readonly mesh: number; readonly shells: readonly OrientedIndex[] }[]
  readonly shells?: readonly { readonly faces: readonly OrientedIndex[] }[]
  readonly edges?: readonly Edge[]
  readonly curves3D?: readonly Curve[]
  readonly vertices?: readonly Point[]
  readonly faces?: readonly { readonly extras?: { readonly KITTYCAD?: { readonly uuid?: string } } }[]
}

export function cadFace(
  document: CadDocument, boundary: BoundaryRepresentation | undefined,
  mesh: number | undefined, primitive: number | undefined,
): FaceReference | undefined {
  if (mesh === undefined || primitive === undefined) return
  const face = document.meshes?.[mesh]?.primitives?.[primitive]?.extras?.KITTYCAD?.faceIndex
  if (typeof face !== 'number' || !Number.isSafeInteger(face) || face < 0) return
  const uuid = boundary?.faces?.[face]?.extras?.KITTYCAD?.uuid
  return { body: mesh, face, id: uuid }
}

export function solidFaces(boundary: BoundaryRepresentation | undefined) {
  const owners = new Map<number, Map<number, number>>()
  boundary?.solids?.forEach(({ mesh, shells }, solid) => {
    if (!owners.has(mesh)) owners.set(mesh, new Map())
    const faces = owners.get(mesh)!
    for (const [shell] of shells) {
      for (const [face] of boundary.shells?.[shell]?.faces ?? []) faces.set(face, solid)
    }
  })
  return (face: FaceReference) => owners.get(face.body)?.get(face.face)
}
