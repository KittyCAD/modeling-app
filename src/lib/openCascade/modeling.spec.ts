import { assignFaceUuids } from '@src/clientSideScene/localRenderer/LocalRenderer'
import { isModelingResponse } from '@src/lib/kcSdkGuards'
import { Raycaster, Vector3 } from 'three'
import '@src/lib/projectSession/next/testFeature'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import init from 'replicad-opencascadejs'
import { assert, expect, it, vi } from 'vitest'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { getBodyEdges } from '@src/clientSideScene/localRenderer/EdgeRenderer'
import type { KITTYCAD_GLTF } from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'
import { openMachineTestView } from '@src/lib/kcl/machine/hostTestUtils'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import { openBackend } from '@src/lib/openCascade/backend'
import { getEventForQueryEntityTypeWithPoint } from '@src/lib/selections'
import { getKclCommandValue } from '@src/lib/testHelpers'

vi.mock('@src/lib/boot', () => ({
  app: {},
  useApp: vi.fn(),
  useSingletons: vi.fn(),
}))
vi.mock('@src/registry/extensions/keymap/persistence', () => ({
  readUserKeymapFile: async () => ({ version: 2, bindings: [] }),
  writeUserKeymapFile: async () => {},
}))
vi.mock('@src/lib/openCascade/load', () => ({
  loadOpenCascade: async () =>
    init({
      wasmBinary: await readFile(
        createRequire(import.meta.url).resolve('replicad-opencascadejs/wasm')
      ),
    }),
}))

it.each(['rim = ', ''])(
  'renders an extrusion of "%scircle" without reopening the Modeling view',
  async (binding) => {
    const backend = await openBackend(
      createTestSettings(),
      new AbortController().signal
    )
    const view = await openMachineTestView(
      'local',
      `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  ${binding}circle(center = [0mm, 0mm], start = [5mm, 0mm])
}`,
      { backend }
    )
    try {
      const { model, rust, actor } = view.owner
      const exportScene = async () => {
        const files = await view.native.exportModel({
          type: 'gltf',
          storage: 'binary',
          presentation: 'compact',
          tessellation: { mode: 'visual' },
          extras: ['geometry_uuids', 'sketches', 'regions'],
        })
        return (await new GLTFLoader().parseAsync(
          files![0].contents.slice().buffer,
          ''
        )) as KITTYCAD_GLTF
      }
      const initial = await exportScene()
      expect(getBodyEdges(initial)).toHaveLength(0)
      const region_id = initial.userData.KITTYCAD!.regions![0].regionId!
      const pick = await getEventForQueryEntityTypeWithPoint(
        { reference: { type: 'region', region_id } },
        {
          engineCommandManager: backend.manager,
          kclManager: model,
          rustContext: rust,
          wasmInstance: await model.wasmInstancePromise,
        }
      )
      assert(
        pick?.type === 'Set selection' &&
          pick.data.selectionType === 'engineRegionSelection'
      )
      const generation = view.native.state.peek().engineSceneGeneration
      expect(generation).not.toBeNull()
      const revision = view.native.executionRevision.peek()
      const length = await getKclCommandValue(
        '2mm',
        await model.wasmInstancePromise,
        rust
      )
      actor.send({
        type: 'Extrude',
        data: {
          sketches: {
            graphSelections: [],
            otherSelections: [pick.data.selection],
          },
          length,
        },
      })
      await vi.waitFor(() => expect(model.code).toContain('extrude('))
      await vi.waitFor(() =>
        expect(view.native.executionRevision.peek()).toBeGreaterThan(revision)
      )
      expect(model.code).toContain('region(segments = ')
      expect(view.native.failed.peek()).toBe(false)
      expect(view.native.state.peek().engineSceneGeneration).not.toBeNull()
      expect(view.native.state.peek().engineSceneGeneration).not.toBe(
        generation
      )
      const solid = await exportScene()
      expect(getBodyEdges(solid)).toHaveLength(2)
      assignFaceUuids(solid)
      const ray = new Raycaster(new Vector3(0, 1, 0), new Vector3(0, -1, 0))
      const entity_id = ray.intersectObject(solid.scene, true)[0].object
        .userData.faceUuid
      const response = await backend.manager.sendSceneCommand({
        type: 'modeling_cmd_req',
        cmd_id: crypto.randomUUID(),
        cmd: { type: 'query_entity_type', entity_id },
      })
      assert(isModelingResponse(response))
      const query = response.resp.data.modeling_response
      assert(query.type === 'query_entity_type')
      const cap = await getEventForQueryEntityTypeWithPoint(
        { entity_id, reference: query.data.reference },
        {
          engineCommandManager: backend.manager,
          kclManager: model,
          rustContext: rust,
          wasmInstance: await model.wasmInstancePromise,
        }
      )
      assert(
        cap?.type === 'Set selection' &&
          cap.data.selectionType === 'singleCodeCursor'
      )
      const afterFirst = view.native.executionRevision.peek()
      actor.send({
        type: 'Extrude',
        data: {
          sketches: {
            graphSelections: [cap.data.selection],
            otherSelections: [],
          },
          length,
        },
      })
      await vi.waitFor(
        () =>
          expect(view.native.executionRevision.peek()).toBeGreaterThan(
            afterFirst
          ),
        { timeout: 3000 }
      )
      expect(view.native.failed.peek()).toBe(false)
      const extended = await exportScene()
      expect(ray.intersectObject(extended.scene, true)[0].point.y).toBeCloseTo(
        0.004,
        6
      )
    } finally {
      await view.dispose()
    }
  },
  15000
)
