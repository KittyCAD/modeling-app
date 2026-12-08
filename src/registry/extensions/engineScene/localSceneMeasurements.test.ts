import type { ModelingCmd } from '@kittycad/lib'
import type {
  KITTYCAD_GLTF,
  KITTYCAD_GLTF_BREP,
} from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'
import { getModelingData } from '@src/lib/engineConnection/utils'
import { Group } from 'three'
import { expect, it, vi } from 'vitest'
import {
  getLocalSceneMeasurementState,
  publishLocalSceneMeasurements,
} from './localSceneMeasurements'

const brep: KITTYCAD_GLTF_BREP = {
  solids: [
    {
      shells: [],
      mesh: 0,
      extras: { KITTYCAD: { material: 0, uuid: 'body' } },
    },
  ],
  shells: [],
  faces: [],
  loops: [],
  edges: [
    {
      curve: [0, 1],
      t: [0, 1],
      start: 0,
      end: 1,
      extras: { KITTYCAD: { uuid: 'edge' } },
    },
  ],
  vertices: [
    [0, 0, 0],
    [0.03, 0.04, 0],
  ],
  surfaces: [],
  curves3D: [
    { type: 'line', line: { origin: [0, 0, 0], direction: [0.6, 0.8, 0] } },
  ],
}
const gltf = {
  scene: new Group(),
  userData: { gltfExtensions: { KITTYCAD_boundary_representation: brep } },
} as KITTYCAD_GLTF

it('measures loaded geometry and uses prefetched body metrics after disconnect', async () => {
  const key = {}
  const state = getLocalSceneMeasurementState(key)
  const send = vi.fn(async (command: ModelingCmd) => {
    const data = {
      volume: { volume: 0.02 },
      surface_area: { surface_area: 0.3 },
      center_of_mass: { center_of_mass: { x: 0.1, y: 0.2, z: 0.3 } },
    }
    if (command.type !== 'physical_properties')
      throw new Error('Unexpected live command')
    return {
      success: true,
      resp: {
        type: 'modeling',
        data: {
          modeling_response: {
            type: command.type,
            data,
          },
        },
      },
    }
  })
  const saved = vi.fn()
  const dispose = publishLocalSceneMeasurements(
    key,
    7,
    gltf,
    send,
    () => true,
    undefined,
    undefined,
    saved
  )
  const local = state.value!
  expect(local).toMatchObject({ generation: 7, status: 'pending' })
  expect(
    getModelingData(
      await local.sendModelingCommand({
        type: 'edge_get_length',
        edge_id: 'edge',
      }),
      'edge_get_length',
      'Measurement failed'
    )
  ).toEqual({ type: 'data', data: { length: 50 } })
  await vi.waitFor(() => expect(state.value?.status).toBe('ready'))
  expect(send).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      type: 'physical_properties',
      entity_ids: ['body'],
      volume_output_unit: 'm3',
      surface_area_output_unit: 'm2',
      center_of_mass_output_unit: 'm',
    })
  )
  send.mockRejectedValue(new Error('Disconnected'))
  expect(
    getModelingData(
      await local.sendModelingCommand({
        type: 'mass',
        entity_ids: [],
        material_density: 1000,
        material_density_unit: 'kg:m3',
        output_unit: 'kg',
      }),
      'mass',
      'Physical analysis failed'
    )
  ).toEqual({ type: 'data', data: { mass: 20 } })
  expect(send).toHaveBeenCalledTimes(1)
  dispose()
  expect(state.value).toBeUndefined()
  expect(saved).toHaveBeenCalledTimes(1)
  const restored = publishLocalSceneMeasurements(
    key,
    8,
    gltf,
    send,
    () => true,
    undefined,
    saved.mock.calls[0][0]
  )
  expect(
    getModelingData(
      await state.peek()!.sendModelingCommand({
        type: 'mass',
        entity_ids: [],
        material_density: 1000,
        material_density_unit: 'kg:m3',
        output_unit: 'kg',
      }),
      'mass',
      'Physical analysis failed'
    )
  ).toEqual({ type: 'data', data: { mass: 20 } })
  expect(send).toHaveBeenCalledTimes(1)
  restored()
  expect(
    await local.sendModelingCommand({
      type: 'edge_get_length',
      edge_id: 'edge',
    })
  ).toBeInstanceOf(Error)
})

it('uses visible solids for whole-scene analysis and keeps hidden solids cached', async () => {
  const key = {}
  const state = getLocalSceneMeasurementState(key)
  const visibleBody = brep.solids[0]
  const hiddenBody = {
    ...visibleBody,
    mesh: 1,
    extras: { KITTYCAD: { material: 0, uuid: 'hidden' } },
  }
  const model = {
    ...gltf,
    userData: {
      KITTYCAD: { hiddenBodyIds: ['hidden'] },
      gltfExtensions: {
        KITTYCAD_boundary_representation: {
          ...brep,
          solids: [visibleBody, hiddenBody],
        },
      },
    },
  } as KITTYCAD_GLTF
  const send = vi.fn(async (command: ModelingCmd) => {
    if (command.type !== 'physical_properties')
      throw new Error('Unexpected live command')
    const hidden = command.entity_ids[0] === 'hidden'
    return {
      success: true,
      resp: {
        type: 'modeling',
        data: {
          modeling_response: {
            type: command.type,
            data: {
              volume: { volume: hidden ? 5 : 2 },
              surface_area: { surface_area: hidden ? 12 : 4 },
              center_of_mass: {
                center_of_mass: { x: hidden ? 8 : 1, y: 0, z: 0 },
              },
            },
          },
        },
      },
    }
  })
  const dispose = publishLocalSceneMeasurements(key, 7, model, send, () => true)
  const local = state.value!
  const mass = async (entity_ids: string[] = []) =>
    getModelingData(
      await local.sendModelingCommand({
        type: 'mass',
        entity_ids,
        material_density: 1,
        material_density_unit: 'kg:m3',
        output_unit: 'kg',
      }),
      'mass',
      'Physical analysis failed'
    )
  expect(await mass()).toEqual({ type: 'data', data: { mass: 2 } })
  expect(await mass(['hidden'])).toEqual({ type: 'data', data: { mass: 5 } })
  send.mockRejectedValue(new Error('Disconnected'))

  const swappedVisibility = new Map([
    ['body', true],
    ['hidden', false],
  ])
  local.setObjectsHidden?.(swappedVisibility)
  expect(state.value?.visibilityRevision).toBe(1)
  expect(await mass()).toEqual({ type: 'data', data: { mass: 5 } })
  local.setObjectsHidden?.(swappedVisibility)
  expect(state.value?.visibilityRevision).toBe(1)
  expect(send).toHaveBeenCalledTimes(2)
  dispose()
})
