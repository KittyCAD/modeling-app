import type {
  KITTYCAD_GLTF,
  KITTYCAD_GLTF_BREP,
} from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'
import { getModelingData } from '@src/lib/engineConnection/utils'
import { BoxGeometry, Group, Mesh } from 'three'
import { expect, it, vi } from 'vitest'
import {
  getLocalSceneMeasurementState,
  publishLocalSceneMeasurements,
} from '@src/lib/kcl/scene/localSceneMeasurements'

it('measures the full axis extent of a face split across multiple meshes', async () => {
  const scene = new Group()
  const geometry = new BoxGeometry(0.125, 0.125, 0.125)
  for (const [faceUuid, x] of [
    ['split-face', 0.0625],
    ['split-face', 0.3125],
    ['other-face', 0.5625],
  ] as const) {
    const mesh = new Mesh(geometry)
    mesh.userData.faceUuid = faceUuid
    mesh.position.x = x
    scene.add(mesh)
  }
  const brep: KITTYCAD_GLTF_BREP = {
    solids: [],
    shells: [],
    faces: [],
    loops: [],
    edges: [],
    vertices: [],
    surfaces: [],
    curves3D: [],
  }
  const gltf = {
    scene,
    userData: { gltfExtensions: { KITTYCAD_boundary_representation: brep } },
  } as KITTYCAD_GLTF
  const key = {}
  const send = vi.fn()
  const dispose = publishLocalSceneMeasurements(key, 7, gltf, send, () => true)
  try {
    const local = getLocalSceneMeasurementState(key).value
    if (!local) {
      throw new Error('Expected a local measurement provider.')
    }
    const result = await local.sendModelingCommand({
      type: 'entity_get_distance',
      entity_id1: 'split-face',
      entity_id2: 'other-face',
      distance_type: { type: 'on_axis', axis: 'x' },
    })
    expect(
      getModelingData(result, 'entity_get_distance', 'Measurement failed')
    ).toMatchObject({
      type: 'data',
      data: { min_distance: 125, max_distance: 625 },
    })
    expect(send).not.toHaveBeenCalled()
  } finally {
    dispose()
    geometry.dispose()
  }
})
