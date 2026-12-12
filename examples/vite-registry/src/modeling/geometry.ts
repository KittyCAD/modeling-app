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

interface BoundaryRepresentation {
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
