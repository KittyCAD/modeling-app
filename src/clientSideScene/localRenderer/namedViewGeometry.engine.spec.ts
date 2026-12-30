import { readFileSync } from 'node:fs'
import type { OutputFormat3d } from '@rust/kcl-lib/bindings/ModelingCmd'
import {
  type DrawnEdge,
  EdgeRenderer,
  getBodyEdges,
  getSketchSegmentEdges,
} from '@src/clientSideScene/localRenderer/EdgeRenderer'
import type { KITTYCAD_GLTF } from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'
import {
  applyMeshVisibility,
  assignFaceUuids,
} from '@src/clientSideScene/localRenderer/LocalRenderer'
import { createRegionMeshes } from '@src/clientSideScene/localRenderer/sketchRegions'
import { disposeGroupChildren } from '@src/clientSideScene/sceneHelpers'
import env from '@src/env'
import { loadAndInitialiseWasmInstance } from '@src/lang/wasmUtilsNode'
import { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import {
  createKclRuntime,
  type KclRuntime,
} from '@src/lib/kcl/execution/runtime'
import { connectScene } from '@src/lib/kcl/scene/connection'
import { createTestKclExecutionSettings } from '@src/lib/kcl/scene/executionSettingsTestUtils'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import type ModelingAppFile from '@src/lib/modelingAppFile'
import { Box3, Mesh } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
import { assert, expect, it, onTestFinished, vi } from 'vitest'

const plateAndBoss = readFileSync(
  'rust/kcl-lib/tests/named_views_baseline_show/input.kcl',
  'utf8'
)
const bossOnlyView = `onlyBoss = view::named(
  "Boss only",
  camera = view::oriented(view::Orientation::Top),
  baseline = view::Visibility::Hide,
  except = [boss],
)
`

async function openModel(options?: { executeKclOnEngine: boolean }) {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const wasm = await loadAndInitialiseWasmInstance(
    'rust/kcl-wasm-lib/pkg/kcl_wasm_lib_bg.wasm'
  )
  const settings = createTestSettings()
  if (options) {
    settings.get().modeling.executeKclOnEngine.user = options.executeKclOnEngine
  }
  const inputs = createTestKclExecutionSettings(() => settings.current.peek())
  const hideCommands: string[] = []
  const manager = new ConnectionManager({
    settingsActor: settings.actor,
    onModelingVisibility(id, hidden) {
      if (hidden) hideCommands.push(id)
    },
  })
  const connection = await connectScene({
    manager,
    token: env().VITE_ZOO_API_TOKEN ?? '',
    presentation: 'local',
    size: { width: 256, height: 256 },
    timeoutMs: 15000,
  })
  if (connection instanceof Error) throw connection
  onTestFinished(() => connection.dispose())
  const model = await createKclRuntime(Promise.resolve(wasm), manager, () =>
    inputs.configuration.peek()
  )
  onTestFinished(() => model.dispose())

  async function execute(code: string) {
    hideCommands.length = 0
    const src = '/model.kcl'
    const state = await model.execute({
      src,
      files: new Map([[src, new TextEncoder().encode(code)]]),
    })
    assert.isNotNull(state.namedViews)
    const { batch } = state.namedViews
    expect(batch.failures).toEqual([])
    const hidden = Object.keys(batch.defaultView).filter(
      (id) => batch.defaultView[id]
    )
    return { ...state, batch, hidden, hidesSent: [...hideCommands] }
  }

  async function targets(options?: { includeNamedViewGeometry: boolean }) {
    const files = await model.exportModel(
      {
        type: 'gltf',
        storage: 'binary',
        presentation: 'compact',
        tessellation: { mode: 'visual' },
        extras: ['geometry_uuids', 'sketches', 'regions'],
      },
      options
    )
    const file = files?.find((f) => f.name.endsWith('.glb'))
    assert.isDefined(file)
    const gltf = (await new GLTFLoader().parseAsync(
      file.contents.slice().buffer,
      ''
    )) as KITTYCAD_GLTF
    expect(gltf.scenes).toHaveLength(1)
    onTestFinished(() => disposeGroupChildren(gltf.scene))
    assignFaceUuids(gltf)
    const faces: Mesh[] = []
    gltf.scene.traverse((object) => {
      if (object instanceof Mesh) faces.push(object)
    })
    const artifacts = model.state.peek().artifactGraph
    const regions = createRegionMeshes(gltf, artifacts)
    gltf.scene.add(...regions)
    gltf.scene.updateMatrixWorld(true)
    const lines = new EdgeRenderer()
    onTestFinished(() => lines.dispose())
    function lineTargets(edges: DrawnEdge[]) {
      lines.buildEdges(gltf, edges)
      return boundsById(
        lines.getSelectionTargets().map(({ object }) => object),
        'edgeUuid'
      )
    }
    const solids =
      gltf.userData.gltfExtensions?.KITTYCAD_boundary_representation?.solids
    assert.isDefined(solids)
    const bodies = solids.map(({ extras }) => extras.KITTYCAD.uuid)
    const sketches = gltf.userData.KITTYCAD?.sketches ?? []
    function inView(visibility: Record<string, boolean>) {
      const hidden = applyMeshVisibility(gltf, visibility, artifacts)
      return {
        faces: boundsById(
          faces.filter((mesh) => mesh.visible),
          'faceUuid'
        ),
        edges: lineTargets(getBodyEdges(gltf, artifacts, hidden)),
        segments: lineTargets(getSketchSegmentEdges(gltf, visibility)),
        regions: boundsById(
          regions.filter((mesh) => mesh.visible),
          'faceUuid'
        ),
      }
    }
    return {
      bodies,
      sketches: new Set(sketches.map((segment) => segment.sketchId)),
      inView,
      ...inView({}),
    }
  }

  return { manager, model, execute, targets }
}

// Mesh indices can change when another solid is exported. Each selection ID
// must still identify geometry at the same position in the model.
function boundsById(meshes: Mesh[], field: 'faceUuid' | 'edgeUuid') {
  return Object.fromEntries(
    meshes.map((mesh) => {
      const id = mesh.userData[field]
      assert.isString(id)
      const bounds = new Box3().setFromObject(mesh)
      assert(!bounds.isEmpty())
      return [id, bounds]
    })
  )
}

it('preserves selection targets when a hidden solid and sketch enter the local GLB', async () => {
  // Only local KCL execution sends individual hide commands through the client.
  const { manager, execute, targets } = await openModel({
    executeKclOnEngine: false,
  })
  const code = `${plateAndBoss}
guide = sketch(on = XY) {
  ring = circle(start = [var 58mm, var 17mm], center = [var 55mm, var 17mm])
}
hide(boss)
hiddenGuide = hide(guide)
${bossOnlyView}`
  const { variables, batch, hidden, hidesSent } = await execute(code)
  assert(variables.plate?.type === 'Solid')
  assert(variables.boss?.type === 'Solid')
  assert(variables.hiddenGuide?.type === 'Sketch')
  const boss = variables.boss.value.id
  const guide = variables.hiddenGuide.value.id
  const plate = variables.plate.value.id
  expect(new Set(hidden)).toEqual(new Set([boss, guide]))
  expect(hidesSent).toEqual(expect.arrayContaining([boss, guide]))
  const visibility = (name: string) =>
    batch.namedViews.find((view) => view.info.name === name)?.visibility
  expect(visibility('Plate in context')).toMatchObject({
    [plate]: false,
    [boss]: true,
    [guide]: false,
  })
  expect(visibility('Boss only')).toMatchObject({
    [plate]: true,
    [boss]: false,
    [guide]: true,
  })

  const original = await targets()
  expect(original.bodies).toEqual([plate])
  expect(original.sketches).not.toContain(guide)
  expect(Object.keys(original.faces)).toHaveLength(6)
  expect(Object.keys(original.edges)).toHaveLength(12)
  expect(Object.keys(original.segments)).toHaveLength(8)
  expect(Object.keys(original.regions)).toHaveLength(2)

  const send = vi.spyOn(manager, 'sendCommand')
  const complete = await targets({ includeNamedViewGeometry: true })
  const visibilityBatch = (hidden: boolean) => ({
    type: 'modeling_cmd_batch_req',
    requests: expect.arrayContaining(
      [boss, guide].map((object_id) =>
        expect.objectContaining({
          cmd: { type: 'object_visible', object_id, hidden },
        })
      )
    ),
  })
  expect(send.mock.calls.map(([, { command }]) => command)).toMatchObject([
    {
      cmd: {
        type: 'object_is_hidden',
        object_ids: expect.arrayContaining([boss, guide]),
      },
    },
    visibilityBatch(false),
    { cmd: { type: 'export3d' } },
    visibilityBatch(true),
  ])
  expect(new Set(complete.bodies)).toEqual(new Set([plate, boss]))
  expect(complete.sketches).toEqual(new Set([...original.sketches, guide]))
  for (const kind of ['faces', 'edges', 'segments', 'regions'] as const) {
    expect(complete[kind]).toMatchObject(original[kind])
  }
  expect(Object.keys(complete.faces)).toHaveLength(12)
  expect(Object.keys(complete.edges)).toHaveLength(24)
  expect(Object.keys(complete.segments)).toHaveLength(9)
  expect(Object.keys(complete.regions)).toHaveLength(3)

  const { faces, edges, segments, regions } = original
  const baseline = { faces, edges, segments, regions }
  expect(complete.inView(batch.defaultView)).toEqual(baseline)
  const onlyBoss = visibility('Boss only')
  const context = visibility('Plate in context')
  assert.isDefined(onlyBoss)
  assert.isDefined(context)
  const isolated = complete.inView(onlyBoss)
  expect(Object.keys(isolated.faces)).toHaveLength(6)
  expect(Object.keys(isolated.edges)).toHaveLength(12)
  expect({ ...faces, ...isolated.faces }).toEqual(complete.faces)
  expect({ ...edges, ...isolated.edges }).toEqual(complete.edges)
  expect(isolated.segments).toEqual({})
  expect(isolated.regions).toEqual({})
  expect(complete.inView(context)).toEqual({
    faces,
    edges,
    segments: complete.segments,
    regions: complete.regions,
  })
  expect(complete.inView(batch.defaultView)).toEqual(baseline)
  expect(send).toHaveBeenCalledTimes(4)

  // Repeating the original hide calls would mask a failed restoration.
  const edited = await execute(code + '\nhide(plateSketch)\n')
  expect(edited.hidesSent).toHaveLength(1)
  const [plateSketch] = edited.hidesSent
  expect(original.sketches).toContain(plateSketch)
  expect(new Set(edited.hidden)).toEqual(new Set([boss, guide, plateSketch]))
  const updated = await targets()
  expect(updated.bodies).toEqual([plate])
  expect(updated.sketches).toEqual(
    new Set([...original.sketches].filter((id) => id !== plateSketch))
  )
  expect(updated.faces).toEqual(original.faces)
  expect(updated.edges).toEqual(original.edges)
  expect(original.segments).toMatchObject(updated.segments)
  expect(original.regions).toMatchObject(updated.regions)
  expect(Object.keys(updated.segments)).toHaveLength(4)
  expect(Object.keys(updated.regions)).toHaveLength(1)
})

async function stlExtent(
  model: KclRuntime,
  visibility?: Record<string, boolean>
) {
  const native = await model.nativeContextHost.create()
  const format = JSON.stringify({
    type: 'stl',
    coords: {
      forward: { axis: 'y', direction: 'negative' },
      up: { axis: 'z', direction: 'positive' },
    },
    storage: 'binary',
    units: 'mm',
    selection: { type: 'default_scene' },
  } satisfies OutputFormat3d)
  const files: ModelingAppFile[] = await model.runExport(visibility, () =>
    native.export(
      format,
      JSON.stringify({ settings: { modeling: { base_unit: 'mm' } } })
    )
  )
  const mesh = new STLLoader().parse(files[0].contents.slice().buffer)
  mesh.computeBoundingBox()
  const bounds = mesh.boundingBox
  mesh.dispose()
  assert.isNotNull(bounds)
  return [bounds.min.x, bounds.max.x]
}

it('exports only the selected solid to STL and restores the engine for the next export', async () => {
  const { manager, model, execute } = await openModel()
  const { batch } = await execute(`${plateAndBoss}
hide(boss)
${bossOnlyView}`)
  const boss = batch.namedViews.find((view) => view.info.name === 'Boss only')
  assert.isDefined(boss)
  const send = vi.spyOn(manager, 'sendCommand')
  expect(await stlExtent(model, boss.visibility)).toEqual([50, 60])
  expect(send).toHaveBeenCalledTimes(4)
  send.mockClear()
  expect(await stlExtent(model)).toEqual([0, 40])
  expect(send).toHaveBeenCalledOnce()
})

const patternedBoss = `${plateAndBoss}
copies = patternLinear3d(boss, instances = 2, distance = 40mm, axis = [1, 0, 0])
`

it('loads the complete GLB after deleting a hidden pattern copy', async () => {
  const { execute, manager, targets } = await openModel()
  const { variables } = await execute(`${patternedBoss}
hide(copies[1])
delete(copies[1])
`)
  assert(variables.plate?.type === 'Solid')
  assert(variables.boss?.type === 'Solid')
  const visibility = vi.spyOn(manager, 'setObjectsHidden')
  const complete = await targets({ includeNamedViewGeometry: true })
  expect(new Set(complete.bodies)).toEqual(
    new Set([variables.plate.value.id, variables.boss.value.id])
  )
  expect(visibility).not.toHaveBeenCalled()
})

it('exports a Hide baseline to STL after deleting a visible pattern copy', async () => {
  const { execute, model } = await openModel()
  const { batch } = await execute(`${patternedBoss}
delete(copies[1])
${bossOnlyView}`)
  const boss = batch.namedViews.find((view) => view.info.name === 'Boss only')
  assert.isDefined(boss)
  expect(await stlExtent(model, boss.visibility)).toEqual([50, 60])
  expect(await stlExtent(model)).toEqual([0, 60])
})

it('hides the seam of a loft without hiding its circular sketch outlines', async () => {
  const { execute, targets } = await openModel()
  const loft = readFileSync(
    'rust/kcl-lib/tests/named_views_hide_loft/input.kcl',
    'utf8'
  )
  const { batch } = await execute(`@settings(kclVersion = 3.0)
${loft}
allObjects = view::named(
  "All",
  camera = view::oriented(view::Orientation::Top),
  baseline = view::Visibility::Show,
)
`)
  const original = await targets()
  const complete = await targets({ includeNamedViewGeometry: true })
  expect(Object.keys(complete.edges)).toHaveLength(15)
  const filtered = complete.inView(batch.defaultView)
  expect(Object.keys(filtered.edges)).toHaveLength(12)
  expect(filtered.edges).toEqual(original.edges)
  expect(filtered.segments).toEqual(original.segments)
  expect(filtered.regions).toEqual(original.regions)
  expect(complete.inView(batch.namedViews[0].visibility).edges).toEqual(
    complete.edges
  )
})

it('exports once without revealing a hidden tool consumed by subtraction', async () => {
  const { execute, manager, targets } = await openModel()
  const { variables, batch } = await execute(`${plateAndBoss}
tool = extrude(region(point = [20mm, 10mm], sketch = plateSketch), length = 3mm)
hide(tool)
cut = subtract(plate, tools = [tool])
`)
  assert(variables.tool?.type === 'Solid')
  expect(batch.defaultView[variables.tool.value.id]).toBeUndefined()
  const send = vi.spyOn(manager, 'sendCommand')
  const complete = await targets({ includeNamedViewGeometry: true })
  expect(complete.bodies).not.toContain(variables.tool.value.id)
  expect(send).toHaveBeenCalledOnce()
})

it('keeps the retained cutter and GD&T support plane hidden across exports (#15102)', async () => {
  const { execute, manager, model, targets } = await openModel()
  const { variables, artifactGraph, hidden, batch } =
    await execute(`${plateAndBoss}
top = faceOf(plate, face = END)
hole = sketch(on = top) {
  rim = circle(start = [var 12mm, var 10mm], center = [var 10mm, var 10mm])
}
hiddenProfile = hide(hole)
tool = region(segments = [hole.rim])
hide(tool)
cut = extrude(tool, length = -3mm)
width = gdt::distance(
  from = plateRegion.tags.edge2,
  to = plateRegion.tags.edge4,
  framePosition = [20, 30],
)
${bossOnlyView}`)
  assert(variables.hiddenProfile?.type === 'Sketch')
  assert(variables.tool?.type === 'Sketch')
  assert(variables.cut?.type === 'Solid')
  const cutter = variables.cut.value.originalId
  expect(cutter).toBe(variables.tool.value.id)
  expect(cutter).not.toBe(variables.cut.value.id)
  const support = [...artifactGraph.values()].find(
    (a) => a.type === 'plane' && a.hidden && a.pathIds.length === 0
  )
  assert.isDefined(support)
  expect(hidden).toEqual([variables.hiddenProfile.value.id])
  const visibility = vi.spyOn(manager, 'setObjectsHidden')
  const complete = await targets({ includeNamedViewGeometry: true })
  expect(complete.bodies).not.toContain(cutter)
  expect(visibility.mock.calls).toEqual([
    [new Map([[variables.hiddenProfile.value.id, false]])],
    [new Map([[variables.hiddenProfile.value.id, true]])],
  ])
  const ids = [cutter, support.id]
  const before = await manager.getObjectsHidden(ids)
  expect(before).toEqual(
    new Map([
      [cutter, true],
      [support.id, true],
    ])
  )
  visibility.mockClear()
  const boss = batch.namedViews.find((view) => view.info.name === 'Boss only')
  assert.isDefined(boss)
  expect(await stlExtent(model, boss.visibility)).toEqual([50, 60])
  expect(await manager.getObjectsHidden(ids)).toEqual(before)
  for (const [changes] of visibility.mock.calls) {
    expect(changes.has(cutter)).toBe(false)
    expect(changes.has(support.id)).toBe(false)
  }
  // The cutter fits inside the plate, so the outer dimensions cannot detect it.
  expect((await targets()).bodies).not.toContain(cutter)
})
