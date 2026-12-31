import type { KITTYCAD_GLTF } from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'
import type { BenchGeometry } from '@src/lib/playground/workshopProject'
import { isArray, isRecord } from '@src/lib/utils'
import * as T from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

type Face = {
  geometry: T.BufferGeometry
  world: T.Matrix4
  color: T.Color
}

function batch(faces: Face[]): BenchGeometry | Error {
  let size = 0
  for (const { geometry } of faces) {
    const count =
      geometry.index?.count ?? geometry.getAttribute('position')?.count
    if (count === undefined || count % 3) {
      return new Error('The model contains incomplete triangles.')
    }
    size += 3 * count
  }
  if (!size) {
    return new Error('No model faces or closed sketch regions to display.')
  }
  const positions = new Float32Array(size)
  const normals = new Float32Array(size)
  const colors = new Float32Array(size)
  const normalMatrix = new T.Matrix3()
  const v = new T.Vector3()
  const tint = new T.Color()
  let offset = 0
  for (const { geometry, world, color } of faces) {
    const position = geometry.getAttribute('position')
    const index = geometry.index
    const count = index?.count ?? position.count
    if (!geometry.hasAttribute('normal')) {
      geometry.computeVertexNormals()
    }
    const normal = geometry.getAttribute('normal')
    const rgb = geometry.getAttribute('color')
    normalMatrix.getNormalMatrix(world)
    const mirrored = world.determinant() < 0
    for (let i = 0; i < count; i++) {
      // Baking a reflection into a shared mesh also reverses triangle winding.
      const corner = i % 3
      const slot = mirrored && corner ? i + 3 - 2 * corner : i
      const n = index ? index.getX(slot) : slot
      v.fromBufferAttribute(position, n)
        .applyMatrix4(world)
        .toArray(positions, offset)
      if (!Number.isFinite(v.x + v.y + v.z)) {
        return new Error('The model contains invalid coordinates.')
      }
      v.fromBufferAttribute(normal, n)
        .applyNormalMatrix(normalMatrix)
        .toArray(normals, offset)
      if (rgb) {
        tint.fromBufferAttribute(rgb, n).multiply(color).toArray(colors, offset)
      } else {
        color.toArray(colors, offset)
      }
      offset += 3
    }
  }
  return { positions, normals, colors }
}

export async function workshopGeometry(
  bytes: Uint8Array
): Promise<BenchGeometry> {
  const data =
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteLength === bytes.buffer.byteLength
      ? bytes.buffer
      : new Uint8Array(bytes).buffer
  if (
    data.byteLength < 20 ||
    new DataView(data).getUint32(0, true) !== 0x46546c67
  ) {
    return Promise.reject(new Error('Expected a binary glTF model.'))
  }
  // Engine exports contain one embedded buffer and solid colors. Check the
  // manifest before GLTFLoader resolves any buffer or image dependencies.
  const loader = new GLTFLoader().register(({ json }) => ({
    name: 'workshopEmbeddedGeometry',
    beforeRoot() {
      const { images, buffers } = json
      if (
        (images && (!isArray(images) || images.length)) ||
        (buffers &&
          (!isArray(buffers) ||
            buffers.length > 1 ||
            buffers.some((buffer) => !isRecord(buffer) || 'uri' in buffer)))
      ) {
        return Promise.reject(
          new Error('The workshop requires a self-contained engine export.')
        )
      }
      return null
    },
  }))
  const gltf = (await loader.parseAsync(data, '')) as KITTYCAD_GLTF
  const resources = new Set<{ dispose(): void }>()
  function track(node: T.Object3D) {
    if (node instanceof T.InstancedMesh) {
      resources.add(node)
    }
    if (
      node instanceof T.Mesh ||
      node instanceof T.Line ||
      node instanceof T.Points
    ) {
      resources.add(node.geometry)
      for (const material of [node.material].flat()) {
        resources.add(material)
      }
    }
  }
  const faces: Face[] = []
  try {
    for (const scene of gltf.scenes) {
      scene.traverse(track)
    }
    gltf.scene?.traverseVisible((node) => {
      if (!(node instanceof T.Mesh) || node.userData.isSketchRegion) {
        return
      }
      const material = node.material
      if (!material.visible || material.opacity <= 0) {
        return
      }
      const color = material.color.clone()
      // Zoo writes the normalized channels of the KCL hex color directly.
      if (gltf.asset.generator === 'Zoo Geometry Engine') {
        color.convertSRGBToLinear()
      }
      faces.push({ geometry: node.geometry, world: node.matrixWorld, color })
    })
    if (!faces.length && gltf.userData.KITTYCAD?.regions?.length) {
      const { createRegionMeshes } = await import(
        '@src/clientSideScene/localRenderer/sketchRegions'
      )
      const color = new T.Color(0x60c8e8)
      for (const region of createRegionMeshes(gltf, new Map())) {
        track(region)
        faces.push({
          geometry: region.geometry,
          world: region.matrixWorld,
          color,
        })
      }
    }
    const geometry = batch(faces)
    return geometry instanceof Error ? Promise.reject(geometry) : geometry
  } finally {
    for (const resource of resources) {
      resource.dispose()
    }
  }
}
