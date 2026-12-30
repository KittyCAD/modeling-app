import {
  installedParts,
  type InstalledPart,
} from '@src/lib/kcl/exploded/installedParts'
import type { AssemblyGraph } from '@src/lib/kcl/assemblyMap/importGraph'
import type { KITTYCAD_GLTF } from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'
import type { EdgeRenderer } from '@src/clientSideScene/localRenderer/EdgeRenderer'
import { assemblyEdges } from '@src/lib/kcl/exploded/edges'
import { disposeObject3D } from '@src/clientSideScene/localRenderer/modelExport'
import { isArray } from '@src/lib/utils'
import {
  BatchedMesh,
  Box3,
  type BufferGeometry,
  type Material,
  Matrix4,
  Group,
  Mesh,
  type Object3D,
  type Scene,
  Vector3,
} from 'three'
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

type Surface = { geometry: BufferGeometry; material: Material; id?: string }
export type PartMembership = Map<string, string[]>

export async function installGeometry(
  bytes: Uint8Array,
  graph: AssemblyGraph,
  membership: PartMembership,
  scene: Scene,
  place: (part: InstalledPart, bounds: Box3) => Object3D,
  current: () => boolean,
  modelingLoader: GLTFLoader
) {
  const gltf: KITTYCAD_GLTF = await modelingLoader.parseAsync(
    bytes.slice().buffer,
    ''
  )
  const root = gltf.scene
  const buildEdges = assemblyEdges(gltf)
  const edgeGroups = new Map<
    Object3D,
    { group: Group; renderer: EdgeRenderer }
  >()
  const bodyIds = new Map<Object3D, string[] | undefined>()
  const boundsByOwner = new Map<Object3D, Box3>()
  const batches: BatchedMesh[] = []
  const instances = new Map<Object3D, { batch: BatchedMesh; index: number }[]>()
  const dispose = () => {
    for (const { group, renderer } of edgeGroups.values()) {
      group.removeFromParent()
      renderer.dispose()
    }
    for (const batch of batches) {
      batch.removeFromParent()
      disposeObject3D(batch)
      batch.dispose()
    }
    if (root?.children.length) disposeObject3D(root)
  }
  if (!root || !current()) {
    dispose()
    return { dispose, update() {} }
  }

  const surfaces: Surface[] = []
  try {
    root.updateMatrixWorld(true)
    const solids =
      gltf.userData.gltfExtensions?.KITTYCAD_boundary_representation?.solids ??
      []
    const ids = new Map<number, string>()
    for (const solid of solids) {
      const id = solid.extras?.KITTYCAD?.uuid
      if (typeof id === 'string') ids.set(solid.mesh, id)
    }
    // Each CAD face is a glTF primitive. Batch faces of a body before instancing it across assemblies.
    const faces = new Map<
      string,
      { material: Material; id?: string; pieces: BufferGeometry[] }
    >()
    root.traverse((mesh) => {
      if (!(mesh instanceof Mesh) || isArray(mesh.material)) return
      const reference = gltf.parser.associations.get(mesh)
      const id =
        reference?.meshes === undefined ? undefined : ids.get(reference.meshes)
      const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld)
      const key = JSON.stringify([
        id,
        mesh.material.uuid,
        Object.keys(geometry.attributes).sort(),
        !!geometry.index,
      ])
      let group = faces.get(key)
      if (!group)
        faces.set(key, (group = { material: mesh.material, id, pieces: [] }))
      group.pieces.push(geometry)
    })
    for (const { id, material, pieces } of faces.values()) {
      const geometry = pieces.length === 1 ? pieces[0] : mergeGeometries(pieces)
      if (geometry) {
        surfaces.push({ id, material, geometry })
        if (pieces.length > 1) for (const piece of pieces) piece.dispose()
      } else {
        for (const piece of pieces)
          surfaces.push({ id, material, geometry: piece })
      }
    }
    const byId = new Map<string, Surface[]>()
    for (const surface of surfaces) {
      surface.geometry.computeBoundingBox()
      // Surfaces with no engine ID still belong to the assembly itself.
      const id = surface.id ?? ''
      const body = byId.get(id) ?? []
      body.push(surface)
      byId.set(id, body)
    }
    const owners = new Map<Surface, Object3D[]>()
    const add = (part: InstalledPart, parts: Surface[]) => {
      const bounds = new Box3()
      for (const part of parts) bounds.union(part.geometry.boundingBox!)
      if (bounds.isEmpty()) return
      const model = place(part, bounds)
      boundsByOwner.set(model, bounds)
      bodyIds.set(model, part === rootPart ? undefined : part.bodies)
      for (const part of parts) {
        const list = owners.get(part) ?? []
        list.push(model)
        owners.set(part, list)
      }
    }
    const rootPart = installedParts(graph, new Set(byId.keys()), membership)
    const queue = [rootPart]
    for (const part of queue) {
      add(
        part,
        part === rootPart
          ? surfaces
          : part.bodies.flatMap((id) => byId.get(id)!)
      )
      queue.push(...part.children)
    }
    const materials = new Map<string, Surface[]>()
    for (const surface of surfaces) {
      const key = JSON.stringify([
        surface.material.uuid,
        Object.keys(surface.geometry.attributes).sort(),
        !!surface.geometry.index,
      ])
      const list = materials.get(key) ?? []
      list.push(surface)
      materials.set(key, list)
    }
    for (const group of materials.values()) {
      const count = group.reduce((n, s) => n + (owners.get(s)?.length ?? 0), 0)
      if (!count) continue
      const vertices = group.reduce(
        (n, s) => n + s.geometry.attributes.position.count,
        0
      )
      const indices = group.reduce(
        (n, s) => n + (s.geometry.index?.count ?? 0),
        0
      )
      const batch = new BatchedMesh(count, vertices, indices, group[0].material)
      batch.frustumCulled = false
      batch.sortObjects = group[0].material.transparent
      batches.push(batch)
      scene.add(batch)
      for (const surface of group) {
        const geometryId = batch.addGeometry(surface.geometry)
        for (const owner of owners.get(surface) ?? []) {
          const list = instances.get(owner) ?? []
          list.push({ batch, index: batch.addInstance(geometryId) })
          instances.set(owner, list)
        }
      }
    }
    // BatchedMesh now owns its buffers. Drop the per-face loader meshes for large assemblies.
    root.traverse((mesh) => {
      if (mesh instanceof Mesh) mesh.geometry.dispose()
    })
    root.clear()
  } catch (cause) {
    dispose()
    return Promise.reject(cause)
  } finally {
    for (const { geometry } of surfaces) geometry.dispose()
  }
  const center = new Matrix4()
  const worldBounds = new Box3()
  const hidden = new Set<Object3D>()
  return {
    dispose,
    update(
      visiblePose: (owner: Object3D) => Object3D | undefined,
      visibleBounds: Box3,
      showEdges = false
    ) {
      for (const [owner, copies] of instances) {
        const pose = visiblePose(owner)
        let lines = edgeGroups.get(owner)
        if (lines) lines.group.visible = !!pose && showEdges
        if (!pose) {
          if (!hidden.has(owner)) {
            hidden.add(owner)
            for (const { batch, index } of copies)
              batch.setVisibleAt(index, false)
          }
          continue
        }
        if (hidden.delete(owner))
          for (const { batch, index } of copies) batch.setVisibleAt(index, true)
        pose.updateMatrix()
        center.copy(pose.matrix).multiply(owner.userData.center)
        visibleBounds.union(
          worldBounds.copy(boundsByOwner.get(owner)!).applyMatrix4(center)
        )
        if (showEdges && buildEdges) {
          if (!lines) {
            const renderer = buildEdges(bodyIds.get(owner))
            const group = new Group()
            group.matrixAutoUpdate = false
            renderer.addTo(group)
            scene.add(group)
            lines = { group, renderer }
            edgeGroups.set(owner, lines)
          }
          lines.group.matrix.copy(center)
          lines.group.matrixWorldNeedsUpdate = true
        }
        for (const { batch, index } of copies) batch.setMatrixAt(index, center)
      }
    },
  }
}

export function centerMatrix(bounds: Box3) {
  const center = bounds.getCenter(new Vector3()).negate()
  return new Matrix4().makeTranslation(center)
}
