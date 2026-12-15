import { splitCircles } from '@src/lib/openCascade/sketchFixtures'
import { selectSketchPlane } from '@src/lib/selectSketchPlane'
import { getSelectedSketchTarget } from '@src/lib/sketchButtonPresentation'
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

type ModelingView = Awaited<ReturnType<typeof openMachineTestView>>

async function exportScene(view: ModelingView) {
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

async function pickFace(
  view: ModelingView,
  solid: KITTYCAD_GLTF,
  ray: Raycaster
) {
  assignFaceUuids(solid)
  const entity_id = ray.intersectObject(solid.scene, true)[0].object.userData
    .faceUuid
  return pickEntity(view, entity_id)
}

async function pickEntity(view: ModelingView, entity_id: string) {
  const { model, rust } = view.owner
  const { manager } = view.scene.machineInput
  const response = await manager.sendSceneCommand({
    type: 'modeling_cmd_req',
    cmd_id: crypto.randomUUID(),
    cmd: { type: 'query_entity_type', entity_id },
  })
  assert(isModelingResponse(response))
  const query = response.resp.data.modeling_response
  assert(query.type === 'query_entity_type')
  const event = await getEventForQueryEntityTypeWithPoint(
    { entity_id, reference: query.data.reference },
    {
      engineCommandManager: manager,
      kclManager: model,
      rustContext: rust,
      wasmInstance: await model.wasmInstancePromise,
    }
  )
  assert(
    event?.type === 'Set selection' &&
      event.data.selectionType === 'singleCodeCursor'
  )
  return { event, selection: event.data.selection, entity_id }
}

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
      const initial = await exportScene(view)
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
      const solid = await exportScene(view)
      expect(getBodyEdges(solid)).toHaveLength(2)
      const ray = new Raycaster(new Vector3(0, 1, 0), new Vector3(0, -1, 0))
      const { selection } = await pickFace(view, solid, ray)
      const afterFirst = view.native.executionRevision.peek()
      actor.send({
        type: 'Extrude',
        data: {
          sketches: {
            graphSelections: [selection],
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
      const extended = await exportScene(view)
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

it.each([
  ['wall', 0],
  ['END', 1],
  ['START', -1],
] as const)(
  'opens Start Sketch on the picked %s face of a symmetric split region',
  async (side, sign) => {
    const backend = await openBackend(
      createTestSettings(),
      new AbortController().signal
    )
    const view = await openMachineTestView(
      'local',
      splitCircles +
        `
hidden001 = hide(sketch001)
region001 = region(point = [-2.7125032mm, -0.1413504mm], sketch = sketch001)
extrude001 = extrude([region001], length = 5, symmetric = true)`,
      { backend }
    )
    try {
      const { model, rust, actor } = view.owner
      const solid = await exportScene(view)
      const ray =
        side === 'wall'
          ? new Raycaster(new Vector3(0, 0, 0.0002), new Vector3(-1, 0, 0))
          : new Raycaster(
              new Vector3(-0.0035, sign, 0.0002),
              new Vector3(0, -sign, 0)
            )
      const { event, entity_id } = await pickFace(view, solid, ray)
      actor.send(event)
      const target = getSelectedSketchTarget(
        actor.getSnapshot().context.selectionRanges
      )
      expect(target?.id).toEqual(entity_id)
      // Naming the anonymous line rebuilds the solid for the wall. For caps,
      // force a cold execution so they exercise the same change of face IDs.
      if (side !== 'wall') {
        const prepare = rust.hackSetProgram.bind(rust)
        vi.spyOn(rust, 'hackSetProgram').mockImplementationOnce(
          async (program, settings) => {
            await prepare({ ...program, body: [] }, settings)
            return prepare(program, settings)
          }
        )
      }

      actor.send({
        type: 'Enter sketch',
        data: { forceNewSketch: true, keepDefaultPlaneVisibility: true },
      })
      selectSketchPlane(target?.id, model)
      await vi.waitFor(
        () => expect(actor.getSnapshot().matches('sketchSolveMode')).toBe(true),
        { timeout: 4000 }
      )
      const face = side === 'wall' ? 'region001.tags.line1' : side
      expect(model.code).toContain(
        `face001 = faceOf(extrude001, face = ${face})`
      )
      expect(model.code).toContain('sketch002 = sketch(on = face001)')
      const center = view.scene.sceneInfra.camControls.target
      expect(center.z).toBeCloseTo(sign * 2.5, 4)
      if (side === 'wall') {
        expect(model.code).toContain('line1 = line(')
        // The camera target lies on the divider through the two input points.
        expect(center.x).toBeCloseTo(-4 + ((center.y + 4.38) * 3.21) / 9.96, 4)
      }
    } finally {
      await view.dispose()
    }
  },
  15000
)

const patternedWall =
  splitCircles.replace('  line(', '  line1 = line(') +
  `
hidden001 = hide(sketch001)
region001 = region(point = [-2.7125032mm, -0.1413504mm], sketch = sketch001)
extrude001 = extrude([region001], length = 5, symmetric = true)
face001 = faceOf(extrude001, face = region001.tags.line1)
sketch002 = sketch(on = face001) {
  circle1 = circle(start = [var 0.77mm, var -0.48mm], center = [var 0mm, var 0mm])
  coincident([circle1.center, ORIGIN])
}
hidden002 = hide(sketch002)
region002 = region(segments = [sketch002.circle1])
extrude002 = extrude(region002, length = -5, tagStart = $capStart001)
fillet001 = fillet(
  extrude002,
  edges = [
    {
      sideFaces = [
        extrude002.faces.capStart001,
        region002.tags.circle1
      ]
    }
  ],
  radius = .5,
)
pattern001 = patternCircular3d(
  extrude001[0],
  instances = 3,
  axis = Z,
  center = [20, 0, 0],
)`

it.each([
  { command: 'Fillet', copies: [2], occurrence: 0 },
  { command: 'Fillet', copies: [1, 2], occurrence: 1 },
  { command: 'Chamfer', copies: [1], occurrence: 1 },
  { command: 'Chamfer', copies: [1, 2], occurrence: 0 },
] as const)(
  '$command on pattern copies $copies survives removal of an upstream fillet',
  async ({ command, copies, occurrence }) => {
    const backend = await openBackend(
      createTestSettings(),
      new AbortController().signal
    )
    const view = await openMachineTestView('local', patternedWall, { backend })
    try {
      const { model, rust, actor } = view.owner
      const wasmInstance = await model.wasmInstancePromise
      const scene = await exportScene(view)
      const brep =
        scene.userData.gltfExtensions!.KITTYCAD_boundary_representation!
      const pattern = [...model.artifactGraph.values()].find(
        (a) => a.type === 'pattern'
      )
      assert(pattern)
      expect(pattern.copyIds).toHaveLength(2)
      const graphSelections = []
      const pickedEdges = new Set<number>()
      for (const copy of copies) {
        const body = pattern.copyIds[copy - 1]
        for (const { index, uuid } of getBodyEdges(scene)) {
          if (!uuid || !pattern.copyEdgeIds.includes(uuid)) continue
          const edge = brep.edges[index]
          const curve = brep.curves3D[edge.curve[0]]
          if (curve.type !== 'line' || Math.abs(curve.line.direction[1]) < 0.99)
            continue
          const { selection } = await pickEntity(view, uuid)
          if (selection.engineTopologyFallback?.parentId !== body) continue
          assert(selection.entityRef?.type === 'edge')
          if ((selection.entityRef.index ?? 0) !== occurrence) continue
          pickedEdges.add(index)
          graphSelections.push(selection)
          break
        }
      }
      expect(graphSelections).toHaveLength(copies.length)
      const radius = await getKclCommandValue('0.1mm', wasmInstance, rust)
      const revision = view.native.executionRevision.peek()
      const selection = { graphSelections, otherSelections: [] }
      if (command === 'Fillet')
        actor.send({ type: command, data: { selection, radius } })
      else actor.send({ type: command, data: { selection, length: radius } })
      await vi.waitFor(
        () =>
          expect(view.native.executionRevision.peek()).toBeGreaterThan(
            revision
          ),
        { timeout: 5000 }
      )
      expect(view.native.failed.peek()).toBe(false)
      const edited = await exportScene(view)
      const after =
        edited.userData.gltfExtensions!.KITTYCAD_boundary_representation!
      const generated = model.code
        .slice(model.code.indexOf('pattern001 ='))
        .replace(/\s/g, '')
      expect(generated).not.toMatch(/edgeId\(|faceId\(|tags=/)
      expect(
        generated.split(
          'sideFaces=[extrude002.faces.capStart001,region001.tags.circle1]'
        )
      ).toHaveLength(copies.length + 1)
      // The two vertical edges share the same pair of faces. Checking just
      // the face count would miss a cut on the opposite edge.
      function expectSelectedEdgesCut(result: typeof after) {
        for (const [index, edge] of brep.edges.entries()) {
          const curve = brep.curves3D[edge.curve[0]]
          if (
            edge.closed ||
            curve.type !== 'line' ||
            Math.abs(curve.line.direction[1]) < 0.99
          )
            continue
          const point = new Vector3(...brep.vertices[edge.start])
          const retained = result.vertices.some(
            (v) => point.distanceTo(new Vector3(...v)) < 1e-8
          )
          expect(retained).toBe(!pickedEdges.has(index))
        }
      }
      expectSelectedEdgesCut(after)
      expect(after.shells).toHaveLength(3)
      for (const [i, shell] of brep.shells.entries()) {
        const picked = copies.some((copy) => copy === i)
        expect(
          generated.includes(
            `${command.toLowerCase()}(pattern001[${i}],edges=[{sideFaces=[`
          )
        ).toBe(picked)
        expect(after.shells[i].faces).toHaveLength(
          shell.faces.length + (picked ? 1 : 0)
        )
      }
      // Removing the upstream fillet moves the circular wall from face 2
      // to face 1. Replay the generated code without repicking anything.
      const changed = model.code.replace(
        /fillet001 = [\s\S]*?pattern001 =/,
        'pattern001 ='
      )
      await view.native.execute({
        src: '/main.kcl',
        files: new Map([['/main.kcl', new TextEncoder().encode(changed)]]),
      })
      expect(view.native.failed.peek()).toBe(false)
      const replay = (await exportScene(view)).userData.gltfExtensions!
        .KITTYCAD_boundary_representation!
      for (const [i, shell] of after.shells.entries()) {
        expect(replay.shells[i].faces.length).toBe(shell.faces.length - 1)
      }
      expectSelectedEdgesCut(replay)
    } finally {
      await view.dispose()
    }
  },
  20000
)

it('tags an unnamed cap for a rim on linear pattern copies', async () => {
  const backend = await openBackend(
    createTestSettings(),
    new AbortController().signal
  )
  const view = await openMachineTestView(
    'local',
    `@settings(defaultLengthUnit = mm, kclVersion = 3.0)
profile = sketch(on = XY) {
  rim = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
disk = region(segments = [profile.rim])
posts = extrude([disk], length = 4mm)
row = patternLinear3d(posts[0], instances = 2, distance = 6mm, axis = X)`,
    { backend }
  )
  try {
    const { model, actor, rust } = view.owner
    const scene = await exportScene(view)
    const pattern = [...model.artifactGraph.values()].find(
      (a) => a.type === 'pattern'
    )
    assert(pattern)
    const rim = getBodyEdges(scene).find(
      ({ uuid }) => uuid && pattern.copyEdgeIds.includes(uuid)
    )
    assert(rim?.uuid)
    const { selection } = await pickEntity(view, rim.uuid)
    const radius = await getKclCommandValue(
      '0.2mm',
      await model.wasmInstancePromise,
      rust
    )
    const revision = view.native.executionRevision.peek()
    actor.send({
      type: 'Fillet',
      data: {
        selection: { graphSelections: [selection], otherSelections: [] },
        radius,
      },
    })
    await vi.waitFor(
      () =>
        expect(view.native.executionRevision.peek()).toBeGreaterThan(revision),
      { timeout: 5000 }
    )
    expect(view.native.failed.peek()).toBe(false)
    const code = model.code.replace(/\s/g, '')
    expect(code).toContain('fillet(row[1],edges=')
    expect(code).toContain('disk.tags.rim')
    expect(code).toMatch(/\.faces\.cap(Start|End)/)
    expect(code).not.toContain('faceId(')
    const brep = (await exportScene(view)).userData.gltfExtensions!
      .KITTYCAD_boundary_representation!
    expect(brep.shells.map((shell) => shell.faces.length)).toEqual([3, 4])
  } finally {
    await view.dispose()
  }
}, 15000)

function boxProfile(anonymous = false) {
  return `@settings(defaultLengthUnit = mm, kclVersion = 3.0)
outline = sketch(on = XY) {
  bottom = line(start = [0, 0], end = [4, 0])
  ${anonymous ? '' : 'right = '}line(start = [4, 0], end = [4, 4])
  top = line(start = [4, 4], end = [0, 4])
  left = line(start = [0, 4], end = [0, 0])
}
hidden = hide(outline)
base = region(segments = [outline.bottom])`
}

function clipCorner(code: string) {
  return code
    .replace(
      'line(start = [4, 0], end = [4, 4])',
      'line(start = [4, 0], end = [4, 3])'
    )
    .replace(
      'top = line(start = [4, 4]',
      'corner = line(start = [4, 3], end = [3, 4])\n  top = line(start = [3, 4]'
    )
}

it.each(['wall', 'cap', 'rotated wall'])(
  'keeps a pattern sketch on the picked %s after clipping a corner',
  async (side) => {
    const rotated = side === 'rotated wall'
    const backend = await openBackend(
      createTestSettings(),
      new AbortController().signal
    )
    const code = `${boxProfile(rotated)}
block = extrude(base, length = 3mm)
row = ${rotated ? 'patternCircular3d(block, instances = 2, axis = Z, center = [10, 0, 0])' : 'patternLinear3d(block, instances = 3, distance = 10mm, axis = X)'}`
    const view = await openMachineTestView('local', code, { backend })
    try {
      const { model, actor } = view.owner
      expect(
        view.native.failed.peek(),
        JSON.stringify(view.native.state.peek().issues)
      ).toBe(false)
      const ray = rotated
        ? new Raycaster(new Vector3(0.01, 0.002, 0.002), new Vector3(1, 0, 0))
        : side === 'wall'
          ? new Raycaster(
              new Vector3(0.03, 0.002, -0.002),
              new Vector3(-1, 0, 0)
            )
          : new Raycaster(new Vector3(0.022, 1, -0.002), new Vector3(0, -1, 0))
      const { event, entity_id, selection } = await pickFace(
        view,
        await exportScene(view),
        ray
      )
      actor.send(event)
      const target = getSelectedSketchTarget(
        actor.getSnapshot().context.selectionRanges
      )
      expect(target?.id).toBe(entity_id)
      actor.send({
        type: 'Enter sketch',
        data: { forceNewSketch: true, keepDefaultPlaneVisibility: true },
      })
      selectSketchPlane(target?.id, model)
      await vi.waitFor(
        () => expect(actor.getSnapshot().matches('sketchSolveMode')).toBe(true),
        { timeout: 4000 }
      )
      const center = view.scene.sceneInfra.camControls.target
      if (side === 'cap') expect(center.z).toBeCloseTo(3, 4)
      else expect(center.x).toBeCloseTo(rotated ? 16 : 24, 4)
      expect(model.code).not.toContain('faceId(')
      if (rotated)
        expect(model.code).toMatch(
          /faceOf\(row\[1\], face = base\.tags\.line\d+\)/
        )
      else
        expect(model.code).toContain(
          'face001 = faceOf(row[2], face = ' +
            (side === 'wall' ? 'base.tags.right' : 'block.faces.capEnd001') +
            ')'
        )
      expect(model.code).toContain('sketch001 = sketch(on = face001)')
      const changed = clipCorner(model.code)
      await view.native.execute({
        src: '/main.kcl',
        files: new Map([['/main.kcl', new TextEncoder().encode(changed)]]),
      })
      expect(
        view.native.failed.peek(),
        JSON.stringify(view.native.state.peek().issues)
      ).toBe(false)
      const replay = await exportScene(view)
      const picked = await pickFace(view, replay, ray)
      const support = view.native.state.peek().variables.face001
      expect(
        replay.userData.gltfExtensions!.KITTYCAD_boundary_representation!
          .shells[0].faces
      ).toHaveLength(7)
      assert(support?.type === 'Face')
      expect(support.value.id).toBe(picked.entity_id)
      expect(picked.selection.engineTopologyFallback?.primitiveIndex).not.toBe(
        selection.engineTopologyFallback?.primitiveIndex
      )
    } finally {
      await view.dispose()
    }
  },
  15000
)

it.each([
  { name: 'boss', rotated: false, distance: 2 },
  { name: 'hole', rotated: false, distance: -5 },
  { name: 'boss', rotated: true, distance: 2 },
  { name: 'hole', rotated: true, distance: -5 },
])(
  'merges a pattern feature ($name, rotated $rotated) only into its picked copy',
  async ({ rotated, distance }) => {
    const backend = await openBackend(
      createTestSettings(),
      new AbortController().signal
    )
    const code = `${boxProfile()}
block = extrude(base, length = 3mm, tagEnd = $lid)
row = ${rotated ? 'patternCircular3d(block, instances = 4, axis = Z, center = [10, 0, 0])' : 'patternLinear3d(block, instances = 3, distance = 10mm, axis = X)'}
support = ${rotated ? 'faceOf(row[2], face = base.tags.right)' : 'faceOf(row[1], face = block.faces.lid)'}
detail = sketch(on = support) {
  rim = circle(center = ${rotated ? '[2, 1.5]' : '[12, 2]'}, start = ${rotated ? '[2.5, 1.5]' : '[12.5, 2]'})
}`
    const view = await openMachineTestView('local', code, { backend })
    try {
      const { model, rust, actor } = view.owner
      const initial = await exportScene(view)
      const regions = initial.userData.KITTYCAD!.regions!
      expect(regions).toHaveLength(1)
      const wasmInstance = await model.wasmInstancePromise
      const pick = await getEventForQueryEntityTypeWithPoint(
        { reference: { type: 'region', region_id: regions[0].regionId! } },
        {
          engineCommandManager: backend.manager,
          kclManager: model,
          rustContext: rust,
          wasmInstance,
        }
      )
      assert(
        pick?.type === 'Set selection' &&
          pick.data.selectionType === 'engineRegionSelection'
      )
      const revision = view.native.executionRevision.peek()
      const length = await getKclCommandValue(
        distance + 'mm',
        wasmInstance,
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
      await vi.waitFor(
        () =>
          expect(view.native.executionRevision.peek()).toBeGreaterThan(
            revision
          ),
        { timeout: 4000 }
      )
      expect(
        view.native.failed.peek(),
        JSON.stringify(view.native.state.peek().issues)
      ).toBe(false)
      expect(model.code).toContain('region(segments = [detail.rim])')
      expect(model.code).not.toContain('faceId(')
      // Probe the same point in each instance's local frame. The chosen
      // copy gains a 2 mm boss or a clear opening. All siblings stay flush.
      function checkFeature(scene: KITTYCAD_GLTF) {
        const count = rotated ? 4 : 3
        const selected = rotated ? 2 : 1
        const brep =
          scene.userData.gltfExtensions!.KITTYCAD_boundary_representation!
        expect(brep.shells).toHaveLength(count)
        for (let i = 0; i < count; i++) {
          const angle = (i * Math.PI) / 2
          const normal = rotated
            ? new Vector3(Math.cos(angle), 0, -Math.sin(angle))
            : new Vector3(0, 1, 0)
          const center = rotated
            ? new Vector3(4 - 10, 1.5, -2)
                .applyAxisAngle(new Vector3(0, 1, 0), angle)
                .add(new Vector3(10, 0, 0))
            : new Vector3(2 + 10 * i, 3, -2)
          const ray = new Raycaster(
            center.addScaledVector(normal, 3).multiplyScalar(0.001),
            normal.negate(),
            0,
            0.008
          )
          const hits = ray.intersectObject(scene.scene, true)
          if (i === selected && distance < 0) expect(hits).toHaveLength(0)
          else
            expect(hits[0]?.distance * 1000).toBeCloseTo(
              i === selected ? 1 : 3,
              4
            )
        }
      }
      checkFeature(await exportScene(view))
      const followUp =
        model.code +
        `
nextSupport = faceOf(extrude001, face = base.tags.right)
nextPlane = planeOf(extrude001, face = base.tags.right)
`
      const changed = clipCorner(followUp)
      await view.native.execute({
        src: '/main.kcl',
        files: new Map([['/main.kcl', new TextEncoder().encode(changed)]]),
      })
      expect(
        view.native.failed.peek(),
        JSON.stringify(view.native.state.peek().issues)
      ).toBe(false)
      const replay = await exportScene(view)
      checkFeature(replay)
      const { nextSupport, extrude001, nextPlane } =
        view.native.state.peek().variables
      assert(nextPlane?.type === 'Plane')
      expect(nextPlane.value.origin.x).toBeCloseTo(rotated ? 16 : 14)
      assert(nextSupport?.type === 'Face' && extrude001?.type === 'Solid')
      const { selection } = await pickEntity(view, nextSupport.value.id)
      expect(selection.engineTopologyFallback?.parentId).toBe(
        extrude001.value.id
      )
      const brep =
        replay.userData.gltfExtensions!.KITTYCAD_boundary_representation!
      const rims = getBodyEdges(replay).filter(
        ({ index }) => brep.edges[index].closed
      )
      expect(rims).toHaveLength(2)
      for (const { uuid } of rims) {
        assert(uuid)
        const rim = await pickEntity(view, uuid)
        expect(rim.selection.engineTopologyFallback?.parentId).toBe(
          extrude001.value.id
        )
      }
    } finally {
      await view.dispose()
    }
  },
  15000
)
