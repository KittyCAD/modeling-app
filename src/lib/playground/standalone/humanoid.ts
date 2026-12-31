import * as T from 'three'
import { isArray } from '@src/lib/utils'
import model from '@src/lib/playground/standalone/mannequin.json'

// See mannequin.md for the mesh, skin weights and garment provenance.
const point = (p: number[]) =>
  new T.Vector3().fromArray(p).multiplyScalar(0.0001)
export type Human = ReturnType<typeof createHuman>
type Cut = {
  pick?: (center: T.Vector3, a: number, b: number, c: number) => number
  edit?: (p: T.Vector3, n: T.Vector3, index: number) => void
}

/** Bind everything at identity. Attachments can then use the same rest-space
 * measurements as deforming surfaces, even when an elbow or wrist turns. */
export function createHuman() {
  const root = new T.Group()
  const bones: Record<string, T.Bone> = {}
  const pivots: Record<string, T.Vector3> = {}
  const marks = Object.fromEntries(
    Object.entries(model.marks).map(([name, p]) => [name, point(p)])
  )
  for (const { name, p, parent } of model.bones) {
    const bone = new T.Bone()
    bone.name = name
    bones[name] = bone
    const pivot = point(p)
    pivots[name] = pivot
    bone.position.copy(pivot)
    if (parent === -1) root.add(bone)
    else {
      const key = model.bones[parent].name
      bone.position.sub(pivots[key])
      bones[key].add(bone)
    }
  }
  root.updateMatrixWorld(true)
  const skeleton = new T.Skeleton(model.bones.map((b) => bones[b.name]))
  function anchor(name: string) {
    const socket = new T.Group()
    socket.position.copy(pivots[name]).negate()
    bones[name].add(socket)
    return socket
  }

  function surface(
    kind: 'body' | 'garment',
    material: T.Material | T.Material[],
    options: Cut = {}
  ) {
    const src = model[kind]
    const geometry = new T.BufferGeometry()
    const pos = new T.Float32BufferAttribute(
      src.p.map((n) => n / 10000),
      3
    )
    const normal = new T.Float32BufferAttribute(
      src.n.map((n) => n / 127),
      3
    )
    geometry.setAttribute('position', pos)
    geometry.setAttribute('normal', normal)
    geometry.setAttribute('skinIndex', new T.Uint16BufferAttribute(src.j, 4))
    geometry.setAttribute(
      'skinWeight',
      new T.Float32BufferAttribute(
        src.w.map((n) => n / 255),
        4
      )
    )
    geometry.setAttribute(
      'uv',
      new T.Float32BufferAttribute(
        src.uv.map((n) => n / 65535),
        2
      )
    )
    const byMaterial = Array.from(
      { length: isArray(material) ? material.length : 1 },
      (): number[] => []
    )
    const p = new T.Vector3(),
      n = new T.Vector3()
    for (let t = 0; t < src.i.length; t += 3) {
      const a = src.i[t],
        b = src.i[t + 1],
        c = src.i[t + 2]
      const center = p
        .fromBufferAttribute(pos, a)
        .add(n.fromBufferAttribute(pos, b))
        .add(n.fromBufferAttribute(pos, c))
        .multiplyScalar(1 / 3)
      const slot = options.pick?.(center, a, b, c) ?? 0
      if (slot >= 0) byMaterial[slot].push(a, b, c)
    }
    let offset = 0
    for (const [m, triangles] of byMaterial.entries()) {
      if (triangles.length) geometry.addGroup(offset, triangles.length, m)
      offset += triangles.length
    }
    geometry.setIndex(byMaterial.flat())
    if (options.edit) {
      for (let v = 0; v < pos.count; v++) {
        options.edit(
          p.fromBufferAttribute(pos, v),
          n.fromBufferAttribute(normal, v),
          v
        )
        pos.setXYZ(v, p.x, p.y, p.z)
      }
    }
    const mesh = new T.SkinnedMesh(geometry, material)
    mesh.name = kind
    mesh.bind(skeleton, new T.Matrix4())
    root.add(mesh)
    return mesh
  }
  return { root, bones, pivots, marks, skeleton, anchor, surface }
}
