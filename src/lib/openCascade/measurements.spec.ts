import '@src/lib/projectSession/next/testFeature'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import type { ModelingCmd } from '@kittycad/lib'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import init from 'replicad-opencascadejs'
import { beforeAll, expect, it, onTestFinished, vi } from 'vitest'
import { loadAndInitialiseWasmInstance } from '@src/lang/wasmUtilsNode'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import { createKclRuntime } from '@src/lib/kcl/execution/runtime'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import { getModelingData } from '@src/lib/engineConnection/utils'
import { getBodyEdges } from '@src/clientSideScene/localRenderer/EdgeRenderer'
import type { KITTYCAD_GLTF } from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'
import { openBackend } from '@src/lib/openCascade/backend'

const require = createRequire(import.meta.url)
vi.mock('@src/lib/openCascade/load', () => ({
  loadOpenCascade: async () =>
    init({
      wasmBinary: await readFile(
        require.resolve('replicad-opencascadejs/wasm')
      ),
    }),
}))
beforeAll(() =>
  moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
)

it('measures the exported cylinder rims and reports physical properties in the requested units', async () => {
  const settings = createTestSettings()
  const backend = await openBackend(settings, new AbortController().signal)
  onTestFinished(() => backend.dispose())
  const runtime = await createKclRuntime(
    loadAndInitialiseWasmInstance('rust/kcl-wasm-lib/pkg/kcl_wasm_lib_bg.wasm'),
    backend.engine,
    () => jsAppSettings(settings.current.peek())
  )
  const src = '/main.kcl'
  const code = `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  rim = circle(center = [20mm, 0mm], start = [30mm, 0mm])
}
body = extrude(region(segments = [profile.rim]), length = 5mm)`
  await runtime.execute({
    src,
    files: new Map([[src, new TextEncoder().encode(code)]]),
  })
  const files = await backend.exportModel({
    type: 'gltf',
    storage: 'binary',
    presentation: 'compact',
    tessellation: { mode: 'visual' },
    extras: ['geometry_uuids'],
  })
  const gltf = (await new GLTFLoader().parseAsync(
    files![0].contents.slice().buffer,
    ''
  )) as KITTYCAD_GLTF
  async function send(cmd: ModelingCmd) {
    const result = getModelingData(
      await backend.manager.sendSceneCommand({
        type: 'modeling_cmd_req',
        cmd_id: crypto.randomUUID(),
        cmd,
      }),
      cmd.type,
      'Measurement failed'
    )
    if (result.type === 'error') throw result.error
    return result.data
  }
  const edges = getBodyEdges(gltf)
  expect(edges).toHaveLength(2)
  const [a, b] = edges
  if (!a.uuid || !b.uuid) throw new Error('Missing cylinder rim IDs')
  expect(
    await send({ type: 'bounding_box', entity_ids: [], output_unit: 'cm' })
  ).toEqual({
    center: { x: 2, y: 0, z: 0.25 },
    dimensions: { x: 2, y: 2, z: 0.5 },
  })
  expect(
    await send({ type: 'bounding_box', entity_ids: [a.uuid] })
  ).toMatchObject({
    dimensions: { x: 20, y: 20, z: 0 },
  })
  const picked = await send({
    type: 'query_entity_type',
    entity_id: a.uuid,
  })
  if (!('reference' in picked)) throw new Error('Missing rim pick')
  const { reference } = picked
  if (reference?.type !== 'edge' || !reference.topology_fallback)
    throw new Error('Missing rim reference')
  const { parent_id, primitive_index } = reference.topology_fallback
  expect(
    await send({
      type: 'solid3d_get_edge_uuid',
      object_id: parent_id,
      edge_index: primitive_index,
    })
  ).toEqual({ edge_id: a.uuid })
  expect(
    await send({ type: 'edge_get_length', edge_id: a.uuid })
  ).toMatchObject({ length: expect.closeTo(20 * Math.PI, 6) })
  expect(
    await send({
      type: 'entity_get_distance',
      entity_id1: a.uuid,
      entity_id2: b.uuid,
      distance_type: { type: 'on_axis', axis: 'z' },
    })
  ).toEqual({
    min_distance: expect.closeTo(5, 5),
    max_distance: expect.closeTo(5, 5),
  })
  expect(
    await send({ type: 'volume', entity_ids: [parent_id], output_unit: 'cm3' })
  ).toMatchObject({ volume: expect.closeTo(0.5 * Math.PI, 6) })
  expect(
    await send({ type: 'surface_area', entity_ids: [], output_unit: 'cm2' })
  ).toMatchObject({ surface_area: expect.closeTo(3 * Math.PI, 6) })
  expect(
    await send({
      type: 'surface_area',
      entity_ids: [reference.side_faces[0]],
      output_unit: 'mm2',
    })
  ).toMatchObject({ surface_area: expect.closeTo(100 * Math.PI, 6) })
  expect(
    await send({ type: 'center_of_mass', entity_ids: [], output_unit: 'cm' })
  ).toMatchObject({
    center_of_mass: {
      x: expect.closeTo(2, 6),
      y: expect.closeTo(0, 6),
      z: expect.closeTo(0.25, 6),
    },
  })
  expect(
    await send({
      type: 'mass',
      entity_ids: [],
      material_density: 1000,
      material_density_unit: 'kg:m3',
      output_unit: 'g',
    })
  ).toMatchObject({ mass: expect.closeTo(0.5 * Math.PI, 6) })
})
