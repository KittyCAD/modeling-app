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
} from '@src/lib/kcl/scene/localSceneMeasurements'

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

it('measures locally without prefetching and retries a failed body request', async () => {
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
  const dispose = publishLocalSceneMeasurements(key, 7, gltf, send, () => true)
  const local = state.value!
  expect(local).toMatchObject({ generation: 7, status: 'ready' })
  expect(
    getModelingData(
      await local.sendModelingCommand({
        type: 'edge_get_length',
        edge_id: 'edge',
      }),
      'edge_get_length',
      'Measurement failed'
    )
  ).toMatchObject({ type: 'data', data: { length: 50, approximate: true } })
  expect(send).not.toHaveBeenCalled()
  const volume = {
    type: 'volume',
    entity_ids: ['body'],
    output_unit: 'm3',
  } satisfies ModelingCmd
  send.mockRejectedValueOnce(new Error('Temporary connection error'))
  expect(await local.sendModelingCommand(volume)).toBeInstanceOf(Error)
  expect(
    getModelingData(
      await local.sendModelingCommand(volume),
      'volume',
      'Physical analysis failed'
    )
  ).toMatchObject({ type: 'data', data: { volume: 0.02 } })
  expect(send).toHaveBeenLastCalledWith(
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
  expect(send).toHaveBeenCalledTimes(2)
  dispose()
  expect(state.value).toBeUndefined()
  expect(
    await local.sendModelingCommand({
      type: 'edge_get_length',
      edge_id: 'edge',
    })
  ).toBeInstanceOf(Error)
})

it('answers whole-scene analysis from the prefetched batch before the panel ever sends a command', async () => {
  const key = {}
  const state = getLocalSceneMeasurementState(key)
  const payload = (volume: number) => ({
    type: 'physical_properties',
    data: {
      volume: { volume },
      surface_area: { surface_area: volume },
      center_of_mass: { center_of_mass: { x: 0, y: 0, z: 0 } },
    },
  })
  type BatchRequest = Parameters<
    NonNullable<Parameters<typeof publishLocalSceneMeasurements>[7]>
  >[0]
  const sendBatch = vi.fn(async ({ requests }: BatchRequest) => ({
    success: true,
    resp: {
      type: 'modeling_batch',
      data: {
        responses: Object.fromEntries(
          requests.map(({ cmd_id, cmd }) => {
            if (cmd.type !== 'physical_properties')
              throw new Error('Unexpected request')
            return [
              cmd_id,
              { response: payload(cmd.entity_ids.length ? 2 : 5) },
            ]
          })
        ),
      },
    },
  }))
  const send = vi.fn(async () => ({
    success: true,
    resp: { type: 'modeling', data: { modeling_response: payload(3) } },
  }))
  const dispose = publishLocalSceneMeasurements(
    key,
    7,
    gltf,
    send,
    () => true,
    undefined,
    true,
    sendBatch
  )
  const waitUntilReady = () =>
    vi.waitFor(() => expect(state.value?.status).toBe('ready'))
  expect(state.value?.status).toBe('pending')
  await waitUntilReady()
  expect(sendBatch).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      requests: [
        expect.objectContaining({
          cmd: expect.objectContaining({ entity_ids: [] }),
        }),
        expect.objectContaining({
          cmd: expect.objectContaining({ entity_ids: ['body'] }),
        }),
      ],
    })
  )
  const volume = async (entity_ids: string[]) =>
    getModelingData(
      await state.value!.sendModelingCommand({
        type: 'volume',
        entity_ids,
        output_unit: 'm3',
      }),
      'volume',
      'Analysis failed'
    )
  expect(await volume([])).toEqual({ type: 'data', data: { volume: 5 } })
  expect(await volume(['body'])).toEqual({ type: 'data', data: { volume: 2 } })
  expect(send).not.toHaveBeenCalled()

  state.value?.setObjectsHidden?.(new Map([['body', true]]))
  await waitUntilReady()
  expect(await volume([])).toEqual({ type: 'data', data: { volume: 3 } })
  expect(send).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ type: 'physical_properties', entity_ids: [] })
  )
  dispose()
})

it('prefetches hidden bodies and recovers commands skipped by an older Engine batch', async () => {
  const key = {}
  const state = getLocalSceneMeasurementState(key)
  const model = fixture({
    ...brep,
    solids: [
      {
        ...brep.solids[0],
        extras: { KITTYCAD: { material: 0, uuid: 'missing' } },
      },
      {
        ...brep.solids[0],
        extras: { KITTYCAD: { material: 0, uuid: 'hidden' } },
      },
    ],
  })
  model.userData.KITTYCAD = { hiddenBodyIds: ['hidden'], selectionTopology: [] }
  type BatchRequest = Parameters<
    NonNullable<Parameters<typeof publishLocalSceneMeasurements>[7]>
  >[0]
  const sendBatch = vi.fn(async ({ requests }: BatchRequest) => ({
    success: true,
    resp: {
      type: 'modeling_batch',
      data: { responses: { [requests[0].cmd_id]: { errors: [] } } },
    },
  }))
  const send = vi.fn(async () => ({
    success: true,
    resp: {
      type: 'modeling',
      data: {
        modeling_response: {
          type: 'physical_properties',
          data: {
            volume: { volume: 2 },
            surface_area: { surface_area: 3 },
            center_of_mass: { center_of_mass: { x: 0, y: 0, z: 0 } },
          },
        },
      },
    },
  }))
  const dispose = publishLocalSceneMeasurements(
    key,
    7,
    model,
    send,
    () => true,
    undefined,
    true,
    sendBatch
  )
  await vi.waitFor(() => expect(state.value?.status).toBe('failed'))
  expect(send).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      type: 'physical_properties',
      entity_ids: ['hidden'],
    })
  )
  state.value?.setObjectsHidden?.(
    new Map([
      ['missing', true],
      ['hidden', false],
    ])
  )
  const volume = await state.value?.sendModelingCommand({
    type: 'volume',
    entity_ids: [],
    output_unit: 'm3',
  })
  expect(getModelingData(volume, 'volume', 'Analysis failed')).toEqual({
    type: 'data',
    data: { volume: 2 },
  })
  expect(send).toHaveBeenCalledTimes(1)
  dispose()
})

it('returns the cached aggregate while recovering an omitted body', async () => {
  const key = {}
  const state = getLocalSceneMeasurementState(key)
  const recovery = Promise.withResolvers<unknown>()
  const send = vi.fn(() => recovery.promise)
  type BatchRequest = Parameters<
    NonNullable<Parameters<typeof publishLocalSceneMeasurements>[7]>
  >[0]
  const sendBatch = async ({ requests }: BatchRequest) => ({
    success: true,
    resp: {
      type: 'modeling_batch',
      data: {
        responses: {
          [requests[0].cmd_id]: {
            response: {
              type: 'physical_properties',
              data: {
                volume: { volume: 5 },
                surface_area: { surface_area: 8 },
                center_of_mass: { center_of_mass: { x: 0, y: 0, z: 0 } },
              },
            },
          },
        },
      },
    },
  })
  const dispose = publishLocalSceneMeasurements(
    key,
    7,
    gltf,
    send,
    () => true,
    undefined,
    true,
    sendBatch
  )
  try {
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    const result = vi.fn()
    void state
      .value!.sendModelingCommand({
        type: 'volume',
        entity_ids: [],
        output_unit: 'm3',
      })
      .then(result)
    await vi.waitFor(
      () =>
        expect(result).toHaveBeenCalledWith(
          expect.objectContaining({
            resp: {
              type: 'modeling',
              data: {
                modeling_response: { type: 'volume', data: { volume: 5 } },
              },
            },
          })
        ),
      { timeout: 250 }
    )
    expect(state.value?.status).toBe('pending')
  } finally {
    dispose()
    recovery.resolve(null)
  }
})

it('yields between prefetch batches and stops after a new execution starts', async () => {
  const key = {}
  const model = fixture({
    ...brep,
    solids: Array.from({ length: 24 }, (_, index) => ({
      ...brep.solids[0],
      extras: { KITTYCAD: { material: 0, uuid: String(index) } },
    })),
  })
  const reply = Promise.withResolvers<unknown>()
  type BatchRequest = Parameters<
    NonNullable<Parameters<typeof publishLocalSceneMeasurements>[7]>
  >[0]
  const sendBatch = vi.fn((_request: BatchRequest) => reply.promise)
  const send = vi.fn()
  let current = true
  const dispose = publishLocalSceneMeasurements(
    key,
    7,
    model,
    send,
    () => current,
    undefined,
    true,
    sendBatch
  )
  try {
    await vi.waitFor(() => expect(sendBatch).toHaveBeenCalledTimes(1))
    expect(sendBatch.mock.calls[0][0].requests.length).toBeLessThan(24)
    current = false
    reply.resolve(null)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(sendBatch).toHaveBeenCalledTimes(1)
    expect(send).not.toHaveBeenCalled()
  } finally {
    dispose()
    reply.resolve(null)
  }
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

// Mirror KittyCAD/engine 3f13b96f src/tests/misc.rs::serial_test_edge_get_length.
// The engine extrudes a 50 mm semicircle by 10 mm. GLB coordinates are Y-up metres.
const halfCylinder: KITTYCAD_GLTF_BREP = {
  ...brep,
  solids: [],
  vertices: [
    [0, 0, -0.05],
    [0, 0, 0.05],
    [0, 0.01, 0.05],
  ],
  edges: [
    {
      curve: [0, 1],
      t: [0, 0.1],
      start: 0,
      end: 1,
      extras: { KITTYCAD: { uuid: 'diameter' } },
    },
    {
      curve: [1, 1],
      t: [0, 0.01],
      start: 1,
      end: 2,
      extras: { KITTYCAD: { uuid: 'height' } },
    },
    {
      curve: [2, -1],
      t: [-Math.PI / 2, Math.PI / 2],
      start: 0,
      end: 1,
      extras: { KITTYCAD: { uuid: 'arc' } },
    },
  ],
  curves3D: [
    { type: 'line', line: { origin: [0, 0, -0.05], direction: [0, 0, 1] } },
    { type: 'line', line: { origin: [0, 0, 0.05], direction: [0, 1, 0] } },
    { type: 'circle', circle: { radius: 0.05, yAxis: [0, 0, -1] } },
  ],
}

function fixture(data: KITTYCAD_GLTF_BREP) {
  return {
    ...gltf,
    userData: { gltfExtensions: { KITTYCAD_boundary_representation: data } },
  } as KITTYCAD_GLTF
}

it('matches the engine semicircle extrusion lengths within 0.00001 mm', async () => {
  const key = {}
  const send = vi.fn()
  publishLocalSceneMeasurements(
    key,
    1,
    fixture(halfCylinder),
    send,
    () => true,
    undefined,
    true
  )
  const measure = getLocalSceneMeasurementState(key).value!.sendModelingCommand
  for (const [edge_id, expected] of [
    ['diameter', 100],
    ['height', 10],
    ['arc', 50 * Math.PI],
  ] as const) {
    const result = getModelingData(
      await measure({ type: 'edge_get_length', edge_id }),
      'edge_get_length',
      'failed'
    )
    expect(result).toMatchObject({
      type: 'data',
      data: { length: expect.closeTo(expected, 5) },
    })
  }
  expect(send).not.toHaveBeenCalled()
})

it.each([
  ['x', 0, 50],
  ['y', 0, 100],
  ['z', 0, 10],
] as const)(
  'measures arc to vertical edge along %s',
  async (axis, min_distance, max_distance) => {
    const key = {}
    const send = vi.fn()
    publishLocalSceneMeasurements(
      key,
      1,
      fixture(halfCylinder),
      send,
      () => true,
      undefined,
      true
    )
    const measure =
      getLocalSceneMeasurementState(key).value!.sendModelingCommand
    const result = await measure({
      type: 'entity_get_distance',
      entity_id1: 'arc',
      entity_id2: 'height',
      distance_type: { type: 'on_axis', axis },
    })
    expect(
      getModelingData(result, 'entity_get_distance', 'failed')
    ).toMatchObject({
      type: 'data',
      data: {
        min_distance: expect.closeTo(min_distance, 6),
        max_distance: expect.closeTo(max_distance, 6),
      },
    })
    expect(send).not.toHaveBeenCalled()
  }
)

it('returns cached body details while another body is still loading', async () => {
  const model = fixture({
    ...brep,
    solids: [
      ...brep.solids,
      {
        shells: [],
        mesh: 1,
        extras: { KITTYCAD: { material: 0, uuid: 'other' } },
      },
    ],
  })
  const key = {}
  const held = Promise.withResolvers<undefined>()
  const send = vi.fn(async (command: ModelingCmd) => {
    if (command.type !== 'physical_properties')
      throw new Error('Unexpected live request')
    if (command.entity_ids[0] === 'other') await held.promise
    return {
      success: true,
      resp: {
        type: 'modeling',
        data: {
          modeling_response: {
            type: command.type,
            data: {
              volume: { volume: 0.001 },
              surface_area: { surface_area: 0.06 },
              center_of_mass: { center_of_mass: { x: 0.05, y: 0.05, z: 0.05 } },
            },
          },
        },
      },
    }
  })
  const dispose = publishLocalSceneMeasurements(
    key,
    1,
    model,
    send,
    () => true,
    undefined,
    true
  )
  try {
    const measure =
      getLocalSceneMeasurementState(key).value!.sendModelingCommand
    expect(send).not.toHaveBeenCalled()
    const other = measure({
      type: 'volume',
      entity_ids: ['other'],
      output_unit: 'l',
    })
    const volume = measure({
      type: 'volume',
      entity_ids: ['body'],
      output_unit: 'l',
    })
    const result = await Promise.race([
      volume,
      new Promise((resolve) => setTimeout(() => resolve('blocked'), 100)),
    ])
    expect(getModelingData(result, 'volume', 'blocked')).toMatchObject({
      type: 'data',
      data: { volume: 1 },
    })
    expect(send).toHaveBeenCalledTimes(2)
    held.resolve(undefined)
    await other
  } finally {
    held.resolve(undefined)
    dispose()
  }
})

it('resolves a native index within its own body from Studio selection topology', async () => {
  const model = fixture(halfCylinder)
  Object.assign(model.userData, {
    KITTYCAD: {
      selectionTopology: [
        { bodyId: 'other', edges: [['height', 0, 1, []]] },
        { bodyId: 'pump-body', edges: [['arc', 0, 1, [0, 1]]] },
      ],
    },
  })
  const key = {}
  const send = vi.fn()
  publishLocalSceneMeasurements(
    key,
    1,
    model,
    send,
    () => true,
    undefined,
    true
  )
  const measure = getLocalSceneMeasurementState(key).value!.sendModelingCommand
  const lookup = {
    type: 'solid3d_get_edge_uuid',
    object_id: 'pump-body',
    edge_index: 0,
  } as const
  expect(
    getModelingData(await measure(lookup), lookup.type, 'failed')
  ).toMatchObject({ type: 'data', data: { edge_id: 'arc' } })
  expect(send).not.toHaveBeenCalled()
  await measure({ ...lookup, edge_index: 1 })
  expect(send).toHaveBeenCalledExactlyOnceWith({ ...lookup, edge_index: 1 })
})

it('includes circle extrema between viewport samples', async () => {
  const model = fixture({
    ...halfCylinder,
    edges: [
      {
        ...halfCylinder.edges[2],
        t: [0.123, 0.123 + 2 * Math.PI],
        closed: true,
      },
      halfCylinder.edges[1],
    ],
  })
  const key = {}
  publishLocalSceneMeasurements(key, 1, model, vi.fn(), () => true)
  const measure = getLocalSceneMeasurementState(key).value!.sendModelingCommand
  const result = await measure({
    type: 'entity_get_distance',
    entity_id1: 'arc',
    entity_id2: 'height',
    distance_type: { type: 'on_axis', axis: 'x' },
  })
  expect(
    getModelingData(result, 'entity_get_distance', 'failed')
  ).toMatchObject({
    type: 'data',
    data: {
      min_distance: expect.closeTo(50, 6),
      max_distance: expect.closeTo(50, 6),
    },
  })
})

// Same box and output units as engine 3f13b96f src/tests/physics.rs::check_physical_properties.
// Only the SI payload is mocked. All conversions and density changes happen in Studio.
it('reuses one engine box across unit and density changes', async () => {
  const key = {}
  const send = vi.fn(async () => ({
    success: true,
    resp: {
      type: 'modeling',
      data: {
        modeling_response: {
          type: 'physical_properties',
          data: {
            volume: { volume: 48e-9 },
            surface_area: { surface_area: 88e-6 },
            center_of_mass: { center_of_mass: { x: 0.01, y: 0.02, z: 0.003 } },
          },
        },
      },
    },
  }))
  publishLocalSceneMeasurements(key, 1, gltf, send, () => true, undefined, true)
  const measure = getLocalSceneMeasurementState(key).value!.sendModelingCommand
  const entity_ids = ['body']
  const read = async (cmd: ModelingCmd) =>
    getModelingData(await measure(cmd), cmd.type, 'failed')
  expect(
    await read({ type: 'volume', entity_ids, output_unit: 'cm3' })
  ).toMatchObject({ data: { volume: expect.closeTo(0.048, 6) } })
  expect(
    await read({ type: 'surface_area', entity_ids, output_unit: 'cm2' })
  ).toMatchObject({ data: { surface_area: expect.closeTo(0.88, 6) } })
  expect(
    await read({ type: 'center_of_mass', entity_ids, output_unit: 'cm' })
  ).toMatchObject({
    data: {
      center_of_mass: {
        x: expect.closeTo(1, 6),
        y: expect.closeTo(2, 6),
        z: expect.closeTo(0.3, 6),
      },
    },
  })
  for (const [material_density, grams] of [
    [7850, 0.3768],
    [1000, 0.048],
  ]) {
    expect(
      await read({
        type: 'mass',
        entity_ids,
        material_density,
        material_density_unit: 'kg:m3',
        output_unit: 'g',
      })
    ).toMatchObject({ data: { mass: expect.closeTo(grams, 6) } })
  }
  expect(send).toHaveBeenCalledTimes(1)
})

it('keeps exact distance, missing edges and untracked visibility on the live path', async () => {
  const key = {}
  const send = vi.fn(async () => new Error('disconnected'))
  publishLocalSceneMeasurements(
    key,
    1,
    fixture(halfCylinder),
    send,
    () => true,
    undefined,
    true
  )
  const measure = getLocalSceneMeasurementState(key).value!.sendModelingCommand
  const commands: ModelingCmd[] = [
    {
      type: 'entity_get_distance',
      entity_id1: 'arc',
      entity_id2: 'height',
      distance_type: { type: 'euclidean' },
    },
    { type: 'edge_get_length', edge_id: 'missing' },
    { type: 'volume', entity_ids: [], output_unit: 'mm3' },
  ]
  for (const cmd of commands)
    expect(await measure(cmd)).toEqual(new Error('disconnected'))
  expect(send.mock.calls).toEqual(commands.map((cmd) => [cmd]))
})

it('discards a live measurement if the displayed scene is replaced before Engine replies', async () => {
  const key = {}
  const state = getLocalSceneMeasurementState(key)
  const result = Promise.withResolvers<unknown>()
  const send = vi.fn(() => result.promise)
  publishLocalSceneMeasurements(key, 1, gltf, send, () => true, undefined, true)

  const pending = state.value!.sendModelingCommand({
    type: 'entity_get_distance',
    entity_id1: 'first',
    entity_id2: 'second',
    distance_type: { type: 'euclidean' },
  })
  expect(send).toHaveBeenCalledTimes(1)
  publishLocalSceneMeasurements(key, 2, gltf, send, () => true, undefined, true)
  result.resolve({
    success: true,
    resp: {
      type: 'modeling',
      data: {
        modeling_response: {
          type: 'entity_get_distance',
          data: { min_distance: 5, max_distance: 5 },
        },
      },
    },
  })
  expect(await pending).toBeInstanceOf(Error)
})

// Native reference from engine 3f13b96f curve.cpp::calcCurveLengthGaussianAdaptiveSpans
// and ON_NurbsCurve::GetBBox. The curve peaks at 50 mm, its control hull at 100 mm.
it('matches native NURBS length and control-point bounds', async () => {
  const model = fixture({
    ...halfCylinder,
    edges: [
      {
        curve: [2, 1],
        t: [0, 1],
        start: 0,
        end: 1,
        extras: { KITTYCAD: { uuid: 'spline' } },
      },
      halfCylinder.edges[1],
    ],
    curves3D: [
      halfCylinder.curves3D[0],
      halfCylinder.curves3D[1],
      {
        type: 'nurbs',
        nurbs: {
          order: 3,
          knotVector: [0, 0, 0, 1, 1, 1],
          controlPoints: [
            [0, 0, 0],
            [0.05, 0, -0.1],
            [0.1, 0, 0],
          ],
        },
      },
    ],
  })
  const key = {}
  publishLocalSceneMeasurements(key, 1, model, vi.fn(), () => true)
  const measure = getLocalSceneMeasurementState(key).value!.sendModelingCommand
  const length = await measure({ type: 'edge_get_length', edge_id: 'spline' })
  const distance = await measure({
    type: 'entity_get_distance',
    entity_id1: 'spline',
    entity_id2: 'height',
    distance_type: { type: 'on_axis', axis: 'y' },
  })
  expect
    .soft(getModelingData(length, 'edge_get_length', 'failed'))
    .toMatchObject({ data: { length: expect.closeTo(147.89428575445959, 5) } })
  expect(
    getModelingData(distance, 'entity_get_distance', 'failed')
  ).toMatchObject({ data: { min_distance: 50, max_distance: 150 } })
})

it.each([
  [0, 3, 177.11161244770511],
  [0.25, 2.5, 128.62768089508768],
  [2.5, 0.25, 128.62768089508768],
])(
  'matches native rational spline integration from %f to %f',
  async (start, end, expected) => {
    const model = fixture({
      ...brep,
      solids: [],
      edges: [{ ...brep.edges[0], t: [start, end] }],
      curves3D: [
        {
          type: 'nurbs',
          nurbs: {
            order: 3,
            knotVector: [0, 0, 0, 1, 3, 3, 3],
            weights: [1, 0.5, 1, 1],
            controlPoints: [
              [0, 0, 0],
              [0.05, 0, -0.1],
              [0.1, 0, 0],
              [0.12, 0, -0.04],
            ],
          },
        },
      ],
    })
    const key = {}
    publishLocalSceneMeasurements(key, 1, model, vi.fn(), () => true)
    const measure =
      getLocalSceneMeasurementState(key).value!.sendModelingCommand
    const result = await measure({ type: 'edge_get_length', edge_id: 'edge' })
    expect(getModelingData(result, 'edge_get_length', 'failed')).toMatchObject({
      data: { length: expect.closeTo(expected, 5) },
    })
  }
)

it('prefers native millimeters over the GLB, including a seam and a face without triangles', async () => {
  const model = fixture(halfCylinder)
  model.userData.KITTYCAD = {
    selectionTopology: [
      {
        bodyId: 'part',
        faces: ['wall'],
        edges: [
          ['missing', 0, 1, [0]],
          ['arc', 1, 1, [0, 0]],
          ['zero', 2, 2, []],
        ],
        edgeLengthsMm: [null, 12.3456789, 0],
        edgeBoundsMm: [
          null,
          [
            [3, -20, 12],
            [9, -10, 13],
          ],
          null,
        ],
        faceBoundsMm: [
          [
            [-50, -2, -4],
            [50, 2, 4],
          ],
        ],
      },
    ],
  }
  const key = {}
  const send = vi.fn()
  publishLocalSceneMeasurements(
    key,
    1,
    model,
    send,
    () => true,
    undefined,
    true
  )
  const measure = getLocalSceneMeasurementState(key).value!.sendModelingCommand
  for (const [edge_id, length] of [
    ['arc', 12.3456789],
    ['zero', 0],
  ] as const) {
    const result = await measure({ type: 'edge_get_length', edge_id })
    expect(getModelingData(result, 'edge_get_length', 'failed')).toEqual({
      type: 'data',
      data: { length },
    })
  }
  for (const [axis, min_distance, max_distance] of [
    ['x', 41, 59],
    ['y', 8, 22],
    ['z', 8, 17],
  ] as const) {
    const result = await measure({
      type: 'entity_get_distance',
      entity_id1: 'wall',
      entity_id2: 'arc',
      distance_type: { type: 'on_axis', axis },
    })
    expect(getModelingData(result, 'entity_get_distance', 'failed')).toEqual({
      type: 'data',
      data: { min_distance, max_distance, approximate: false },
    })
  }
  const mixed = await measure({
    type: 'entity_get_distance',
    entity_id1: 'wall',
    entity_id2: 'height',
    distance_type: { type: 'on_axis', axis: 'x' },
  })
  expect(getModelingData(mixed, 'entity_get_distance', 'failed')).toMatchObject(
    { data: { approximate: true, min_distance: 50, max_distance: 50 } }
  )
  expect(send).not.toHaveBeenCalled()
})

it('ignores misaligned lengths and invalid bounds without losing viewport fallback', async () => {
  const model = fixture(halfCylinder)
  model.userData.KITTYCAD = {
    selectionTopology: [
      {
        bodyId: 'part',
        faces: [],
        edges: [
          ['diameter', 0, 1, []],
          ['height', 1, 2, []],
        ],
        edgeLengthsMm: [999],
        edgeBoundsMm: [
          [
            [5, 0, 0],
            [1, 1, 1],
          ],
          null,
        ],
      },
    ],
  }
  const key = {}
  publishLocalSceneMeasurements(key, 1, model, vi.fn(), () => true)
  const measure = getLocalSceneMeasurementState(key).value!.sendModelingCommand
  const length = await measure({ type: 'edge_get_length', edge_id: 'diameter' })
  expect(getModelingData(length, 'edge_get_length', 'failed')).toMatchObject({
    data: { length: 100, approximate: true },
  })
  const distance = await measure({
    type: 'entity_get_distance',
    entity_id1: 'diameter',
    entity_id2: 'height',
    distance_type: { type: 'on_axis', axis: 'x' },
  })
  expect(
    getModelingData(distance, 'entity_get_distance', 'failed')
  ).toMatchObject({
    data: { min_distance: 0, max_distance: 0, approximate: true },
  })
})
