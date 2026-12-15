import { previewKcl } from '@src/lib/openCascade/preview'
import { zookeeperCommandsFacet } from '@src/lib/zookeeper/registry/contract'
import {
  sharedCircles,
  splitCircles,
} from '@src/lib/openCascade/sketchFixtures'
import '@src/lib/projectSession/next/testFeature'
import { isModelingResponse } from '@src/lib/kcSdkGuards'
import type { ModelingCmd } from '@kittycad/lib'
import { getSegmentArtifactForEdgeCut } from '@src/lang/std/artifactGraph'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { provide, Registry } from 'plankton'
import init from 'replicad-opencascadejs'
import { act } from '@testing-library/react'
import { beforeAll, expect, it, vi } from 'vitest'
import { loadAndInitialiseWasmInstance } from '@src/lang/wasmUtilsNode'
import editorsExtension from '@src/lib/editors/registry'
import { editorsService } from '@src/lib/editors/registry/contract'
import { requireSuccess } from '@src/lib/editors/testViews'
import executorsExtension from '@src/lib/executors/registry'
import {
  executorCapabilityFacet,
  executorsService,
} from '@src/lib/executors/registry/contract'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import { kclEditorsExtension } from '@src/lib/kcl/registry'
import { waitForProjectShellSettled } from '@src/lib/projectSession/next/feature'
import openCascade from '@src/lib/openCascade/registry'
import { settingsService } from '@src/registry/contracts/settings'
import { provideWasmPromise } from '@src/registry/contracts/wasm'

import { createRegionMeshes } from '@src/clientSideScene/localRenderer/sketchRegions'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { getBodyEdges } from '@src/clientSideScene/localRenderer/EdgeRenderer'
import { sampleEdge } from '@src/clientSideScene/localRenderer/sampleEdge'
import { entityReferenceKey } from '@src/lib/kcl/scene/entityReference'
import {
  DoubleSide,
  Mesh,
  MeshStandardMaterial,
  Vector3,
  Raycaster,
} from 'three'
import { assignFaceUuids } from '@src/clientSideScene/localRenderer/LocalRenderer'
import type { KITTYCAD_GLTF } from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'
import { loadOpenCascade } from '@src/lib/openCascade/load'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import { createKclRuntime } from '@src/lib/kcl/execution/runtime'
import { createOcctEngine } from '@src/lib/openCascade/engine'
import { executeWithOpenCascade } from '@src/lib/openCascade/execute'

type Result = Exclude<Awaited<ReturnType<typeof executeWithOpenCascade>>, Error>
async function expectSolid(result: Result, model: string, height: number) {
  const gltf = (await new GLTFLoader().parseAsync(
    result.glb.buffer,
    ''
  )) as KITTYCAD_GLTF
  const brep = gltf.userData.gltfExtensions!.KITTYCAD_boundary_representation!
  // The cylinder fixture hides its source sketch; the box leaves it visible alongside the solid.
  expect(gltf.userData.KITTYCAD?.sketches).toHaveLength(model === 'box' ? 4 : 0)
  expect(createRegionMeshes(gltf, result.state.artifactGraph)).toHaveLength(
    model === 'box' ? 1 : 0
  )
  const bodyEdges = getBodyEdges(gltf)
  expect(bodyEdges.length).toBe(model === 'box' ? 12 : 2)
  expect(
    new Set(
      bodyEdges.flatMap(({ index }) => {
        const e = brep.edges[index]
        return e.closed ? [] : [e.start, e.end]
      })
    ).size
  ).toBe(model === 'box' ? 8 : 0)
  const heights = new Set<number>()
  for (const { index, uuid } of bodyEdges) {
    const edge = brep.edges[index]
    const uses = brep.faces.flatMap((face) =>
      face.loops.flatMap(([loop]) =>
        brep.loops[loop].edges
          .filter(([e]) => e === index)
          .map(([, direction]) => ({
            face: face.extras.KITTYCAD.uuid,
            direction,
          }))
      )
    )
    expect(uses.map((use) => use.direction).sort()).toEqual([-1, 1])
    const faces = uses.map((use) => use.face)
    expect(new Set(faces).size).toBe(2)
    const ref = result.references.get(uuid!)!
    expect(ref.type === 'edge' && ref.side_faces?.toSorted()).toEqual(
      faces.toSorted()
    )
    expect(result.edgeIds.get(entityReferenceKey(ref)!)).toBe(uuid)
    const artifact = result.state.artifactGraph.get(uuid!)
    expect(['segment', 'sweepEdge']).toContain(artifact?.type)
    if (artifact?.type === 'segment' || artifact?.type === 'sweepEdge') {
      expect(artifact.commonSurfaceIds?.toSorted()).toEqual(faces.toSorted())
    }
    const curve = brep.curves3D[edge.curve[0]]
    const points = sampleEdge(edge, curve, brep.vertices)
    if (points instanceof Error) throw points
    if (model === 'box') {
      expect(curve.type).toBe('line')
      expect(points.length).toBe(2)
      const [a, b] = points
      const length = a.distanceTo(b) * 1000
      expect(length).toBeCloseTo(Math.abs(a.y - b.y) > 0.001 ? height : 10)
    } else {
      expect(edge.closed).toBe(true)
      expect(curve.type).toBe('circle')
      expect(points.length).toBeGreaterThan(8)
      expect(points[0].distanceTo(points.at(-1)!)).toBeLessThan(1e-8)
      for (const p of points) {
        expect(Math.hypot(p.x, p.z) * 1000).toBeCloseTo(5)
        expect(p.y).toBeCloseTo(points[0].y, 8)
      }
      heights.add(Math.round(points[0].y * 1e6) / 1000)
    }
  }
  if (model === 'cylinder') expect(heights).toEqual(new Set([0, height]))
  const planes = assignFaceUuids(gltf)
  const ids = new Set<string>()
  let volume = 0
  gltf.scene.traverse((face) => {
    if (!(face instanceof Mesh)) return
    ids.add(face.userData.faceUuid)
    const artifact = result.state.artifactGraph.get(face.userData.faceUuid)
    const geom = face.geometry
    const point = (index: number) =>
      new Vector3()
        .fromBufferAttribute(geom.attributes.position, geom.index!.getX(index))
        .multiplyScalar(1000)
    for (let i = 0; i < geom.index!.count; i += 3) {
      const a = point(i),
        b = point(i + 1),
        c = point(i + 2)
      expect(Math.min(Math.abs(a.y), Math.abs(a.y - height))).toBeLessThan(
        0.001
      )
      if (model === 'box') {
        expect(Math.abs(a.x)).toBeCloseTo(5)
        expect(Math.abs(a.z)).toBeCloseTo(5)
      } else expect(Math.hypot(a.x, a.z)).toBeCloseTo(5)
      const normal = new Vector3().fromBufferAttribute(
        geom.attributes.normal,
        geom.index!.getX(i)
      )
      expect(artifact?.type).toBe(Math.abs(normal.y) > 0.99 ? 'cap' : 'wall')
      expect(
        normal.dot(b.clone().sub(a).cross(c.clone().sub(a)).normalize())
      ).toBeGreaterThan(0.95)
      volume += a.dot(b.cross(c)) / 6
    }
  })
  expect(ids.size).toBe(model === 'box' ? 6 : 3)
  expect(planes.size).toBe(model === 'box' ? 6 : 2)
  expect(Math.abs(volume / result.volume! - 1)).toBeLessThan(0.005)
}

const corpus = process.env.KCL_CORPUS
const require = createRequire(import.meta.url)
// Vitest loads the same OCCT module from disk that Vite serves as a WASM asset.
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
it.each([
  [10, 4],
  [4, 10],
])(
  'picks the ring and disk separately with circle radii %i then %i',
  async (first, second) => {
    const src = '/main.kcl'
    const code = `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  circle(center = [0mm, 0mm], start = [${first}mm, 0mm])
  circle(center = [0mm, 0mm], start = [${second}mm, 0mm])
}`
    const result = await executeWithOpenCascade(
      { src, files: new Map([[src, new TextEncoder().encode(code)]]) },
      loadAndInitialiseWasmInstance(
        'rust/kcl-wasm-lib/pkg/kcl_wasm_lib_bg.wasm'
      ),
      await loadOpenCascade(),
      jsAppSettings(createTestSettings().current.peek()),
      new AbortController().signal
    )
    if (result instanceof Error) throw result
    const gltf = (await new GLTFLoader().parseAsync(
      result.glb.buffer,
      ''
    )) as KITTYCAD_GLTF
    const regions = gltf.userData.KITTYCAD!.regions!
    expect(regions).toHaveLength(2)
    const ring = regions.find((r) => r.holeLoops?.length === 1)!
    const disk = regions.find((r) => !r.holeLoops?.length)!
    expect(ring.holeLoops).toEqual([disk.outerLoop])
    expect(ring.regionId).not.toBe(disk.regionId)
    const meshes = createRegionMeshes(gltf, result.state.artifactGraph)
    const pick = (x: number) =>
      new Raycaster(new Vector3(x / 1000, 1, 0.0003), new Vector3(0, -1, 0))
        .intersectObjects(meshes)
        .map((hit) => hit.object.userData.faceUuid)
    expect(pick(7)).toEqual([ring.regionId])
    expect(pick(1)).toEqual([disk.regionId])
    expect(pick(12)).toEqual([])
    for (const region of [ring, disk])
      expect(result.references.get(region.regionId!)).toMatchObject({
        type: 'region',
        region_id: region.regionId,
      })
  }
)
it.skipIf(!corpus).each([
  { model: 'box', area: 100, parameter: 'height' },
  { model: 'cylinder', area: Math.PI * 25, parameter: 'length' },
])(
  'exports selectable solids and finished sketches from the corpus $model',
  async ({ model, area, parameter }) => {
    const registry = new Registry()
    try {
      const wasm = loadAndInitialiseWasmInstance(
        'rust/kcl-wasm-lib/pkg/kcl_wasm_lib_bg.wasm'
      )
      const settings = createTestSettings()
      await registry.configure([
        kclEditorsExtension,
        editorsExtension,
        executorsExtension,
        openCascade,
        provide(settingsService, settings),
        provideWasmPromise(() => wasm),
      ])
      const settle = () =>
        waitForProjectShellSettled(registry, new AbortController().signal)
      await settle()
      expect(
        registry
          .get(executorCapabilityFacet)
          .some((c) => c.id === 'kcl.openCascade.volume')
      ).toBe(false)
      settings.current.peek().modeling.kclEngine.user = 'opencascade'
      await settle()
      const capability = registry
        .get(executorCapabilityFacet)
        .find((c) => c.id === 'kcl.openCascade.volume')!
      const src = path.join(
        corpus!,
        'corpus/modeling-app-samples',
        model,
        'main.kcl'
      )
      const contents = await readFile(src, 'utf8')
      const editor = requireSuccess(
        registry.required(editorsService).openEditor(src, contents)
      )
      const lease = requireSuccess(
        registry.required(executorsService).acquireExecutor(editor, capability)
      )
      try {
        for (const [expression, height] of [
          ['10', 10],
          ['1in', 25.4],
        ] as const) {
          const text = contents.replace(
            `${parameter} = 10`,
            `${parameter} = ${expression}`
          )
          await act(async () => {
            editor.dispatch({
              changes: { from: 0, to: editor.state.doc.length, insert: text },
            })
            await lease.executor.run(capability)
          })
          const result = lease.executor.result(capability).value
          expect(result.error).toBeUndefined()
          await expectSolid(result.data as Result, model, height)
          expect(result.data?.volume).toBeCloseTo(area * height, 7)
        }
        const sketchBlock = contents.slice(
          0,
          contents.indexOf('}', contents.indexOf('sketch(on')) + 1
        )
        const regionCall = contents
          .split('\n')
          .find((line) => line.includes('= region('))!
        const executeSketch = async (code: string) => {
          await act(async () => {
            editor.dispatch({
              changes: { from: 0, to: editor.state.doc.length, insert: code },
            })
            await lease.executor.run(capability)
          })
          const { error } = lease.executor.result(capability).value
          if (error) throw error
          return lease.executor.result(capability).value.data as Result
        }
        for (const code of [sketchBlock, sketchBlock + '\n' + regionCall]) {
          const data = await executeSketch(code)
          expect(data.volume).toBeUndefined()
          const gltf = (await new GLTFLoader().parseAsync(
            data.glb.buffer,
            ''
          )) as KITTYCAD_GLTF
          expect(getBodyEdges(gltf)).toHaveLength(0)
          const metadata = gltf.userData.KITTYCAD!
          expect(metadata.sketches).toHaveLength(model === 'box' ? 4 : 1)
          for (const segment of metadata.sketches!)
            expect(data.state.artifactGraph.get(segment.segmentId!)?.type).toBe(
              'segment'
            )
          expect(metadata.regions).toHaveLength(1)
          const [region] = metadata.regions!
          const meshes = createRegionMeshes(gltf, data.state.artifactGraph)
          expect(meshes).toHaveLength(1)
          const mesh = meshes[0]
          expect(data.references.get(mesh.userData.faceUuid)).toMatchObject({
            type: 'region',
            region_id: region.regionId,
            topology_fallback: { parent_id: region.sketchId },
          })
          if (code !== sketchBlock)
            expect(data.state.artifactGraph.get(region.regionId!)?.type).toBe(
              'path'
            )
          const pos = mesh.geometry.attributes.position
          const index = mesh.geometry.index!
          let squareMeters = 0
          for (let i = 0; i < index.count; i += 3) {
            const [a, b, c] = [0, 1, 2].map((j) =>
              new Vector3().fromBufferAttribute(pos, index.getX(i + j))
            )
            squareMeters += b.sub(a).cross(c.sub(a)).length() / 2
          }
          expect(Math.abs((squareMeters * 1e6) / area - 1)).toBeLessThan(0.005)
        }
        const openSketch =
          '@settings(kclVersion = 3.0)\nprofile = sketch(on = XZ) { line(start = [0mm, 0mm], end = [10mm, 5mm]) }'
        for (const [program, expectedSegments] of [
          [openSketch, 1],
          [openSketch + '\nhide(profile)', 0],
        ] as const) {
          const data = await executeSketch(program)
          const gltf = (await new GLTFLoader().parseAsync(
            data.glb.buffer,
            ''
          )) as KITTYCAD_GLTF
          expect(gltf.userData.KITTYCAD?.sketches).toHaveLength(
            expectedSegments
          )
          expect(
            createRegionMeshes(gltf, data.state.artifactGraph)
          ).toHaveLength(0)
        }
        editor.dispatch({
          changes: {
            from: 0,
            to: editor.state.doc.length,
            insert: 'answer = 42',
          },
        })
        await lease.executor.run(capability)
        expect(lease.executor.result(capability).value.error?.message).toMatch(
          /No supported solid/
        )
      } finally {
        lease.release()
      }
      settings.current.peek().modeling.kclEngine.user = 'zoo'
      await settle()
      expect(registry.get(executorCapabilityFacet)).not.toContain(capability)
    } finally {
      await registry.dispose()
    }
  },
  30000
)

async function modelGeometry(
  code: string,
  imports = new Map<string, Uint8Array>()
) {
  const src = '/main.kcl'
  const result = await executeWithOpenCascade(
    {
      src,
      files: new Map([...imports, [src, new TextEncoder().encode(code)]]),
    },
    loadAndInitialiseWasmInstance('rust/kcl-wasm-lib/pkg/kcl_wasm_lib_bg.wasm'),
    await loadOpenCascade(),
    jsAppSettings(createTestSettings().current.peek()),
    new AbortController().signal
  )
  if (result instanceof Error) throw result
  const gltf = (await new GLTFLoader().parseAsync(
    result.glb.buffer,
    ''
  )) as KITTYCAD_GLTF
  assignFaceUuids(gltf)
  const faces: Mesh[] = []
  gltf.scene.traverse((o) => {
    if (o instanceof Mesh) faces.push(o)
  })
  for (const face of faces) {
    expect(face.geometry.index!.count).toBeGreaterThan(0)
    expect(result.references.get(face.userData.faceUuid)).toMatchObject({
      type: 'face',
    })
  }
  for (const { uuid } of getBodyEdges(gltf)) {
    const ref = result.references.get(uuid!)!
    expect(result.edgeIds.get(entityReferenceKey(ref)!)).toBe(uuid)
  }
  return { faces, gltf, ...result }
}

it.skipIf(!corpus).each([
  { model: 'sphere', volume: (4 * Math.PI * 125) / 3, faces: 1 },
  { model: 'cone', volume: (Math.PI * 250) / 3, faces: 2 },
])(
  'revolves the corpus $model around its sketch axis',
  async ({ model, volume, faces }) => {
    const code = await readFile(
      path.join(corpus!, 'corpus/modeling-app-samples', model, 'main.kcl'),
      'utf8'
    )
    const result = await modelGeometry(code)
    expect(result.volume).toBeCloseTo(volume)
    expect(result.faces).toHaveLength(faces)
  }
)

it.each([
  {
    name: 'surface extrusion',
    code: `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  seg = line(start = [0mm, 0mm], end = [10mm, 0mm])
}
sheet = extrude(profile.seg, length = 5mm, bodyType = SURFACE)`,
    volume: undefined,
    faceCount: 1,
  },
  {
    name: 'revolve',
    code: `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  c = circle(center = [10mm, 0mm], start = [12mm, 0mm])
}
r = region(segments = [profile.c])
body = revolve(r, axis = Y)`,
    volume: 80 * Math.PI ** 2,
    faceCount: 1,
  },
  {
    name: 'loft',
    code: `@settings(kclVersion = 3.0)

lower = sketch(on = XY) {
  edge = circle(start = [30mm, 0mm], center = [20mm, 0mm])
}
upper = sketch(on = offsetPlane(XY, offset = 20mm)) {
  edge = circle(start = [28mm, 0mm], center = [20mm, 0mm])
}
lowerRegion = region(segments = [lower.edge])
upperRegion = region(segments = [upper.edge])
lofted = loft([lowerRegion, upperRegion], tagStart = $startCap)`,
    volume: (Math.PI * 20 * 244) / 3,
    faceCount: 3,
  },
  {
    name: 'sweep',
    code: `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  c = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
r = region(segments = [profile.c])
spine = sketch(on = XZ) {
  seg = line(start = [0mm, 0mm], end = [0mm, 10mm])
}
body = sweep(r, path = [spine.seg])`,
    volume: 40 * Math.PI,
    faceCount: 3,
  },
  {
    name: 'sweep with a bore',
    code: `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  circle(center = [0mm, 0mm], start = [2mm, 0mm])
  circle(center = [0mm, 0mm], start = [1mm, 0mm])
}
r = region(point = [1.5mm, 0mm], sketch = profile)
spine = sketch(on = XZ) {
  seg = line(start = [0mm, 0mm], end = [0mm, 10mm])
}
body = sweep(r, path = [spine.seg])`,
    volume: 30 * Math.PI,
    faceCount: 4,
  },
  {
    name: 'surface revolve',
    code: `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  c = circle(center = [10mm, 0mm], start = [12mm, 0mm])
}
r = region(segments = [profile.c])
body = revolve(r, axis = Y, bodyType = SURFACE)`,
    volume: undefined,
    faceCount: 1,
  },
  {
    name: 'surface twist',
    code: `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  c = circle(center = [6mm, 0mm], start = [7mm, 0mm])
}
r = region(segments = [profile.c])
body = extrude(r, length = 10mm, twistAngle = -60deg, bodyType = SURFACE)`,
    volume: undefined,
    faceCount: 1,
  },
  {
    name: 'surface loft',
    code: `@settings(kclVersion = 3.0)

lower = sketch(on = XY) {
  edge = circle(start = [30mm, 0mm], center = [20mm, 0mm])
}
upper = sketch(on = offsetPlane(XY, offset = 20mm)) {
  edge = circle(start = [28mm, 0mm], center = [20mm, 0mm])
}
lowerRegion = region(segments = [lower.edge])
upperRegion = region(segments = [upper.edge])
lofted = loft([lowerRegion, upperRegion], bodyType = SURFACE)`,
    volume: undefined,
    faceCount: 1,
  },
  {
    name: 'surface sweep',
    code: `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  c = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
r = region(segments = [profile.c])
spine = sketch(on = XZ) {
  seg = line(start = [0mm, 0mm], end = [0mm, 10mm])
}
body = sweep(r, path = [spine.seg], bodyType = SURFACE)`,
    volume: undefined,
    faceCount: 1,
  },
])(
  'exports $name geometry through the Modeling GLB loader',
  async ({ code, volume, faceCount }) => {
    const result = await modelGeometry(code)
    expect(result.faces).toHaveLength(faceCount)
    if (volume === undefined) {
      expect(result.volume).toBeUndefined()
      for (const face of result.faces)
        expect(face.material).toMatchObject({ side: DoubleSide })
    } else expect(result.volume).toBeCloseTo(volume)
  }
)

it.skipIf(!corpus).each([
  { opening: 'END', rim: 2, floor: 1.5, side: 1 },
  { opening: 'START', rim: 0, floor: 0.5, side: -1 },
])(
  'picks the bench divider rim and pocket floor from the $opening cap',
  async ({ opening, rim, floor, side }) => {
    const code = await readFile(
      path.join(corpus!, 'corpus/modeling-app-samples/bench/main.kcl'),
      'utf8'
    )
    const result =
      await modelGeometry(`${code.split('dividerCenterLeftBase =')[0]}
hide(dividerProfile)
opened = shell(dividerCenterRightBase, thickness = dividerShellThickness, faces = [${opening}])`)
    const pick = (height: number) =>
      new Raycaster(
        new Vector3(side * 0.004, height / 1000, 0),
        new Vector3(-side, 0, 0)
      ).intersectObjects(result.faces)[0]
    const lip = pick(19)
    const bottom = pick(15)
    expect(lip.point.x * 1000).toBeCloseTo(rim)
    expect(bottom.point.x * 1000).toBeCloseTo(floor)
    expect(bottom.object.userData.faceUuid).not.toBe(
      lip.object.userData.faceUuid
    )
  }
)

it.skipIf(!corpus)(
  'keeps all four bracket fillets when inside and outside cuts balance in volume',
  async () => {
    const code = await readFile(
      path.join(
        corpus!,
        'corpus/modeling-app-sketch-v1-samples/focusrite-scarlett-mounting-bracket/main.kcl'
      ),
      'utf8'
    )
    const result = await modelGeometry(code.split('// Define the tab plane')[0])
    // Two inside rounds add exactly the material removed by the two outside rounds.
    const sectionArea = 152 * 4 + 2 * 49 * 4
    expect(result.volume).toBeCloseTo(sectionArea * 88)
    expectClosedTopology(result, 14, 36)
  }
)

it.skipIf(!corpus)(
  'revolves the shaft grommet and preserves the seven noncollapsed sketch edges',
  async () => {
    const code = await readFile(
      path.join(corpus!, 'corpus/modeling-app-samples/shaft-grommet/main.kcl'),
      'utf8'
    )
    const result = await modelGeometry(code)
    // The solved profile has a zero-length step between the two lower walls.
    const sleeve = (0.09 ** 2 - 0.06 ** 2) * 0.13
    const flange = (0.13 ** 2 - 0.06 ** 2) * 0.03
    expect(result.volume).toBeCloseTo(
      (sleeve + flange) * Math.PI * (330 / 360) * 25.4 ** 3
    )
    expectClosedTopology(result, 9, 21)
    const segments = result.gltf.userData.KITTYCAD!.sketches!
    expect(segments).toHaveLength(7)
    for (const { segmentId } of segments) {
      expect(result.state.artifactGraph.get(segmentId!)?.type).toBe('segment')
      expect(result.references.get(segmentId!)?.type).toBe('segment')
    }
  }
)

it.skipIf(!corpus)(
  'imports both dog house STEP fittings with selectable faces and edges',
  async () => {
    const directory = path.join(
      corpus!,
      'corpus/modeling-app-sketch-v1-samples/dog-house-great-dane'
    )
    const hinge = '1528A31_strap-hinge.stp'
    const latch = '1614A11_swinging-bar-latch.stp'
    const files = new Map<string, Uint8Array>([
      ['/' + hinge, await readFile(path.join(directory, hinge))],
      ['/' + latch, await readFile(path.join(directory, latch))],
    ])
    const result = await modelGeometry(
      `@settings(kclVersion = 3.0)
import "${hinge}" as hinge
import "${latch}" as latch
appearance(hinge, color = "#b0b0b0")
rotate(latch, axis = Z, angle = 90deg)`,
      files
    )
    expect(result.volume).toBeCloseTo(6471.4421 + 11769.6667)
    expect(result.faces).toHaveLength(70 + 63)
    expect(getBodyEdges(result.gltf).length).toBeGreaterThan(0)
  }
)

it('returns a failed STEP import to the waiting KCL program', async () => {
  const files = new Map([
    ['/broken.stp', new TextEncoder().encode('invalid STEP')],
  ])
  await expect(
    modelGeometry(
      `@settings(kclVersion = 3.0)
import "broken.stp" as fitting
appearance(fitting, color = "#b0b0b0")`,
      files
    )
  ).rejects.toThrow(/OpenCascade could not read the STEP file/)
})

function loftWithSidePocket(rise: number) {
  return `@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  back = line(start = [0mm, 0mm], end = [20mm, 0mm])
  line(start = [20mm, 0mm], end = [10mm, 12mm])
  line(start = [10mm, 12mm], end = [0mm, 0mm])
}
top = sketch(on = offsetPlane(XY, offset = 10mm)) {
  line(start = [2mm, 0mm], end = [18mm, ${rise}mm])
  line(start = [18mm, ${rise}mm], end = [10mm, 12mm])
  line(start = [10mm, 12mm], end = [2mm, 0mm])
}
lower = region(point = [10mm, 4mm], sketch = base)
upper = region(point = [10mm, 4mm], sketch = top)
shelf = loft([lower, upper])
detail = sketch(on = faceOf(shelf, face = lower.tags.back)) {
  rim = circle(center = [10mm, 5mm], start = [11mm, 5mm])
}
tool = extrude(region(segments = [detail.rim]), length = -2mm, method = NEW)
cut = subtract(shelf, tools = [tool])`
}

it('cuts a pocket into a planar spline wall of a loft', async () => {
  const result = await modelGeometry(loftWithSidePocket(0))
  expect(result.volume).toBeCloseTo(1080 - 2 * Math.PI)
  const [hit] = new Raycaster(
    new Vector3(0.01, 0.005, 0.005),
    new Vector3(0, 0, -1)
  ).intersectObjects(result.faces)
  expect(hit.point.z * 1000).toBeCloseTo(-2)
})

it('rejects the same sketch when the loft wall twists out of plane', async () => {
  await expect(modelGeometry(loftWithSidePocket(2))).rejects.toThrow(
    /non-planar surface|requires a planar face/
  )
})

it.skipIf(!corpus)(
  'chamfers both tangent chains of the rounded fence in one call',
  async () => {
    const directory = path.join(
      corpus!,
      'corpus/zoo-public-projects/52f58f94-2cf1-4a26-84f4-8e2ada7b1572'
    )
    const code = await readFile(path.join(directory, 'fence.kcl'), 'utf8')
    const result = await modelGeometry(
      code.split('beamGuideProfile =')[0],
      new Map([
        ['/config.kcl', await readFile(path.join(directory, 'config.kcl'))],
      ])
    )
    const area = 34 * 82 - (4 - Math.PI) * 5 ** 2
    const perimeter = 2 * (24 + 72) + 2 * Math.PI * 5
    // The parallel inset at depth d removes perimeter*d - pi*d^2 of area.
    const bevel = (perimeter * 0.5 ** 2) / 2 - (Math.PI * 0.5 ** 3) / 3
    expect(result.volume).toBeCloseTo(area * 58 - 2 * bevel)
    const ids = expectClosedTopology(result, 26, 56)
    const cuts = ids
      .map((id) => result.state.artifactGraph.get(id))
      .filter((a) => a?.type === 'edgeCut' && a.subType === 'chamfer')
    expect(cuts).toHaveLength(8)
  }
)

const boxEdge = 'getCommonEdge(faces = [footprintRegion.tags.line1, top])'
it.skipIf(!corpus).each([
  {
    operation: 'fillet',
    edit: `rounded = fillet(box, tags = ${boxEdge}, radius = 1mm)`,
    volume: 1000 - 10 * (1 - Math.PI / 4),
    faces: 7,
    edges: 15,
    cuts: 1,
  },
  {
    operation: 'chamfer',
    edit: `beveled = chamfer(box, tags = ${boxEdge}, length = 1mm)`,
    volume: 995,
    faces: 7,
    edges: 15,
    cuts: 1,
  },
  {
    operation: 'two-distance chamfer by edge ID',
    edit: `beveled = chamfer(box, tags = ${boxEdge}, length = 2mm, secondLength = 3mm)`,
    volume: 970,
    faces: 7,
    edges: 15,
    cuts: 1,
  },
  {
    operation: 'shell',
    edit: 'opened = shell(box, faces = [top], thickness = 1mm)',
    volume: 1000 - 8 * 8 * 9,
    faces: 11,
    edges: 24,
    cuts: 0,
  },
  {
    operation: 'fillet, chamfer and shell in sequence',
    edit: `rounded = fillet(box, tags = getCommonEdge(faces = [footprintRegion.tags.line1, footprintRegion.tags.line2]), radius = 1mm)
beveled = chamfer(rounded, tags = getCommonEdge(faces = [footprintRegion.tags.line3, footprintRegion.tags.line4]), length = 1mm)
opened = shell(beveled, faces = [top], thickness = 0.5mm)`,
    // The inner profile is inset 0.5 mm on each side, including the diagonal bevel.
    volume:
      10 * (100 - (1 - Math.PI / 4) - 0.5) -
      9.5 * (81 - 0.25 * (1 - Math.PI / 4) - 0.25),
    faces: 15,
    edges: 36,
    cuts: 2,
  },
])(
  'keeps the corpus box selectable after $operation',
  async ({ operation, edit, volume, faces, edges, cuts }) => {
    const box = await readFile(
      path.join(corpus!, 'corpus/modeling-app-samples/box/main.kcl'),
      'utf8'
    )
    const result = await modelGeometry(
      box.replace('length = height)', 'length = height, tagEnd = $top)') +
        '\n' +
        edit
    )
    expect(result.volume).toBeCloseTo(volume, 5)
    expect(result.faces).toHaveLength(faces)
    const graph = result.state.artifactGraph
    const faceIds = expectClosedTopology(result, faces, edges)
    const treatments = faceIds
      .map((id) => graph.get(id))
      .filter((a) => a?.type === 'edgeCut')
    expect(treatments).toHaveLength(cuts)
    for (const cut of treatments)
      expect(getSegmentArtifactForEdgeCut(cut, graph)?.type).toBe('segment')
    const hit =
      operation === 'shell' || cuts === 2
        ? new Raycaster(new Vector3(0, 0.005, 0), new Vector3(1, 0, 0))
        : new Raycaster(
            new Vector3(0, 0.011, 0.006),
            new Vector3(0, -1, -1).normalize()
          )
    const [pick] = hit.intersectObjects(result.faces)
    expect(result.references.get(pick.object.userData.faceUuid)).toMatchObject({
      type: 'face',
      topology_fallback: { parent_id: expect.any(String) },
    })
    if (operation === 'shell' || cuts === 2)
      expect(pick.distance * 1000).toBeCloseTo(cuts === 2 ? 4.5 : 4)
    else
      expect(graph.get(pick.object.userData.faceUuid)).toMatchObject({
        type: 'edgeCut',
        subType: operation === 'fillet' ? 'fillet' : 'chamfer',
      })
  }
)

// Embind exposes isDeleted on handles, but the generated OCCT declarations omit it.
function isDeleted(handle: object): boolean {
  if (!('isDeleted' in handle) || typeof handle.isDeleted !== 'function')
    throw new Error('Expected an Embind handle')
  return handle.isDeleted()
}

it.skipIf(!corpus)(
  'keeps the rendered box available for appended cuts and releases retired shapes',
  async () => {
    const box = (
      await readFile(
        path.join(corpus!, 'corpus/modeling-app-samples/box/main.kcl'),
        'utf8'
      )
    ).replace('length = height)', 'length = height, tagEnd = $top)')
    const engine = createOcctEngine(
      await loadOpenCascade(),
      new AbortController().signal
    )
    const settings = createTestSettings()
    const runtime = await createKclRuntime(
      loadAndInitialiseWasmInstance(
        'rust/kcl-wasm-lib/pkg/kcl_wasm_lib_bg.wasm'
      ),
      engine,
      () => jsAppSettings(settings.current.peek())
    )
    const src = '/main.kcl'
    const run = (code: string) =>
      runtime.execute({
        src,
        files: new Map([[src, new TextEncoder().encode(code)]]),
      })
    try {
      await run(box)
      const original = engine.visibleBodies[0][1].mesh.native
      const bottom = engine.visibleBodies[0][1].mesh.groups.find(
        (g) => g.info.cap === 'bottom'
      )!.info.face_id
      const cut =
        box + `\nrounded = fillet(box, tags = ${boxEdge}, radius = 1mm)`
      await run(cut)
      expect(engine.visibleBodies[0][1].volume).toBeCloseTo(990 + Math.PI * 2.5)
      expect(engine.visibleBodies[0][1].mesh.native.faces.has(bottom)).toBe(
        true
      )
      expect(isDeleted(original.shape)).toBe(true)
      const rounded = engine.visibleBodies[0][1].mesh.native
      await run(cut)
      expect(engine.visibleBodies[0][1].mesh.native).toBe(rounded)
      expect(isDeleted(rounded.shape)).toBe(false)
      engine.dispose()
      expect(isDeleted(rounded.shape)).toBe(true)
      for (const shape of [
        ...rounded.edges.values(),
        ...rounded.faces.values(),
      ])
        expect(isDeleted(shape)).toBe(true)
    } finally {
      await runtime.dispose()
      engine.dispose()
    }
  }
)
function expectClosedTopology(
  result: Awaited<ReturnType<typeof modelGeometry>>,
  faces: number,
  edges: number
) {
  const brep =
    result.gltf.userData.gltfExtensions!.KITTYCAD_boundary_representation!
  const drawn = getBodyEdges(result.gltf)
  expect(drawn).toHaveLength(edges)
  expect(new Set(drawn.map((e) => e.uuid)).size).toBe(edges)
  const faceIds = result.faces.map((face) => face.userData.faceUuid)
  expect(new Set(faceIds).size).toBe(faces)
  for (const { index, uuid } of drawn) {
    const edge = brep.edges[index]
    const points = sampleEdge(edge, brep.curves3D[edge.curve[0]], brep.vertices)
    if (points instanceof Error) throw points
    if (edge.closed) {
      expect(points[0].distanceTo(points.at(-1)!)).toBeLessThan(1e-8)
      expect(points.some((point) => point.distanceTo(points[0]) > 1e-8)).toBe(
        true
      )
    } else expect(points[0].distanceTo(points.at(-1)!)).toBeGreaterThan(0)
    const neighbors = brep.faces
      .filter((face) =>
        face.loops.some(([i]) => brep.loops[i].edges.some(([e]) => e === index))
      )
      .map((face) => face.extras.KITTYCAD.uuid)
    expect(neighbors).toHaveLength(2)
    const ref = result.references.get(uuid!)!
    expect(ref.type === 'edge' && ref.side_faces?.toSorted()).toEqual(
      neighbors.toSorted()
    )
  }
  return faceIds
}

// Extend a narrower cylinder through both box caps so all three operations change the silhouette or bore.
async function boxAndCylinder(diameter = 6, offset = -2) {
  const sample = (name: string) =>
    readFile(
      path.join(corpus!, 'corpus/modeling-app-samples', name, 'main.kcl'),
      'utf8'
    )
  const box = await sample('box')
  const cylinder = (await sample('cylinder'))
    .split('// Define parameters')[1]
    .replace('length = 10', 'cylHeight = 14')
    .replace('length = length', 'length = cylHeight')
    .replace('cylinderDiameter = 10', `cylinderDiameter = ${diameter}`)
    .replace('on = XY', `on = offsetPlane(XY, offset = ${offset}mm)`)
  return box + '\n' + cylinder + '\n'
}

it.skipIf(!corpus).each([
  {
    operation: 'union',
    expression: 'union([box, cylinder])',
    volume: 1000 + 36 * Math.PI,
    faces: 10,
    edges: 16,
    top: 12,
    rims: 4,
  },
  {
    operation: 'subtract',
    expression: 'subtract(box, tools = [cylinder])',
    volume: 1000 - 90 * Math.PI,
    faces: 7,
    edges: 14,
    top: undefined,
    rims: 2,
  },
  {
    operation: 'intersect',
    expression: 'intersect([box, cylinder])',
    volume: 90 * Math.PI,
    faces: 3,
    edges: 2,
    top: 10,
    rims: 2,
  },
])(
  'picks the resulting faces and circular rims after $operation',
  async ({ operation, expression, volume, faces, edges, top, rims }) => {
    const result = await modelGeometry(
      (await boxAndCylinder()) + 'out = ' + expression
    )
    expect(result.volume).toBeCloseTo(volume, 5)
    expectClosedTopology(result, faces, edges)
    const brep =
      result.gltf.userData.gltfExtensions!.KITTYCAD_boundary_representation!
    expect(brep.solids).toHaveLength(1)
    const circles = getBodyEdges(result.gltf)
      .map(({ index }) => brep.edges[index])
      .filter((e) => e.closed)
    expect(circles).toHaveLength(rims)
    for (const edge of circles) {
      const curve = brep.curves3D[edge.curve[0]]
      expect(curve).toMatchObject({
        type: 'circle',
        circle: { radius: expect.closeTo(0.003, 7) },
      })
    }
    const hits = new Raycaster(
      new Vector3(0.0001, 0.02, 0.0003),
      new Vector3(0, -1, 0)
    ).intersectObjects(result.faces)
    if (top === undefined) expect(hits).toHaveLength(0)
    else expect(hits[0].point.y * 1000).toBeCloseTo(top)
    const ray =
      operation === 'subtract'
        ? new Raycaster(new Vector3(0, 0.005, 0), new Vector3(1, 0, 0))
        : new Raycaster(
            new Vector3(0.01, operation === 'union' ? 0.011 : 0.005, 0),
            new Vector3(-1, 0, 0)
          )
    const [wall] = ray.intersectObjects(result.faces)
    expect(wall.point.x * 1000).toBeCloseTo(3, 2)
    const ref = result.references.get(wall.object.userData.faceUuid)
    expect(
      ref?.type === 'face' &&
        result.state.artifactGraph.get(ref.topology_fallback!.parent_id)
    ).toMatchObject({
      type: 'compositeSolid',
      subType: operation,
      consumed: false,
    })
  }
)

it.skipIf(!corpus).each([
  {
    name: 'independent box and cylinder',
    diameter: 6,
    offset: -2,
    edit: '',
    count: 2,
    faces: 9,
    edges: 14,
  },
  {
    name: 'disjoint union',
    diameter: 6,
    offset: 15,
    edit: 'out = union([box, cylinder])',
    count: 2,
    faces: 9,
    edges: 14,
  },
  {
    name: 'four corners left by a wide bore',
    diameter: 12,
    offset: -2,
    edit: 'out = subtract(box, tools = [cylinder])',
    count: 4,
    faces: 20,
    edges: 36,
  },
  {
    name: 'hidden box',
    diameter: 6,
    offset: -2,
    edit: 'hide(box)',
    count: 1,
    faces: 3,
    edges: 2,
  },
])(
  'keeps picking separate for $name',
  async ({ diameter, offset, edit, count, faces, edges }) => {
    const result = await modelGeometry(
      (await boxAndCylinder(diameter, offset)) + edit
    )
    expectClosedTopology(result, faces, edges)
    const parents = new Map<number, string>()
    for (const face of result.faces) {
      const { bodyMeshIndex, faceUuid } = face.userData
      const ref = result.references.get(faceUuid)
      if (ref?.type !== 'face' || !ref.topology_fallback)
        throw new Error('Missing parent body')
      const { parent_id } = ref.topology_fallback
      if (parents.has(bodyMeshIndex))
        expect(parents.get(bodyMeshIndex)).toBe(parent_id)
      parents.set(bodyMeshIndex, parent_id)
      if (edit.startsWith('out'))
        expect(result.state.artifactGraph.get(parent_id)).toMatchObject({
          type: 'compositeSolid',
          consumed: false,
        })
    }
    expect(parents.size).toBe(count)
    expect(new Set(parents.values()).size).toBe(count)
  }
)

it.skipIf(!corpus)(
  'removes both consumed solids from a disjoint intersection',
  async () => {
    const result = await modelGeometry(
      (await boxAndCylinder(6, 15)) + 'out = intersect([box, cylinder])'
    )
    expect(result.faces).toHaveLength(0)
    expect(getBodyEdges(result.gltf)).toHaveLength(0)
  }
)

it.skipIf(!corpus)(
  'colors a surviving solid alongside an empty intersection without restoring its inputs',
  async () => {
    const result = await modelGeometry(
      (await boxAndCylinder(6, 15)) +
        `survivor = clone(box)
empty = intersect([box, cylinder])
appearance([survivor, empty], color = "#00ff00")`
    )
    expectClosedTopology(result, 6, 12)
    expect(result.volume).toBeCloseTo(1000)
    for (const face of result.faces) {
      expect((face.material as MeshStandardMaterial).color.getHexString()).toBe(
        '00ff00'
      )
    }
  }
)

it.skipIf(!corpus)(
  'chamfers a surviving box edge after subtracting the cylinder',
  async () => {
    const code = (await boxAndCylinder()).replace(
      'length = height)',
      'length = height, tagEnd = $top)'
    )
    const result = await modelGeometry(
      code +
        `out = subtract(box, tools = [cylinder])
finished = chamfer(out[0], tags = ${boxEdge}, length = 1mm)`
    )
    expect(result.volume).toBeCloseTo(995 - 90 * Math.PI, 5)
    expectClosedTopology(result, 8, 17)
  }
)

const wallTag = 'footprintRegion.tags.line1'
it.skipIf(!corpus).each(
  [
    { option: 'secondLength = 3mm', second: 3 },
    { option: 'angle = 30deg', second: 2 / Math.sqrt(3) },
  ].flatMap(({ option, second }) => [
    { option, first: 'wall', sides: [wallTag, 'top'], wall: 2, cap: second },
    { option, first: 'cap', sides: ['top', wallTag], wall: second, cap: 2 },
  ])
)(
  'applies length to the $first of the corpus box when chamfering with $option',
  async ({ option, sides, wall, cap }) => {
    const box = await readFile(
      path.join(corpus!, 'corpus/modeling-app-samples/box/main.kcl'),
      'utf8'
    )
    const code =
      box.replace('length = height)', 'length = height, tagEnd = $top)') +
      `
beveled = chamfer(box, edges = [{ sideFaces = [${sides.join(', ')}] }], length = 2mm, ${option})`
    const result = await modelGeometry(code)
    expectClosedTopology(result, 7, 15)
    expect(result.volume).toBeCloseTo(1000 - 5 * wall * cap, 5)
    // In the Y-up GLB the cap is at y=10 mm and the front wall is at z=5 mm.
    const [hit] = new Raycaster(
      new Vector3(0, 0.012, 0.007),
      new Vector3(0, -1, -1).normalize()
    ).intersectObjects(result.faces)
    const faceId = hit.object.userData.faceUuid
    expect(result.state.artifactGraph.get(faceId)).toMatchObject({
      type: 'edgeCut',
      subType: 'chamfer',
    })
    const brep =
      result.gltf.userData.gltfExtensions!.KITTYCAD_boundary_representation!
    const setbacks = []
    for (const { index, uuid } of getBodyEdges(result.gltf)) {
      const ref = result.references.get(uuid!)!
      if (ref.type !== 'edge' || !ref.side_faces?.includes(faceId)) continue
      const edge = brep.edges[index]
      const points = sampleEdge(
        edge,
        brep.curves3D[edge.curve[0]],
        brep.vertices
      )
      if (points instanceof Error) throw points
      if (Math.abs(points[0].x - points[1].x) < 0.009) continue
      setbacks.push([10 - points[0].y * 1000, 5 - points[0].z * 1000])
    }
    expect(setbacks.sort(([a], [b]) => a - b)).toEqual([
      [expect.closeTo(0, 5), expect.closeTo(cap, 5)],
      [expect.closeTo(wall, 5), expect.closeTo(0, 5)],
    ])
  }
)

const nested = `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  inner = circle(center = [0mm, 0mm], start = [4mm, 0mm])
  outer = circle(center = [0mm, 0mm], start = [10mm, 0mm])
}`
it.each([
  ['point = [7mm, 0mm], sketch = profile', 84, 4],
  ['point = [4.00000001mm, 0mm], sketch = profile', 84, 4],
  ['point = [3.99999999mm, 0mm], sketch = profile', 16, 3],
  ['segments = [profile.outer]', 84, 4],
  ['point = [1mm, 0mm], sketch = profile', 16, 3],
] as const)(
  'extrudes the selected nested region with %s',
  async (selector, area, faces) => {
    const result = await modelGeometry(`${nested}
body = extrude(region(${selector}), length = 5mm)`)
    expect(result.volume).toBeCloseTo(area * Math.PI * 5)
    expectClosedTopology(result, faces, faces === 4 ? 4 : 2)
  }
)
it.each([4, 12])(
  'rejects a query on a boundary or outside the sketch at x = %i',
  async (x) => {
    await expect(
      modelGeometry(`${nested}
body = extrude(region(point = [${x}mm, 0mm], sketch = profile), length = 5mm)`)
    ).rejects.toThrow(/strictly inside/)
  }
)
it('scales a circular sketch in XZ using the world X and Z factors', async () => {
  const result = await modelGeometry(`@settings(kclVersion = 3.0)
profile = sketch(on = XZ) {
  c = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
scale(profile, x = 2, z = 2)
body = extrude(region(point = [3mm, 0mm], sketch = profile), length = 3mm)`)
  expect(result.volume).toBeCloseTo(48 * Math.PI)
  expectClosedTopology(result, 3, 2)
})

it('queries transformed curves in the original sketch coordinates on an offset plane', async () => {
  const result = await modelGeometry(`@settings(kclVersion = 3.0)
profile = sketch(on = offsetPlane(XY, offset = 8mm)) {
  c = circle(center = [4mm, 0mm], start = [6mm, 0mm])
}
rotate(profile, axis = Z, angle = 90deg)
scale(profile, x = 0.5, y = 0.5, z = 0.5)
translate(profile, x = 6mm)
body = extrude(region(point = [0mm, 5mm], sketch = profile), length = 3mm)`)
  expect(result.volume).toBeCloseTo(3 * Math.PI)
  expect(postCenters(result)).toEqual(
    expect.arrayContaining([
      [0, 5, 8],
      [0, 5, 11],
    ])
  )
  expectClosedTopology(result, 3, 2)
})

function splitRectangleAt(x: number) {
  return `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  line(start = [0mm, 0mm], end = [8mm, 0mm])
  line(start = [8mm, 0mm], end = [8mm, 4mm])
  line(start = [8mm, 4mm], end = [0mm, 4mm])
  line(start = [0mm, 4mm], end = [0mm, 0mm])
  line(start = [3mm, 0mm], end = [3mm, 4mm])
}
body = extrude(region(point = [${x}mm, 2mm], sketch = profile), length = 2mm)`
}

it.each([
  [2.99999999, 24],
  [3.00000001, 40],
])('selects the correct side of a shared line at x = %s', async (x, volume) => {
  const result = await modelGeometry(splitRectangleAt(x))
  expect(result.volume).toBeCloseTo(volume)
  expectClosedTopology(result, 6, 12)
})

it('rejects a query exactly on the shared line', async () => {
  await expect(modelGeometry(splitRectangleAt(3))).rejects.toThrow(
    /strictly inside/
  )
})

it('picks three regions of crossing circles and extrudes only their lens', async () => {
  const result = await modelGeometry(`@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  circle(center = [-3mm, 0mm], start = [2mm, 0mm])
  circle(center = [3mm, 0mm], start = [8mm, 0mm])
}
body = extrude(region(point = [0mm, 0mm], sketch = profile), length = 2mm)`)
  expect(result.volume).toBeCloseTo(2 * (50 * Math.acos(3 / 5) - 24))
  const meshes = createRegionMeshes(result.gltf, result.state.artifactGraph)
  expect(meshes).toHaveLength(3)
  const ids = [-5, 0, 5].map((x) => {
    const hits = new Raycaster(
      new Vector3(x / 1000, 1, 0.0003),
      new Vector3(0, -1, 0)
    ).intersectObjects(meshes)
    expect(hits).toHaveLength(1)
    return hits[0].object.userData.faceUuid
  })
  expect(new Set(ids).size).toBe(3)
})

it('keeps both bores and their pickable rims on a translated vertical plane', async () => {
  const result = await modelGeometry(`@settings(kclVersion = 3.0)
profile = sketch(on = offsetPlane(XZ, offset = 12mm)) {
  circle(center = [-4mm, 0mm], start = [-3mm, 0mm])
  circle(center = [4mm, 0mm], start = [6mm, 0mm])
  circle(center = [0mm, 0mm], start = [10mm, 0mm])
}
body = extrude(region(point = [0mm, 0mm], sketch = profile), length = -3mm)`)
  expect(result.volume).toBeCloseTo(95 * Math.PI * 3)
  expectClosedTopology(result, 5, 6)
})
it('uses the intersections of overhanging lines as corners of a closed region', async () => {
  const result = await modelGeometry(`@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  line(start = [-8mm, -2mm], end = [8mm, -2mm])
  line(start = [5mm, -6mm], end = [5mm, 6mm])
  line(start = [-8mm, 2mm], end = [8mm, 2mm])
  line(start = [-5mm, -6mm], end = [-5mm, 6mm])
}
body = extrude(region(point = [0mm, 0mm], sketch = profile), length = 3mm)`)
  expect(result.volume).toBeCloseTo(120)
  expectClosedTopology(result, 6, 12)
})

it.skipIf(!corpus)(
  'extrudes the corpus washer with inch dimensions and four selectable rims',
  async () => {
    const code = await readFile(
      path.join(corpus!, 'corpus/modeling-app-samples/washer/main.kcl'),
      'utf8'
    )
    const result = await modelGeometry(code)
    const areaInSquareInches = (Math.PI * (0.438 ** 2 - 0.203 ** 2)) / 4
    expect(result.volume).toBeCloseTo(areaInSquareInches * 0.032 * 25.4 ** 3, 5)
    expectClosedTopology(result, 4, 4)
  }
)

const offsetDisk = `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  disk = circle(center = [10mm, 0mm], start = [12mm, 0mm])
}
r = region(segments = [profile.disk])`

function rimCenters(result: Awaited<ReturnType<typeof modelGeometry>>) {
  const brep =
    result.gltf.userData.gltfExtensions!.KITTYCAD_boundary_representation!
  return getBodyEdges(result.gltf).map(({ index }) => {
    const curve = brep.curves3D[brep.edges[index].curve[0]]
    if (curve.type !== 'circle' || !curve.circle.origin)
      throw new Error('Expected a circular rim')
    return curve.circle.origin
  })
}

it.each([
  ['length = 10mm, symmetric = true', -5, 5],
  ['length = 10mm, bidirectionalLength = 3mm', -3, 10],
  ['length = -10mm, bidirectionalLength = 3mm', -10, 3],
  ['length = 10mm, bidirectionalLength = -3mm', 3, 10],
] as const)('places both extrusion rims for %s', async (options, min, max) => {
  const result = await modelGeometry(`${offsetDisk}
body = extrude(r, ${options})`)
  expectClosedTopology(result, 3, 2)
  expect(result.volume).toBeCloseTo(4 * Math.PI * (max - min))
  const heights = rimCenters(result)
    .map(([, y]) => y * 1000)
    .sort((a, b) => a - b)
  expect(heights[0]).toBeCloseTo(min)
  expect(heights[1]).toBeCloseTo(max)
})

it.each([
  ['angle = 90deg', 0, 90],
  ['angle = 90deg, symmetric = true', -45, 45],
  ['angle = 90deg, bidirectionalAngle = 30deg', -30, 90],
  ['angle = -90deg, bidirectionalAngle = 30deg', -90, 30],
  ['angle = 90deg, bidirectionalAngle = -0.5rad', (0.5 * 180) / Math.PI, 90],
] as const)('places both revolution rims for %s', async (options, min, max) => {
  const result = await modelGeometry(`${offsetDisk}
body = revolve(r, axis = Y, ${options})`)
  expectClosedTopology(result, 3, 2)
  expect(result.volume).toBeCloseTo(
    (40 * Math.PI * (max - min) * Math.PI) / 180
  )
  const angles = rimCenters(result)
    .map(([x, y]) => (Math.atan2(-y, x) * 180) / Math.PI)
    .sort((a, b) => a - b)
  expect(angles[0]).toBeCloseTo(min)
  expect(angles[1]).toBeCloseTo(max)
})

it.skipIf(!corpus)(
  'centers the six-foot corpus I-beam on its XZ sketch plane',
  async () => {
    const code = await readFile(
      path.join(corpus!, 'corpus/modeling-app-samples/i-beam/main.kcl'),
      'utf8'
    )
    const result = await modelGeometry(code)
    expectClosedTopology(result, 20, 54)
    const ends = result.faces.flatMap((face) => {
      const artifact = result.state.artifactGraph.get(face.userData.faceUuid)
      if (artifact?.type !== 'cap') return []
      const { position } = face.geometry.attributes
      const indices = face.geometry.index!
      const z = position.getZ(indices.getX(0))
      for (let i = 1; i < indices.count; i++)
        expect(position.getZ(indices.getX(i))).toBeCloseTo(z, 6)
      return [[artifact.subType, z] as const]
    })
    expect(Object.fromEntries(ends)).toEqual({
      start: expect.closeTo(-0.9144, 5),
      end: expect.closeTo(0.9144, 5),
    })
  }
)

it('keeps a bore through both halves of a symmetric extrusion', async () => {
  const result = await modelGeometry(`${nested}
ring = region(segments = [profile.outer])
body = extrude(ring, length = 8mm, symmetric = true)`)
  expectClosedTopology(result, 4, 4)
  expect(result.volume).toBeCloseTo(84 * Math.PI * 8)
  expect(
    rimCenters(result)
      .map(([, y]) => Math.round(1000 * y))
      .sort((a, b) => a - b)
  ).toEqual([-4, -4, 4, 4])
})

it.each([
  ['extrude(r, length = 8mm, symmetric = true, bodyType = SURFACE)', -4, 4],
  [
    'revolve(r, axis = Y, angle = 90deg, bidirectionalAngle = 30deg, bodyType = SURFACE)',
    -10,
    5,
  ],
] as const)(
  'keeps both boundaries on an uncapped sheet from %s',
  async (operation, min, max) => {
    const result = await modelGeometry(`${offsetDisk}
sheet = ${operation}`)
    expect(result.volume).toBeUndefined()
    expect(result.faces).toHaveLength(1)
    const heights = rimCenters(result)
      .map(([, y]) => 1000 * y)
      .sort((a, b) => a - b)
    expect(heights).toEqual([expect.closeTo(min, 5), expect.closeTo(max, 5)])
  }
)

it('closes a bidirectional full turn without leaving cap faces', async () => {
  const result = await modelGeometry(`${offsetDisk}
body = revolve(r, axis = Y, angle = 270deg, bidirectionalAngle = 90deg)`)
  expect(result.volume).toBeCloseTo(80 * Math.PI ** 2)
  expectClosedTopology(result, 1, 0)
})

it.each([
  'extrude(r, length = 5mm, bidirectionalLength = -5mm)',
  'revolve(r, axis = Y, angle = 90deg, bidirectionalAngle = -90deg)',
])('rejects coincident endpoints for %s', async (operation) => {
  await expect(
    modelGeometry(`${offsetDisk}
body = ${operation}`)
  ).rejects.toThrow(/nonzero sweep extent/)
})

const post = `${offsetDisk}
post = extrude(r, length = 4mm)`

function postCenters(result: Awaited<ReturnType<typeof modelGeometry>>) {
  return rimCenters(result).map(([x, y, z]) =>
    [x, -z, y].map((n) => Math.round(1000 * n) || 0)
  )
}

it('applies KCL color, opacity and physical material properties to the loaded mesh', async () => {
  const result = await modelGeometry(`${post}
painted = appearance(post, color = "#8040ff", backfaceColor = "#00ff00", metalness = 25, roughness = 70, opacity = 40)`)
  for (const face of result.faces) {
    const material = face.material
    expect(material).toMatchObject({
      userData: { KITTYCAD: { backfaceColor: [0, 1, 0] } },
      metalness: expect.closeTo(0.25),
      roughness: expect.closeTo(0.7),
      transparent: true,
      opacity: expect.closeTo(0.4),
    })
    expect(
      material instanceof MeshStandardMaterial && material.color.getHexString()
    ).toBe('8040ff')
  }
})

it('moves and scales a body in its rotated local frame and preserves picking', async () => {
  const result = await modelGeometry(`${post}
moved = rotate(post, yaw = 90deg)
  |> translate(x = 3mm)
  |> scale(factor = 2)
  |> translate(z = 2mm, global = true)`)
  expectClosedTopology(result, 3, 2)
  expect(postCenters(result)).toEqual(
    expect.arrayContaining([
      [0, 23, 2],
      [0, 23, 10],
    ])
  )
  expect(result.volume).toBeCloseTo(128 * Math.PI)
})

it('recolors and moves a clone independently of its source', async () => {
  const result = await modelGeometry(`${post}
red = appearance(post, color = "#ff0000")
copy = clone(red) |> translate(x = 8mm) |> appearance(color = "#00ff00")`)
  expectClosedTopology(result, 6, 4)
  expect(postCenters(result)).toEqual(
    expect.arrayContaining([
      [10, 0, 0],
      [18, 0, 0],
    ])
  )
  expect(result.volume).toBeCloseTo(32 * Math.PI)
  expect(
    result.faces.map(
      (f) =>
        f.material instanceof MeshStandardMaterial &&
        f.material.color.getHexString()
    )
  ).toEqual(['ff0000', 'ff0000', 'ff0000', '00ff00', '00ff00', '00ff00'])
})

it('subtracts a translated native clone from its source', async () => {
  const result = await modelGeometry(`${post}
tool = clone(post) |> translate(z = 2mm)
cut = subtract(post, tools = [tool])`)
  expectClosedTopology(result, 3, 2)
  expect(result.volume).toBeCloseTo(8 * Math.PI)
  expect(postCenters(result)).toEqual(
    expect.arrayContaining([
      [10, 0, 0],
      [10, 0, 2],
    ])
  )
})

it.each([
  [
    'patternLinear3d(post, instances = 3, distance = 6mm, axis = [1, 0, 0])',
    [
      [10, 0, 0],
      [16, 0, 0],
      [22, 0, 0],
    ],
  ],
  [
    'patternCircular3d(post, instances = 4, axis = [0, 0, 1])',
    [
      [10, 0, 0],
      [0, 10, 0],
      [-10, 0, 0],
      [0, -10, 0],
    ],
  ],
  [
    'patternCircular3d(post, instances = 3, axis = [0, 0, 1], center = [2mm,0mm,0mm], arcDegrees = 180deg, rotateDuplicates = false)',
    [
      [10, 0, 0],
      [2, 8, 0],
      [-6, 0, 0],
    ],
  ],
] as const)(
  'places independent selectable instances with %s',
  async (operation, centers) => {
    const result = await modelGeometry(`${post}
copies = ${operation}`)
    const faceIds = expectClosedTopology(
      result,
      centers.length * 3,
      centers.length * 2
    )
    const pattern = [...result.state.artifactGraph.values()].find(
      (a) => a.type === 'pattern'
    )
    if (!pattern) throw new Error('Missing KCL pattern')
    expect(pattern.copyIds).toHaveLength(centers.length - 1)
    expect(new Set(pattern.copyFaceIds)).toEqual(new Set(faceIds.slice(3)))
    expect(new Set(pattern.copyEdgeIds)).toEqual(
      new Set(
        getBodyEdges(result.gltf)
          .slice(2)
          .map((e) => e.uuid)
      )
    )
    expect(postCenters(result)).toEqual(expect.arrayContaining([...centers]))
    expect(result.volume).toBeCloseTo(16 * Math.PI * centers.length)
  }
)

it.skipIf(!corpus)(
  'keeps the scaled corpus box editable after independent axis scaling',
  async () => {
    const code = await readFile(
      path.join(corpus!, 'corpus/modeling-app-samples/box/main.kcl'),
      'utf8'
    )
    const result = await modelGeometry(`${code}
scaled = scale(box, x = 2, y = 3, z = 0.5)
tool = clone(scaled) |> translate(x = 10mm, global = true)
cut = subtract(scaled, tools = [tool])`)
    expectClosedTopology(result, 6, 12)
    expect(result.volume).toBeCloseTo(1500)
  }
)
it('moves a region before extruding it along its rotated normal', async () => {
  const result = await modelGeometry(`${offsetDisk}
moved = rotate(r, axis = [0,1,0], angle = 90deg) |> translate(x = 5mm, global = true)
body = extrude(moved, length = 4mm)`)
  expectClosedTopology(result, 3, 2)
  expect(postCenters(result)).toEqual(
    expect.arrayContaining([
      [5, 0, -10],
      [9, 0, -10],
    ])
  )
})

it('patterns a sketch along the second axis of its XZ plane before extrusion', async () => {
  const result = await modelGeometry(`@settings(kclVersion = 3.0)
p = sketch(on = XZ) {
 disk = circle(center = [0mm,0mm],start = [2mm,0mm])
}
profiles = patternLinear2d(region(segments = [p.disk]),instances = 3,distance = 6mm,axis = [0,1])
posts = extrude(profiles,length = 4mm)`)
  expectClosedTopology(result, 9, 6)
  expect(postCenters(result)).toEqual(
    expect.arrayContaining([
      [0, 0, 0],
      [0, 0, 6],
      [0, 0, 12],
    ])
  )
})
it('extrudes a selected region and its independently moved clone', async () => {
  const result = await modelGeometry(`${offsetDisk}
copy = clone(r) |> translate(y = 10mm)
posts = extrude([r,copy],length = 4mm)`)
  expectClosedTopology(result, 6, 4)
  expect(postCenters(result)).toEqual(
    expect.arrayContaining([
      [10, 0, 0],
      [10, 10, 0],
    ])
  )
})

it('scales both radii of a ring independently from its height', async () => {
  const result = await modelGeometry(`${nested}
ring = extrude(region(segments = [profile.outer]), length = 4mm)
scaled = scale(ring, x = 2, y = 2, z = 3)`)
  expectClosedTopology(result, 4, 4)
  expect(result.volume).toBeCloseTo(84 * Math.PI * 4 * 12)
  expect(
    postCenters(result)
      .map((p) => p[2])
      .sort((a, b) => a - b)
  ).toEqual([0, 0, 12, 12])
  const brep =
    result.gltf.userData.gltfExtensions!.KITTYCAD_boundary_representation!
  const radii = getBodyEdges(result.gltf).map(({ index }) => {
    const curve = brep.curves3D[brep.edges[index].curve[0]]
    return curve.type === 'circle' && curve.circle.radius * 1000
  })
  expect(radii).toEqual(expect.arrayContaining([8, 20]))
})

it.skipIf(!corpus)(
  'chamfers the tagged walls of a colored clone without editing the original box',
  async () => {
    const code = await readFile(
      path.join(corpus!, 'corpus/modeling-app-samples/box/main.kcl'),
      'utf8'
    )
    const result = await modelGeometry(`${code}
painted = appearance(box, color = "#123456")
copy = clone(painted) |> translate(x = 20mm)
bevel = chamfer(copy, edges = [{sideFaces = [copy.sketch.tags.line1,copy.sketch.tags.line2]}], length = 1mm)`)
    expectClosedTopology(result, 13, 27)
    expect(result.volume).toBeCloseTo(1995)
    for (const { material } of result.faces)
      expect(
        material instanceof MeshStandardMaterial &&
          material.color.getHexString()
      ).toBe('123456')
  }
)
it('separates a transformed pattern copy from the original and skips omitted instances', async () => {
  const result = await modelGeometry(`${post}
fn step(@i) {
  return {translate = [i * 10mm,0mm,0mm], replicate = i != 2}
}
copies = patternTransform(post, instances = 4, transform = step)`)
  expectClosedTopology(result, 9, 6)
  expect(postCenters(result)).toEqual(
    expect.arrayContaining([
      [10, 0, 0],
      [20, 0, 0],
      [40, 0, 0],
    ])
  )
})
it.skipIf(!corpus)(
  'keeps the twelve faces of the corpus dodecahedron selectable through eleven intersections',
  async () => {
    const code = await readFile(
      path.join(corpus!, 'corpus/modeling-app-samples/dodecahedron/main.kcl'),
      'utf8'
    )
    const result = await modelGeometry(code)
    expectClosedTopology(result, 12, 30)
    const brep =
      result.gltf.userData.gltfExtensions!.KITTYCAD_boundary_representation!
    expect(brep.vertices).toHaveLength(20)
  }
)

it.skipIf(!corpus).each([
  { model: 'box', volume: 1000, faces: 6, edges: 12 },
  { model: 'cylinder', volume: 250 * Math.PI, faces: 3, edges: 2 },
  { model: 'cone', volume: (250 * Math.PI) / 3, faces: 2, edges: 1 },
])(
  'builds the legacy $model without duplicate closing edges',
  async ({ model, volume, faces, edges }) => {
    const code = await readFile(
      path.join(
        corpus!,
        'corpus/modeling-app-sketch-v1-samples',
        model,
        'main.kcl'
      ),
      'utf8'
    )
    const result = await modelGeometry(code)
    expect(result.volume).toBeCloseTo(volume)
    expectClosedTopology(result, faces, edges)
  }
)

it.skipIf(!corpus)(
  'keeps four selectable lines when the legacy box returns to its start before close',
  async () => {
    const code = await readFile(
      path.join(corpus!, 'corpus/modeling-app-sketch-v1-samples/box/main.kcl'),
      'utf8'
    )
    const profile = code
      .split('// extrude')[0]
      .replace('|> close()', '|> yLine(length = -width)\n  |> close()')
    const result = await modelGeometry(profile)
    const segments = result.gltf.userData.KITTYCAD!.sketches!
    expect(segments).toHaveLength(4)
    for (const { segmentId } of segments) {
      expect(result.state.artifactGraph.get(segmentId!)?.type).toBe('segment')
      expect(result.references.get(segmentId!)?.type).toBe('segment')
    }
    const regions = createRegionMeshes(result.gltf, result.state.artifactGraph)
    const hits = new Raycaster(
      new Vector3(0.002, 1, 0),
      new Vector3(0, -1, 0)
    ).intersectObjects(regions)
    expect(hits).toHaveLength(1)
  }
)

it.skipIf(!corpus).each([
  { arc: 'arc(interiorAbsolute = [10, 0], endAbsolute = [5, 5])' },
  { arc: 'tangentialArc(endAbsolute = [5, 5])' },
  {
    arc: 'tangentialArc(radius = 5, angle = 90deg) |> tangentialArc(end = [-5, 5])',
    split: true,
  },
  { arc: 'tangentialArc(radius = 5, angle = -180deg)', clockwise: true },
])('rounds the legacy box with $arc', async ({ arc, clockwise, split }) => {
  const box = await readFile(
    path.join(corpus!, 'corpus/modeling-app-sketch-v1-samples/box/main.kcl'),
    'utf8'
  )
  const code = box.replace('yLine(length = width)', arc)
  const result = await modelGeometry(
    clockwise ? code.replace('-width / 2', 'width / 2') : code
  )
  expect(result.volume).toBeCloseTo(1000 + 125 * Math.PI)
  expectClosedTopology(result, split ? 7 : 6, split ? 15 : 12)
})

it.skipIf(!corpus)(
  'keeps the legacy washer bore empty for region picks and extrusion',
  async () => {
    const code = await readFile(
      path.join(
        corpus!,
        'corpus/modeling-app-sketch-v1-samples/washer/main.kcl'
      ),
      'utf8'
    )
    const result = await modelGeometry(code)
    expect(result.volume).toBeCloseTo(
      ((Math.PI * (0.438 ** 2 - 0.203 ** 2)) / 4) * 0.032 * 25.4 ** 3
    )
    expectClosedTopology(result, 4, 4)
    const sketch = await modelGeometry(code.split('washer = extrude')[0])
    const segments = sketch.gltf.userData.KITTYCAD!.sketches!
    expect(segments.map((s) => s.holeIndex)).toEqual([undefined, 0])
    for (const { segmentId } of segments)
      expect(sketch.references.get(segmentId!)?.type).toBe('segment')
    const meshes = createRegionMeshes(sketch.gltf, sketch.state.artifactGraph)
    expect(meshes).toHaveLength(1)
    const pick = (x: number) =>
      new Raycaster(
        new Vector3(x / 1000, 1, 0.0001),
        new Vector3(0, -1, 0)
      ).intersectObjects(meshes)
    expect(pick(0)).toHaveLength(0)
    expect(pick(4)).toHaveLength(1)
    expect(
      sketch.references.get(pick(4)[0].object.userData.faceUuid)?.type
    ).toBe('region')
    expect(pick(6)).toHaveLength(0)
  }
)

it.skipIf(!corpus)(
  'places all four legacy flange holes on the bolt circle',
  async () => {
    const code = await readFile(
      path.join(
        corpus!,
        'corpus/modeling-app-sketch-v1-samples/flange/main.kcl'
      ),
      'utf8'
    )
    const result = await modelGeometry(
      code.split('// Create the extrusion on the top')[0]
    )
    expect(result.volume).toBeCloseTo(
      (Math.PI / 4) * (4.625 ** 2 - 4 * 0.625 ** 2) * 0.625 * 25.4 ** 3
    )
    expectClosedTopology(result, 7, 10)
    for (const [x, y] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const distance = 1.75 * 0.0254
      const ray = new Raycaster(
        new Vector3(x * distance, 1, y * distance),
        new Vector3(0, -1, 0)
      )
      expect(ray.intersectObjects(result.faces)).toHaveLength(0)
    }
  }
)

it.skipIf(!corpus)(
  'revolves the legacy pipe with its bore intact through a quarter turn',
  async () => {
    const code = await readFile(
      path.join(
        corpus!,
        'corpus/modeling-app-sketch-v1-samples/pipe-with-bend/main.kcl'
      ),
      'utf8'
    )
    const result = await modelGeometry(code)
    const area = Math.PI * (10 ** 2 - 5 ** 2)
    const length = (30 * Math.PI) / 2
    expect(result.volume! / 25.4 ** 3).toBeCloseTo(area * length)
    expectClosedTopology(result, 4, 4)
  }
)

it.skipIf(!corpus)(
  'starts a legacy tangent arc along positive sketch X',
  async () => {
    const box = await readFile(
      path.join(corpus!, 'corpus/modeling-app-sketch-v1-samples/box/main.kcl'),
      'utf8'
    )
    const code = box.replace(
      '|> xLine(length = length)\n  |> yLine(length = width)\n  |> xLine(length = -length)',
      '|> tangentialArc(radius = 5, angle = 180deg)'
    )
    const result = await modelGeometry(code)
    expect(result.volume).toBeCloseTo(125 * Math.PI)
    const ray = (x: number) =>
      new Raycaster(
        new Vector3(x / 1000, 1, 0),
        new Vector3(0, -1, 0)
      ).intersectObjects(result.faces)
    expect(ray(-2).length).toBeGreaterThan(0)
    expect(ray(-8)).toHaveLength(0)
  }
)

it.skipIf(!corpus)(
  'follows the incoming tangent around the 270 degree side of the chord',
  async () => {
    const box = await readFile(
      path.join(corpus!, 'corpus/modeling-app-sketch-v1-samples/box/main.kcl'),
      'utf8'
    )
    const code = box.replace(
      '|> yLine(length = width)\n  |> xLine(length = -length)',
      '|> tangentialArc(end = [-5, 5])'
    )
    const result = await modelGeometry(code)
    // The closing triangle has base 10 and height 5. Add the circular segment outside it.
    const sweep = (3 * Math.PI) / 2
    const segmentArea = (5 ** 2 / 2) * (sweep - Math.sin(sweep))
    expect(result.volume).toBeCloseTo((25 + segmentArea) * 10)
    expectClosedTopology(result, 5, 9)
  }
)

async function faceBox() {
  return readFile(
    path.join(corpus!, 'corpus/modeling-app-samples/box/main.kcl'),
    'utf8'
  )
}

it.skipIf(!corpus).each([
  { face: 'END', x: 2, y: 1, center: [2, 10, -1], normal: [0, 1, 0] },
  { face: 'START', x: 2, y: 1, center: [-2, 0, -1], normal: [0, -1, 0] },
  {
    face: 'footprintRegion.tags.line1',
    x: 2,
    y: 4,
    center: [2, 4, 5],
    normal: [0, 0, 1],
  },
])(
  'places a face sketch on $face in the outward frame',
  async ({ face, x, y, center, normal }) => {
    const result = await modelGeometry(
      (await faceBox()) +
        `
detail = sketch(on = faceOf(box, face = ${face})) {
  rim = circle(center = [${x}mm, ${y}mm], start = [${x + 1}mm, ${y}mm])
}
boss = extrude(region(segments = [detail.rim]), length = 2mm)`
    )
    expect(result.volume).toBeCloseTo(1000 + 2 * Math.PI)
    expectClosedTopology(result, 8, 14)
    const direction = new Vector3(...normal)
    const origin = new Vector3(...center)
      .addScaledVector(direction, 5)
      .multiplyScalar(0.001)
    const [hit] = new Raycaster(origin, direction.negate()).intersectObjects(
      result.faces
    )
    expect(hit.distance * 1000).toBeCloseTo(3)
    expect(
      result.state.artifactGraph.get(hit.object.userData.faceUuid)?.type
    ).toBe('cap')
    const rims = getBodyEdges(result.gltf).filter(
      ({ index }) =>
        result.gltf.userData.gltfExtensions!.KITTYCAD_boundary_representation!
          .edges[index].closed
    )
    expect(rims).toHaveLength(2)
    for (const { uuid } of rims) {
      const edge = result.state.artifactGraph.get(uuid!)
      expect(['segment', 'sweepEdge']).toContain(edge?.type)
    }
  }
)

it.skipIf(!corpus)('cuts a blind pocket from a face sketch', async () => {
  const result = await modelGeometry(
    (await faceBox()) +
      `
detail = sketch(on = faceOf(box, face = END)) {
  rim = circle(center = [0mm, 0mm], start = [1mm, 0mm])
}
pocket = extrude(region(segments = [detail.rim]), length = -3mm)`
  )
  expect(result.volume).toBeCloseTo(1000 - 3 * Math.PI)
  expectClosedTopology(result, 8, 14)
})

it.skipIf(!corpus)(
  'creates an independent body on a queried face plane',
  async () => {
    const result = await modelGeometry(
      (await faceBox()) +
        `
detail = sketch(on = planeOf(box, face = END)) {
  rim = circle(center = [0mm, 0mm], start = [1mm, 0mm])
}
post = extrude(region(segments = [detail.rim]), length = 3mm)`
    )
    expectClosedTopology(result, 9, 14)
  }
)

it.skipIf(!corpus)(
  'reuses a face sketch pocket start and end for separate posts',
  async () => {
    const result = await modelGeometry(
      (await faceBox()) +
        `
detail = sketch(on = faceOf(box, face = END)) {
  rim = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
pocket = extrude(region(segments = [detail.rim]), length = -3mm)
upper = sketch(on = faceOf(pocket, face = START)) {
  a = circle(center = [3mm, 0mm], start = [3.5mm, 0mm])
}
lower = sketch(on = faceOf(pocket, face = END)) {
  b = circle(center = [0mm, 0mm], start = [0.5mm, 0mm])
}
postA = extrude(region(segments = [upper.a]), length = 1mm, method = NEW)
postB = extrude(region(segments = [lower.b]), length = 1mm, method = NEW)`
    )
    expectClosedTopology(result, 14, 18)
    const height = (x: number) =>
      new Raycaster(
        new Vector3(x / 1000, 0.02, 0),
        new Vector3(0, -1, 0)
      ).intersectObjects(result.faces)[0].point.y * 1000
    expect(height(3)).toBeCloseTo(11)
    expect(height(0)).toBeCloseTo(8)
  }
)

it.skipIf(!corpus)(
  'picks a face sketch on a rotated and translated clone using the projected world origin',
  async () => {
    const result = await modelGeometry(
      (await faceBox()) +
        `
copy = clone(box) |> rotate(yaw = 90deg) |> translate(x = 2mm, z = 15mm, global = true)
detail = sketch(on = faceOf(copy, face = END)) {
  rim = circle(center = [2mm, 1mm], start = [3mm, 1mm])
}`
    )
    const meshes = createRegionMeshes(result.gltf, result.state.artifactGraph)
    const pick = (x: number, z: number) =>
      new Raycaster(
        new Vector3(x / 1000, 0.03, z / 1000),
        new Vector3(0, -1, 0)
      )
        .intersectObjects(meshes)
        .filter((hit) => Math.abs(hit.point.y - 0.025) < 1e-7)
    expect(pick(-1, -2)).toHaveLength(1)
    expect(pick(1, -2)).toHaveLength(0)
  }
)

it.skipIf(!corpus)(
  'rejects a face sketch on the curved cylinder wall',
  async () => {
    const cylinder = await readFile(
      path.join(corpus!, 'corpus/modeling-app-samples/cylinder/main.kcl'),
      'utf8'
    )
    await expect(
      modelGeometry(
        cylinder +
          `
detail = sketch(on = faceOf(cylinder, face = region.tags.circle1)) {
  rim = circle(center = [0mm, 0mm], start = [1mm, 0mm])
}`
      )
    ).rejects.toThrow(/non-planar surface/)
  }
)

it
  .skipIf(!corpus)
  .each(['modeling-app-samples', 'modeling-app-sketch-v1-samples'])(
  'builds both face-mounted bosses and the through bore on the %s flange',
  async (source) => {
    const code = await readFile(
      path.join(corpus!, 'corpus', source, 'flange/main.kcl'),
      'utf8'
    )
    const result = await modelGeometry(code)
    const base = (4.625 ** 2 - 4 * 0.625 ** 2) * 0.625
    const bosses = 2.313 ** 2 * (0.813 - 0.625 - 0.06) + 2.5 ** 2 * 0.06
    const bore = 1.25 ** 2 * 0.813
    expect(result.volume! / 25.4 ** 3).toBeCloseTo(
      (Math.PI / 4) * (base + bosses - bore),
      5
    )
    expectClosedTopology(result, 12, 16)
    const ray = new Raycaster(new Vector3(0, 1, 0), new Vector3(0, -1, 0))
    expect(ray.intersectObjects(result.faces)).toHaveLength(0)
  }
)

it.skipIf(!corpus)(
  'centers the sketch camera on a picked wall while keeping the face sketch origin at its base',
  async () => {
    const { openBackend } = await import('@src/lib/openCascade/backend')
    const settings = createTestSettings()
    const backend = await openBackend(settings, new AbortController().signal)
    try {
      const runtime = await createKclRuntime(
        loadAndInitialiseWasmInstance(
          'rust/kcl-wasm-lib/pkg/kcl_wasm_lib_bg.wasm'
        ),
        backend.engine,
        () => jsAppSettings(settings.current.peek())
      )
      const src = '/main.kcl'
      await runtime.execute({
        src,
        files: new Map([[src, new TextEncoder().encode(await faceBox())]]),
      })
      const files = await backend.exportModel({
        type: 'gltf',
        storage: 'binary',
        presentation: 'compact',
        tessellation: { mode: 'visual' },
        extras: ['geometry_uuids'],
      })
      const gltf = await new GLTFLoader().parseAsync(
        files![0].contents.slice().buffer,
        ''
      )
      assignFaceUuids(gltf)
      const [hit] = new Raycaster(
        new Vector3(0, 0.005, 0.02),
        new Vector3(0, 0, -1)
      ).intersectObject(gltf.scene, true)
      const wall = hit.object.userData.faceUuid
      const send = (cmd: ModelingCmd) =>
        backend.manager.sendSceneCommand({
          type: 'modeling_cmd_req',
          cmd_id: crypto.randomUUID(),
          cmd,
        })
      expect(
        await send({
          type: 'enable_sketch_mode',
          entity_id: wall,
          adjust_camera: false,
          animated: false,
          ortho: true,
        })
      ).toMatchObject({
        resp: { data: { modeling_response: { type: 'enable_sketch_mode' } } },
      })
      expect(await send({ type: 'get_sketch_mode_plane' })).toMatchObject({
        resp: {
          data: {
            modeling_response: {
              data: {
                origin: { y: expect.closeTo(-5), z: expect.closeTo(0) },
                y_axis: { z: expect.closeTo(1) },
                z_axis: { y: expect.closeTo(-1) },
              },
            },
          },
        },
      })
      expect(
        await send({ type: 'face_get_center', object_id: wall })
      ).toMatchObject({
        resp: {
          data: {
            modeling_response: {
              data: {
                pos: {
                  x: expect.closeTo(0),
                  y: expect.closeTo(-5),
                  z: expect.closeTo(5),
                },
              },
            },
          },
        },
      })
      await send({ type: 'sketch_mode_disable' })
    } finally {
      backend.dispose()
    }
  }
)

function queriedEdge(
  result: Awaited<ReturnType<typeof modelGeometry>>,
  name: string
) {
  const id = result.state.variables[name]
  if (id?.type !== 'Uuid') throw new Error('Expected an edge UUID from ' + name)
  const brep =
    result.gltf.userData.gltfExtensions!.KITTYCAD_boundary_representation!
  const picked = getBodyEdges(result.gltf).find((e) => e.uuid === id.value)
  if (!picked) throw new Error('No selectable edge for ' + name)
  const edge = brep.edges[picked.index]
  const points = sampleEdge(edge, brep.curves3D[edge.curve[0]], brep.vertices)
  if (points instanceof Error) throw points
  return points.map((p) => new Vector3(p.x, -p.z, p.y).multiplyScalar(1000))
}

it.skipIf(!corpus).each([
  { version: '1.0', right: 'line3', left: 'line2' },
  { version: '3.0', right: 'line2', left: 'line4' },
])(
  'maps the corpus box wall tags to the picked corners in KCL $version',
  async ({ version, right, left }) => {
    const box = (await faceBox()).replace(
      '@settings(',
      '@settings(kclVersion = ' + version + ', '
    )
    const result = await modelGeometry(
      box +
        `
rightCorner = getCommonEdge(faces = [footprintRegion.tags.line1, footprintRegion.tags.${right}])
leftCorner = getCommonEdge(faces = [footprintRegion.tags.line1, footprintRegion.tags.${left}])`
    )
    expectClosedTopology(result, 6, 12)
    for (const [key, x] of [
      ['rightCorner', 5],
      ['leftCorner', -5],
    ] as const) {
      const [a, b] = queriedEdge(result, key)
      expect(a.lerp(b, 0.5).distanceTo(new Vector3(x, -5, 5))).toBeLessThan(
        1e-5
      )
    }
  }
)

it.skipIf(!corpus).each([10, -10])(
  'resolves edge queries on a box extruded by %i mm',
  async (height) => {
    const result = await modelGeometry(
      (await faceBox()).replace('height = 10', 'height = ' + height) +
        `
following = getNextAdjacentEdge(footprintRegion.tags.line1)
preceding = getPreviousAdjacentEdge(footprintRegion.tags.line1)
across = getOppositeEdge(footprintRegion.tags.line1)
nearest = edgeId(box, closestTo = [0mm,-4.9mm,${height}mm])
`
    )
    const middle = (name: string) => {
      const [a, b] = queriedEdge(result, name)
      return a.lerp(b, 0.5)
    }
    expect(
      middle('following').distanceTo(new Vector3(5, -5, height / 2))
    ).toBeLessThan(1e-5)
    expect(
      middle('preceding').distanceTo(new Vector3(-5, -5, height / 2))
    ).toBeLessThan(1e-5)
    expect(
      middle('across').distanceTo(new Vector3(0, -5, height))
    ).toBeLessThan(1e-5)
    expect(result.state.variables.nearest).toEqual(
      result.state.variables.across
    )
  }
)

it.skipIf(!corpus)(
  'finds the closest edge on the requested cylinder even near another body',
  async () => {
    const code = await readFile(
      path.join(corpus!, 'corpus/modeling-app-samples/cylinder/main.kcl'),
      'utf8'
    )
    const result = await modelGeometry(
      code +
        `
copy = clone(cylinder) |> translate(z = 12mm)
nearOriginal = edgeId(cylinder, closestTo = [3mm,4mm,12mm])
nearCopy = edgeId(copy, closestTo = [3mm,4mm,10mm])
oppositeRim = getOppositeEdge(region.tags.circle1)
`
    )
    expect(result.state.variables.nearOriginal).toEqual(
      result.state.variables.oppositeRim
    )
    expect(queriedEdge(result, 'nearOriginal')[0].z).toBeCloseTo(10)
    expect(queriedEdge(result, 'nearCopy')[0].z).toBeCloseTo(12)
  }
)

// planeOf flushes KCL's deferred edge cuts before the post-chamfer queries.
it.skipIf(!corpus)(
  'resolves edge queries on the surviving cylindrical wall after a chamfer',
  async () => {
    const cylinder = await readFile(
      path.join(corpus!, 'corpus/modeling-app-samples/cylinder/main.kcl'),
      'utf8'
    )
    const result = await modelGeometry(
      cylinder +
        `
beveled = chamfer(cylinder, tags = getOppositeEdge(region.tags.circle1), length = 1mm)
capPlane = planeOf(beveled, face = END)
wallRim = getOppositeEdge(region.tags.circle1)
byPoint = edgeId(beveled, closestTo = [3mm,4mm,9mm])
`
    )
    expect(queriedEdge(result, 'wallRim')[0].z).toBeCloseTo(9)
    expect(result.state.variables.wallRim).toEqual(
      result.state.variables.byPoint
    )
  }
)

it.skipIf(!corpus)(
  'uses the closest edge on the chamfered box and preserves its face references',
  async () => {
    const result = await modelGeometry(
      (await faceBox()) +
        `
beveled = chamfer(box, tags = getNextAdjacentEdge(footprintRegion.tags.line1), length = 1mm)
capPlane = planeOf(beveled, face = END)
pick = edgeId(beveled, closestTo = [4mm,-5mm,6mm])
`
    )
    const [a, b] = queriedEdge(result, 'pick')
    expect(a.lerp(b, 0.5).distanceTo(new Vector3(4, -5, 5))).toBeLessThan(1e-5)
    const meta = result.state.edgeRefactorMetadata.find(
      (m) => m.stdlibFn === 'edgeId'
    )
    expect(meta).toBeDefined()
    expect(result.references.get(meta!.edgeId)).toMatchObject({
      type: 'edge',
      side_faces: meta!.faceIds,
    })
  }
)

it.skipIf(!corpus)(
  'resolves the opposite rim when a face-mounted boss overhangs the box and splits the tagged edge',
  async () => {
    const result = await modelGeometry(
      (await faceBox()) +
        `
detail = sketch(on = faceOf(box, face = END)) {
  rim = circle(center = [4mm, 0mm], start = [6mm, 0mm])
}
base = region(segments = [detail.rim])
boss = extrude(base, length = 3mm)
opposite = getOppositeEdge(base.tags.rim)
byPoint = edgeId(boss, closestTo = [4mm,2mm,13mm])
`
    )
    expect(result.state.variables.opposite).toEqual(
      result.state.variables.byPoint
    )
    const rim = queriedEdge(result, 'opposite')
    expect(rim.length).toBeGreaterThan(8)
    for (const point of rim) {
      expect(point.z).toBeCloseTo(13)
      expect(Math.hypot(point.x - 4, point.y)).toBeCloseTo(2)
    }
  }
)

it.skipIf(!corpus)(
  'closes each tube manifold wall loop and preserves shared picks across split seams',
  async () => {
    const code = await readFile(
      path.join(corpus!, 'corpus/modeling-app-samples/tube-manifold/main.kcl'),
      'utf8'
    )
    const result = await modelGeometry(code)
    const brep =
      result.gltf.userData.gltfExtensions!.KITTYCAD_boundary_representation!
    expectClosedTopology(result, 39, 58)
    for (const { edges } of brep.loops) {
      for (const [i, [index, sign]] of edges.entries()) {
        const edge = brep.edges[index]
        if (edge.closed) {
          expect(edges).toHaveLength(1)
          continue
        }
        const [next, dir] = edges[(i + 1) % edges.length]
        const successor = brep.edges[next]
        expect(sign === 1 ? edge.end : edge.start).toBe(
          dir === 1 ? successor.start : successor.end
        )
      }
    }
  }
)

it.skipIf(!corpus)(
  'keeps a tangent contact inside the box wall out of its selectable boundaries',
  async () => {
    const result = await modelGeometry(
      (await faceBox()) +
        `
toolSketch = sketch(on = offsetPlane(XY, offset = 2mm)) {
  circle1 = circle(center = [8mm, 0mm], start = [11mm, 0mm])
}
tool = extrude(region(segments = [toolSketch.circle1]), length = 6mm)
out = subtract(box, tools = [tool])
`
    )
    expect(result.volume).toBeCloseTo(1000)
    expectClosedTopology(result, 6, 12)
  }
)

it('mirrors a half profile across an offset axis and joins perpendicular lines', async () => {
  const result = await modelGeometry(`@settings(kclVersion = 3.0)
half = sketch(on = XY) {
  a = line(start = [3mm, 0mm], end = [5mm, 0mm])
  b = line(start = [5mm, 0mm], end = [5mm, 6mm])
  c = line(start = [5mm, 6mm], end = [3mm, 6mm])
}
whole = mirror2d(half, axis = { direction = [0, 1], origin = [3mm, 0mm] })
r = region(point = [2mm, 3mm], sketch = whole)
body = extrude(r, length = 5mm)`)
  expect(result.volume).toBeCloseTo(120)
  expectClosedTopology(result, 6, 12)
})

it('mirrors a detached circle without changing its source sketch', async () => {
  const result = await modelGeometry(`@settings(kclVersion = 3.0)
original = sketch(on = XY) {
  c = circle(center = [6mm, 0mm], start = [8mm, 0mm])
}
copy = mirror2d(original, axis = Y)
left = extrude(copy, length = 4mm)
right = extrude(region(segments = [original.c]), length = 2mm)`)
  expect(result.volume).toBeCloseTo(24 * Math.PI)
  expect(postCenters(result)).toEqual(
    expect.arrayContaining([
      [-6, 0, 4],
      [6, 0, 2],
    ])
  )
  expectClosedTopology(result, 6, 4)
})

it.skipIf(!corpus)(
  'extrudes the twice mirrored quadrant of the legacy I-beam with four root fillets',
  async () => {
    const result = await modelGeometry(
      await readFile(
        path.join(
          corpus!,
          'corpus/modeling-app-sketch-v1-samples/i-beam/main.kcl'
        ),
        'utf8'
      )
    )
    const area =
      2 * 2.663 * 0.293 + (4 - 2 * 0.293) * 0.193 + (4 - Math.PI) * 0.457 ** 2
    expect(result.volume).toBeCloseTo(area * 72 * 25.4 ** 3, 4)
    expectClosedTopology(result, 18, 48)
  }
)

it('uses the directed sketch axis for a quarter turn on an offset plane', async () => {
  const result = await modelGeometry(`@settings(kclVersion = 3.0)
profile = sketch(on = offsetPlane(XY, offset = 7mm)) {
  axisLine = line(start = [3mm, -5mm], end = [3mm, 5mm])
  c = circle(center = [13mm, 0mm], start = [15mm, 0mm])
}
r = region(segments = [profile.c])
body = revolve(r, axis = profile.axisLine, angle = 90deg)`)
  expect(result.volume).toBeCloseTo(20 * Math.PI ** 2)
  expect(postCenters(result)).toEqual(
    expect.arrayContaining([
      [13, 0, 7],
      [3, 0, -3],
    ])
  )
  expectClosedTopology(result, 3, 2)
})

it.skipIf(!corpus)(
  'keeps the two helical pump rotors symmetric through cloned loft stations',
  async () => {
    const directory = path.join(
      corpus!,
      'corpus/zoo-public-projects/377fb4cd-4de4-4c4b-991e-2d42077087cc'
    )
    const code = await readFile(path.join(directory, 'rotors.kcl'), 'utf8')
    const imports = new Map<string, Uint8Array>()
    for (const name of [
      'params.kcl',
      'libs/main.kcl',
      'libs/lib_cycloidal.kcl',
      'libs/lib_pdpump.kcl',
      'libs/lib_gears.kcl',
    ]) {
      imports.set('/' + name, await readFile(path.join(directory, name)))
    }
    const result = await modelGeometry(code, imports)
    expectClosedTopology(result, 28, 72)
    const brep =
      result.gltf.userData.gltfExtensions!.KITTYCAD_boundary_representation!
    const seams = brep.edges.flatMap(({ start, end }) => {
      if (start == null || end == null) return []
      const a = new Vector3(...brep.vertices[start])
      const b = new Vector3(...brep.vertices[end])
      if (Math.abs(a.y - b.y) < 0.02) return []
      return [a.y < b.y ? { base: a, top: b } : { base: b, top: a }]
    })
    // Each rotor has twelve longitudinal edges. The top of every edge
    // must rotate thirty degrees around its own shaft, in opposite hands.
    for (const hand of [-1, 1]) {
      const center = new Vector3(-hand * 0.016, 0, 0)
      const matched = seams.filter(({ base, top }) => {
        const expected = base
          .clone()
          .sub(center)
          .applyAxisAngle(new Vector3(0, 1, 0), (hand * Math.PI) / 6)
          .add(center)
        expected.y += 0.024
        return expected.distanceTo(top) < 1e-7
      })
      expect(matched).toHaveLength(12)
    }
  },
  30000
)

const loftSections = `@settings(kclVersion = 3.0)
bottom = sketch(on = XY) {
  a = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
middle = sketch(on = offsetPlane(XY, offset = 5mm)) {
  b = circle(center = [0mm, 0mm], start = [4mm, 0mm])
}
top = sketch(on = offsetPlane(XY, offset = 10mm)) {
  c = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
a = region(segments = [bottom.a])
b = region(segments = [middle.b])
c = region(segments = [top.c])
`

it('builds a ruled loft as two frustums with a selectable middle rim', async () => {
  const result = await modelGeometry(
    loftSections + 'body = loft([a,b,c], vDegree = 1)'
  )
  expect(result.volume).toBeCloseTo((280 * Math.PI) / 3, 4)
  expectClosedTopology(result, 4, 3)
  expect(postCenters(result)).toContainEqual([0, 0, 5])
})

it('stretches a polynomial loft without flattening its middle section', async () => {
  const result = await modelGeometry(
    loftSections +
      `body = loft([a,b,c], bezApproximateRational = true)
  |> scale(y = 1.5)
lower = edgeId(body,closestTo = [0mm,3mm,0mm])
upper = edgeId(body,closestTo = [0mm,3mm,10mm])`
  )
  expectClosedTopology(result, 3, 2)
  for (const [name, z] of [
    ['lower', 0],
    ['upper', 10],
  ] as const) {
    const points = queriedEdge(result, name)
    for (const p of points) {
      expect(p.z).toBeCloseTo(z)
      expect(Math.hypot(p.x / 2, p.y / 3)).toBeCloseTo(1, 3)
    }
  }
  const [hit] = new Raycaster(
    new Vector3(0, 0.005, 0.01),
    new Vector3(0, 0, -1)
  ).intersectObjects(result.faces)
  expect(hit.point.z * 1000).toBeCloseTo(6, 1)
})

it('scales the bore and outer wall of a cylinder cut by subtraction', async () => {
  const result = await modelGeometry(
    loftSections +
      `blank = extrude(b,length = 4mm)
tool = extrude(a,length = 10mm)
frame = subtract(blank, tools = [tool]) |> scale(y = 1.5)
bore = edgeId(frame[0],closestTo = [0mm,3mm,9mm])`
  )
  expectClosedTopology(result, 4, 4)
  expect(result.volume).toBeCloseTo(72 * Math.PI)
  const points = queriedEdge(result, 'bore')
  for (const p of points) {
    expect(p.z).toBeCloseTo(9)
    expect(Math.hypot(p.x / 2, p.y / 3)).toBeCloseTo(1, 3)
  }
})

it('keeps the polynomial loft rims on the requested circles', async () => {
  const result = await modelGeometry(
    loftSections + 'body = loft([a,c], bezApproximateRational = true)'
  )
  expect(result.volume).toBeCloseTo(40 * Math.PI, 1)
  expectClosedTopology(result, 3, 2)
  const brep =
    result.gltf.userData.gltfExtensions!.KITTYCAD_boundary_representation!
  for (const { index } of getBodyEdges(result.gltf)) {
    const edge = brep.edges[index]
    const curve = brep.curves3D[edge.curve[0]]
    expect(curve.type).toBe('nurbs')
    const points = sampleEdge(edge, curve, brep.vertices)
    if (points instanceof Error) throw points
    expect(points.length).toBeGreaterThan(8)
    for (const p of points)
      expect(Math.hypot(p.x, p.z) * 1000).toBeCloseTo(2, 3)
  }
})

function twoStrokeSweep(secondStart: number) {
  return `@settings(kclVersion = 3.0)
profile = sketch(on = YZ) {
  c = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
path = sketch(on = XY) {
  first = line(start = [0mm, 0mm], end = [5mm, 0mm])
  second = line(start = [${secondStart}mm, 0mm], end = [10mm, 0mm])
}
body = sweep(region(segments = [profile.c]), path = [path.first, path.second])`
}

it('sweeps both strokes when their endpoints coincide within sketch tolerance', async () => {
  const result = await modelGeometry(twoStrokeSweep(5.00008))
  expect(result.volume).toBeCloseTo(40 * Math.PI)
  expectClosedTopology(result, 4, 3)
})

it('rejects a disconnected sweep instead of bridging the gap', async () => {
  await expect(modelGeometry(twoStrokeSweep(5.00012))).rejects.toThrow(
    /Disconnected sweep trajectory/
  )
})

it.each([true, false])(
  'aligns the sweep section to a horizontal path with translateProfileToPath = %s',
  async (translate) => {
    const result = await modelGeometry(`@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  c = circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
r = region(segments = [profile.c])
path = sketch(on = XY) {
  rail = line(start = [5mm, 7mm], end = [15mm, 7mm])
}
body = sweep(r, path = [path.rail], translateProfileToPath = ${translate}, orientProfilePerpendicular = true)`)
    expect(result.volume).toBeCloseTo(40 * Math.PI)
    expect(postCenters(result)).toEqual(
      expect.arrayContaining(
        translate
          ? [
              [5, 7, 0],
              [15, 7, 0],
            ]
          : [
              [0, 0, 0],
              [10, 0, 0],
            ]
      )
    )
    expectClosedTopology(result, 3, 2)
  }
)

it.skipIf(!corpus)(
  'sweeps the legacy ladder rails around both bends with pickable section joints',
  async () => {
    const code = await readFile(
      path.join(
        corpus!,
        'corpus/modeling-app-sketch-v1-samples/marine-ladder/main.kcl'
      ),
      'utf8'
    )
    const result = await modelGeometry(code.split('rails = translate')[0])
    expect(result.volume).toBeCloseTo(
      Math.PI * 15 ** 2 * (1775 + 225 * Math.PI + 225),
      3
    )
    expectClosedTopology(result, 5, 4)
    expect(postCenters(result)).toEqual(
      expect.arrayContaining([
        [0, 0, 0],
        [0, 0, 1775],
        [0, 450, 1775],
        [0, 450, 1550],
      ])
    )
  }
)

it.skipIf(!corpus)(
  'keeps the split washer gap and rise in the selectable helical boundaries',
  async () => {
    const code = await readFile(
      path.join(
        corpus!,
        'corpus/modeling-app-samples/split-washer-spring-version/main.kcl'
      ),
      'utf8'
    )
    const result = await modelGeometry(code)
    expect(result.volume).toBeCloseTo(Math.PI * (4 ** 2 - 2 ** 2) * 0.95, 3)
    expectClosedTopology(result, 6, 12)
    const brep =
      result.gltf.userData.gltfExtensions!.KITTYCAD_boundary_representation!
    const turns = getBodyEdges(result.gltf).flatMap(({ index }) => {
      const e = brep.edges[index]
      const c = brep.curves3D[e.curve[0]]
      if (c.type !== 'nurbs') return []
      const p = sampleEdge(e, c, brep.vertices)
      if (p instanceof Error) throw p
      return p.some((point) => point.distanceTo(p[0]) > 0.003) ? [p] : []
    })
    expect(turns).toHaveLength(4)
    for (const points of turns) {
      const a = points[0],
        b = points.at(-1)!
      expect(Math.abs(b.y - a.y) * 1000).toBeCloseTo(1, 3)
      const radius = Math.hypot(a.x, a.z)
      const end = b.y > a.y ? b : a
      expect(Math.atan2(-end.z, end.x)).toBeCloseTo(-Math.PI / 10, 3)
      expect(
        Math.max(
          ...points.map((p) => Math.abs(Math.hypot(p.x, p.z) - radius))
        ) * 1000
      ).toBeLessThan(0.003)
    }
  }
)

it('keeps both caps on a clockwise helical sweep around an extruded cylinder', async () => {
  const result = await modelGeometry(`@settings(kclVersion = 3.0)
base = sketch(on = XY) {
  rim = circle(center = [0mm,0mm], start = [5mm,0mm])
}
cyl = extrude(region(segments = [base.rim]), length = 10mm)
rail = helix(cylinder = cyl, revolutions = 1.25, angleStart = 0deg, ccw = false)
wire = sketch(on = XZ) {
  c = circle(center = [5mm,0mm], start = [6mm,0mm])
}
spring = sweep(region(segments = [wire.c]), path = rail)
hide(cyl)
endPlane = planeOf(spring, face = END)`)
  expectClosedTopology(result, 3, 2)
  expect(result.volume).toBeCloseTo(Math.PI * 2 * Math.PI * 5 * 1.25, 1)
  const brep =
    result.gltf.userData.gltfExtensions!.KITTYCAD_boundary_representation!
  const rims = getBodyEdges(result.gltf).map(({ index }) => {
    const edge = brep.edges[index]
    const points = sampleEdge(edge, brep.curves3D[edge.curve[0]], brep.vertices)
    if (points instanceof Error) throw points
    return points
  })
  // After five clockwise quarter turns the upper cap lies on the negative
  // KCL Y axis, which is positive Z in the exported GLB.
  const top = rims.find((points) => points.every((p) => p.y > 0.008))!
  expect(top.length).toBeGreaterThan(2)
  expect(Math.min(...top.map((p) => p.z)) * 1000).toBeCloseTo(4, 1)
  expect(Math.max(...top.map((p) => p.z)) * 1000).toBeCloseTo(6, 1)
})

it.skipIf(!corpus)(
  'cuts the full helical groove into the inner-thread bore',
  async () => {
    const code = await readFile(
      path.join(corpus!, 'corpus/modeling-app-samples/inner-thread/main.kcl'),
      'utf8'
    )
    const result = await modelGeometry(code)
    const tube = Math.PI * (5 ** 2 - 4 ** 2) * 10
    // Integrate the 0.5 mm wide groove over a 1.1 mm pitch. The cutter
    // starts centered on the bottom cap and runs past the top of the tube.
    const axialCoverage = (10 * 0.5 - 0.25 ** 2 / 2) / 1.1
    const removed = Math.PI * (4.25 ** 2 - 4 ** 2) * axialCoverage
    expect(result.volume).toBeCloseTo(tube - removed, 2)
    expectClosedTopology(result, 17, 43)
  }
)

function singleRegion(index: number) {
  return `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  guide = line(start = [0mm, 0mm], end = [2mm, 0mm], construction = true)
  circle(center = [0mm, 0mm], start = [2mm, 0mm])
}
body = extrude(region(segments = [profile.guide], intersectionIndex = ${index}), length = 3mm)`
}

it.each([-1, 0])(
  'selects the only bounded region by index %i from a construction line',
  async (index) => {
    const result = await modelGeometry(singleRegion(index))
    expect(result.volume).toBeCloseTo(12 * Math.PI)
    expectClosedTopology(result, 3, 2)
  }
)

it('rejects an out-of-range index even with only one region', async () => {
  await expect(modelGeometry(singleRegion(1))).rejects.toThrow(
    /intersection index/
  )
})

function rectangleWithStroke(end: number) {
  return `@settings(kclVersion = 3.0)
outline = sketch(on = XY) {
  circle(center = [10mm, 0mm], start = [11mm, 0mm])
  spur = line(start = [0mm, 0mm], end = [0mm, ${end}mm])
  bottom = line(start = [0mm, -2mm], end = [4mm, -2mm])
  line(start = [4mm, -2mm], end = [4mm, 2mm])
  line(start = [4mm, 2mm], end = [-4mm, 2mm])
  line(start = [-4mm, 2mm], end = [-4mm, -2mm])
  line(start = [-4mm, -2mm], end = [0mm, -2mm])
}
body = extrude(region(segments = [outline.spur, outline.bottom]), length = 3mm)`
}

it('selects a region at an internal stroke junction without extruding the stroke', async () => {
  const result = await modelGeometry(rectangleWithStroke(-2))
  expect(result.volume).toBeCloseTo(96, 5)
  expectClosedTopology(result, 7, 15)
})

it('rejects a detached internal stroke as a boundary junction', async () => {
  await expect(modelGeometry(rectangleWithStroke(-1))).rejects.toThrow(
    /Ambiguous or missing/
  )
})

function almostClosedRectangle(gap: number) {
  return `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  line(start = [0mm, 0mm], end = [10mm, 0mm])
  line(start = [10mm, ${gap}mm], end = [10mm, 4mm])
  line(start = [10mm, 4mm], end = [0mm, 4mm])
  line(start = [0mm, 4mm], end = [0mm, 0mm])
}
body = extrude(region(point = [5mm, 2mm], sketch = profile), length = 3mm)`
}

it('joins solved sketch endpoints a few nanometers apart and retains all four walls', async () => {
  const result = await modelGeometry(almostClosedRectangle(0.000012))
  expect(result.volume).toBeCloseTo(120, 3)
  expectClosedTopology(result, 6, 12)
})

it('joins an 80 nm gap but leaves a 120 nm gap open', async () => {
  const result = await modelGeometry(almostClosedRectangle(0.00008))
  expect(Math.abs(result.volume! - 120)).toBeLessThan(10 * 3 * 0.00008)
  expectClosedTopology(result, 6, 12)
  await expect(modelGeometry(almostClosedRectangle(0.00012))).rejects.toThrow(
    /strictly inside/
  )
})

it('leaves a one-micron opening in a sketch unbounded', async () => {
  await expect(modelGeometry(almostClosedRectangle(0.001))).rejects.toThrow(
    /strictly inside/
  )
})

it.skipIf(!corpus)(
  'joins all 21 spur gear teeth and keeps each involute flank pickable',
  async () => {
    const code = await readFile(
      path.join(
        corpus!,
        'corpus/modeling-app-sketch-v1-samples/spur-gear/main.kcl'
      ),
      'utf8'
    )
    const result = await modelGeometry(code)
    expectClosedTopology(result, 91, 267)
    const brep =
      result.gltf.userData.gltfExtensions!.KITTYCAD_boundary_representation!
    const flanks = getBodyEdges(result.gltf).flatMap(({ index }) => {
      const edge = brep.edges[index]
      const curve = brep.curves3D[edge.curve[0]]
      if (curve.type !== 'nurbs') return []
      const samples = sampleEdge(edge, curve, brep.vertices)
      if (samples instanceof Error) throw samples
      return [samples]
    })
    // Two flanks per tooth, repeated on the top and bottom of the extrusion.
    expect(flanks).toHaveLength(21 * 2 * 2)
    const pitch = (21 * 1.5) / 2
    const base = pitch * Math.cos((14 * Math.PI) / 180)
    const tip = pitch + 1.5
    const t = Math.sqrt((tip / base) ** 2 - 1)
    const angle = t - Math.atan(t)
    const chord = Math.hypot(
      tip * Math.cos(angle) - base,
      tip * Math.sin(angle)
    )
    const roots = []
    for (const flank of flanks) {
      const radii = flank.map((p) => Math.hypot(p.x, p.z) * 1000)
      roots.push(Math.min(...radii))
      expect(Math.max(...radii)).toBeCloseTo(tip, 4)
      expect(flank[0].distanceTo(flank.at(-1)!) * 1000).toBeCloseTo(chord, 4)
    }
    // The reverse flank starts at the sample's explicit 160°/21 tip.
    // That shifts its root slightly inwards relative to the base circle.
    roots.sort((a, b) => a - b)
    expect(roots.slice(0, 42)).toEqual(
      Array(42).fill(expect.closeTo(15.27064051, 5))
    )
    expect(roots.slice(42)).toEqual(Array(42).fill(expect.closeTo(base, 5)))
  }
)

it('twists a section around a displaced center while extruding downward', async () => {
  const result = await modelGeometry(`@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  line(start = [4mm,0mm], end = [6mm,0mm])
  line(start = [6mm,0mm], end = [6mm,1mm])
  line(start = [6mm,1mm], end = [4mm,1mm])
  line(start = [4mm,1mm], end = [4mm,0mm])
}
part = extrude(region(point = [5mm,0.5mm], sketch = profile), length = -10mm, twistAngle = 90deg, twistAngleStep = 5deg, twistCenter = [2mm,0mm])
cap = planeOf(part, face = END)`)
  expectClosedTopology(result, 6, 12)
  expect(result.volume).toBeCloseTo(20, 1)
  const brep =
    result.gltf.userData.gltfExtensions!.KITTYCAD_boundary_representation!
  const top = brep.vertices
    .filter(([, y]) => Math.abs(y + 0.01) < 1e-7)
    .map(([x, , z]) => [Math.round(x * 1000), Math.round(-z * 1000)])
  expect(top).toHaveLength(4)
  expect(top).toEqual(
    expect.arrayContaining([
      [2, 2],
      [2, 4],
      [1, 4],
      [1, 2],
    ])
  )
})

it('lofts a pipe with a tapered bore and four pickable rims', async () => {
  const result = await modelGeometry(`@settings(kclVersion = 3.0)
a = sketch(on = XY) {
  circle(center = [0mm,0mm], start = [5mm,0mm])
  circle(center = [0mm,0mm], start = [1mm,0mm])
}
b = sketch(on = offsetPlane(XY, offset = 6mm)) {
  circle(center = [0mm,0mm], start = [5mm,0mm])
  circle(center = [0mm,0mm], start = [2mm,0mm])
}
lower = region(point = [3mm,0mm], sketch = a)
upper = region(point = [3mm,0mm], sketch = b)
pipe = loft([lower,upper])
endCap=planeOf(pipe, face = END)`)
  expectClosedTopology(result, 4, 4)
  expect(result.volume).toBeCloseTo(Math.PI * (25 * 6 - 2 * (1 + 2 + 4)), 2)
})

it.each(['offsetPlane(YZ, offset = 3mm)', 'axisGuide.segment'])(
  'keeps the mirrored post independently pickable across %s',
  async (across) => {
    const result = await modelGeometry(`${post}
axisGuide = sketch(on = XY) {
  segment = line(start = [3mm,0mm], end = [6mm,0mm])
}
other = mirror3d(post, across = ${across})`)
    expectClosedTopology(result, 6, 4)
    expect(postCenters(result)).toEqual(
      expect.arrayContaining([
        [10, 0, 0],
        [10, 0, 4],
        [-4, 0, 0],
        [-4, 0, 4],
      ])
    )
    expect(result.volume).toBeCloseTo(32 * Math.PI)
  }
)

it('keeps the reflected tool solid after an explicit flip and subtraction', async () => {
  const result = await modelGeometry(`${post}
toolSketch = sketch(on = XY) {
  rim = circle(center = [-10mm,0mm], start = [-9mm,0mm])
}
tool = extrude(region(segments = [toolSketch.rim]), length = 4mm)
  |> scale(x = -1)
  |> flipSurface()
cut = subtract(post,tools = [tool])`)
  expectClosedTopology(result, 4, 4)
  expect(result.volume).toBeCloseTo(12 * Math.PI)
})

it('flips a surface normal without moving either rim', async () => {
  const body = `${offsetDisk}
wall = extrude(r, length = 4mm, bodyType = SURFACE)`
  const original = await modelGeometry(body)
  const flipped = await modelGeometry(body + '\nflipSurface(wall)')
  const before = original.faces[0].geometry
  const after = flipped.faces[0].geometry
  expect(after.getAttribute('position').array).toEqual(
    before.getAttribute('position').array
  )
  const normal = (mesh: Mesh) =>
    new Vector3().fromBufferAttribute(mesh.geometry.getAttribute('normal'), 0)
  expect(normal(original.faces[0]).dot(normal(flipped.faces[0]))).toBeCloseTo(
    -1
  )
})

it.each([true, false])(
  'extrudes a cubic Bézier arch with relative coordinates set to %s',
  async (relative) => {
    const engine = createOcctEngine(
      await loadOpenCascade(),
      new AbortController().signal
    )
    const send = (cmd: ModelingCmd) => {
      const cmd_id = crypto.randomUUID()
      engine.fireModelingCommandFromWasm(
        cmd_id,
        '',
        JSON.stringify({ type: 'modeling_cmd_req', cmd_id, cmd })
      )
      return cmd_id
    }
    const p = (x: number, y: number) => ({ x, y, z: 0 })
    try {
      const plane = send({
        type: 'make_plane',
        clobber: false,
        origin: p(0, 0),
        size: 10,
        x_axis: p(1, 0),
        y_axis: p(0, 1),
      })
      send({
        type: 'enable_sketch_mode',
        entity_id: plane,
        adjust_camera: false,
        animated: false,
        ortho: true,
      })
      const path = send({ type: 'start_path' })
      send({ type: 'move_path_pen', path, to: p(2, 5) })
      const point = (x: number, y: number) =>
        relative ? p(x, y) : p(2 + x, 5 + y)
      const arch = send({
        type: 'extend_path',
        path,
        segment: {
          type: 'bezier',
          relative,
          control1: point(1, 2),
          control2: point(2, 2),
          end: point(3, 0),
        },
      })
      for (const end of [p(5, 4), p(2, 4)])
        send({
          type: 'extend_path',
          path,
          segment: { type: 'line', end, relative: false },
        })
      send({ type: 'close_path', path_id: path })
      send({ type: 'extrude', target: path, distance: 4 })
      const body = engine.visibleBodies[0][1]
      // The arch is y = 6t(1-t) over a 3 mm wide, 1 mm high rectangle.
      expect(body.volume).toBeCloseTo(24, 5)
      expect(
        body.mesh.groups.filter((g) => g.info.curve_id === arch)
      ).toHaveLength(1)
    } finally {
      engine.dispose()
    }
  }
)

it.skipIf(!corpus)(
  'keeps both sides pickable when a legacy subtract2d slot splits the box',
  async () => {
    const code = await readFile(
      path.join(corpus!, 'corpus/modeling-app-sketch-v1-samples/box/main.kcl'),
      'utf8'
    )
    const split =
      code.split('// extrude')[0] +
      `
  |> subtract2d(tool = startProfile(sketch, at = [-1, -6])
    |> xLine(length = 2)
    |> yLine(length = 12)
    |> xLine(length = -2)
    |> close())
`
    const sketch = await modelGeometry(split)
    const regions = createRegionMeshes(sketch.gltf, sketch.state.artifactGraph)
    expect(regions).toHaveLength(2)
    const pick = (x: number) =>
      new Raycaster(
        new Vector3(x / 1000, 1, 0.0007),
        new Vector3(0, -1, 0)
      ).intersectObjects(regions)[0]?.object.userData.faceUuid
    expect(pick(0)).toBeUndefined()
    expect(pick(-3)).not.toBe(pick(3))
    for (const x of [-3, 3])
      expect(sketch.references.get(pick(x))?.type).toBe('region')
    const solid = await modelGeometry(
      split + 'box = extrude(profile, length = height)'
    )
    expect(solid.volume).toBeCloseTo(800)
    expectClosedTopology(solid, 12, 24)
  }
)

it.skipIf(!corpus)(
  'scales the corpus sphere twice and picks all three ellipsoid radii',
  async () => {
    const code = await readFile(
      path.join(corpus!, 'corpus/modeling-app-samples/sphere/main.kcl'),
      'utf8'
    )
    const result = await modelGeometry(
      code +
        `
ellipsoid = scale(sphere, x = 2, y = 3, z = 1)
  |> scale(x = 1, y = 1, z = 0.5)`
    )
    expectClosedTopology(result, 1, 0)
    expect(result.volume).toBeCloseTo((4 * Math.PI * 10 * 15 * 2.5) / 3)
    for (const [axis, radius] of [
      [0, 10],
      [1, 2.5],
      [2, 15],
    ]) {
      const direction = new Vector3().setComponent(axis, 1)
      const [hit] = new Raycaster(
        direction.clone().multiplyScalar(0.02),
        direction.negate()
      ).intersectObjects(result.faces)
      expect(hit.point.getComponent(axis) * 1000).toBeCloseTo(radius, 1)
    }
  }
)

it.skipIf(!corpus)(
  'cuts a scaled sphere with a box through its center',
  async () => {
    const code = await readFile(
      path.join(corpus!, 'corpus/modeling-app-samples/sphere/main.kcl'),
      'utf8'
    )
    const result = await modelGeometry(
      code +
        `
ellipsoid = scale(sphere, x = 2, y = 3, z = 0.5)
square = sketch(on = XY) {
  line(start = [-20mm,-20mm], end = [20mm,-20mm])
  line(start = [20mm,-20mm], end = [20mm,20mm])
  line(start = [20mm,20mm], end = [-20mm,20mm])
  line(start = [-20mm,20mm], end = [-20mm,-20mm])
}
tool = extrude(region(point = [0mm,0mm], sketch = square), length = 10mm)
half = subtract(ellipsoid, tools = [tool])`
    )
    expect(result.volume).toBeCloseTo((2 * Math.PI * 10 * 15 * 2.5) / 3, 5)
    expectClosedTopology(result, 2, 2)
  }
)

it('scales a revolved ring about Y and retains both bore rims', async () => {
  const result = await modelGeometry(`
@settings(defaultLengthUnit = mm, kclVersion = 3.0)
profile = sketch(on = XY) {
  line(start = [58mm,-8mm], end = [73mm,-8mm])
  line(start = [73mm,-8mm], end = [73mm,8mm])
  line(start = [73mm,8mm], end = [58mm,8mm])
  line(start = [58mm,8mm], end = [58mm,-8mm])
}
ring = revolve(region(point = [65mm,0mm], sketch = profile), angle = 360deg, axis = Y)
bearing = scale(ring, x = 0.96, z = 0.96)
upper = edgeId(bearing, closestTo = [56mm,8mm,0mm])
lower = edgeId(bearing, closestTo = [56mm,-8mm,0mm])`)
  expectClosedTopology(result, 4, 4)
  expect(result.volume).toBeCloseTo(
    Math.PI * (73 ** 2 - 58 ** 2) * 16 * 0.96 ** 2
  )
  for (const [name, height] of [
    ['upper', 8],
    ['lower', -8],
  ] as const) {
    const { x, y, z } = queriedEdge(result, name)[0]
    expect(y).toBeCloseTo(height)
    expect(Math.hypot(x, z)).toBeCloseTo(58 * 0.96)
  }
})

it.skipIf(!corpus)(
  'scales the chamfer and wall of the corpus cylinder independently along the axis',
  async () => {
    const code = await readFile(
      path.join(corpus!, 'corpus/modeling-app-samples/cylinder/main.kcl'),
      'utf8'
    )
    const result = await modelGeometry(
      code +
        `
beveled = chamfer(cylinder, tags = getOppositeEdge(region.tags.circle1), length = 1mm)
part = scale(beveled, x = 2, y = 2, z = 3)
wall = getOppositeEdge(region.tags.circle1)
rim = edgeId(part, closestTo = [8mm,0mm,30mm])`
    )
    expectClosedTopology(result, 4, 3)
    const shoulder = queriedEdge(result, 'wall')[0]
    const top = queriedEdge(result, 'rim')[0]
    expect(shoulder.z).toBeCloseTo(27)
    expect(Math.hypot(shoulder.x, shoulder.y)).toBeCloseTo(10)
    expect(top.z).toBeCloseTo(30)
    expect(Math.hypot(top.x, top.y)).toBeCloseTo(8)
  }
)

it('preserves the quarter ellipse and side edges of a stretched circular sector', async () => {
  const result = await modelGeometry(`
@settings(defaultLengthUnit = mm, kclVersion = 3.0)
sector = sketch(on = XY) {
  base = line(start = [0mm,0mm], end = [5mm,0mm])
  bend = arc(start = [5mm,0mm], end = [0mm,5mm], center = [0mm,0mm])
  side = line(start = [0mm,5mm], end = [0mm,0mm])
}
profile = region(point = [1mm,1mm], sketch = sector)
part = extrude(profile,length = 4mm)
  |> scale(x = 2, y = 1.5, z = 0.5)
  |> scale(y = 2)
rim = getOppositeEdge(profile.tags.bend)
rail = edgeId(part, closestTo = [10mm,0mm,1mm])`)
  expectClosedTopology(result, 5, 9)
  expect(result.volume).toBeCloseTo((Math.PI * 10 * 15 * 2) / 4)
  const arc = queriedEdge(result, 'rim')
  expect(arc.length).toBeGreaterThan(2)
  for (const { x, y, z } of arc) {
    expect(z).toBeCloseTo(2)
    expect(x).toBeGreaterThanOrEqual(-1e-6)
    expect(y).toBeGreaterThanOrEqual(-1e-6)
    expect((x / 10) ** 2 + (y / 15) ** 2).toBeCloseTo(1, 3)
  }
  const rail = queriedEdge(result, 'rail')
  expect(rail[0].distanceTo(rail.at(-1)!)).toBeCloseTo(2)
  expect(rail[0].x).toBeCloseTo(10)
})

it('scales a ring into an elliptical tube with four selectable rims', async () => {
  const result = await modelGeometry(`${nested}
ring = extrude(region(segments = [profile.outer]), length = 4mm)
scaled = scale(ring, x = 2, y = 3, z = 0.5)`)
  expectClosedTopology(result, 4, 4)
  expect(result.volume).toBeCloseTo(84 * Math.PI * 6 * 2)
  const brep =
    result.gltf.userData.gltfExtensions!.KITTYCAD_boundary_representation!
  const axes = getBodyEdges(result.gltf).map(({ index }) => {
    const edge = brep.edges[index]
    const points = sampleEdge(edge, brep.curves3D[edge.curve[0]], brep.vertices)
    if (points instanceof Error) throw points
    return ['x', 'z'].map((k) =>
      Math.round(
        1000 * Math.max(...points.map((p) => Math.abs(k === 'x' ? p.x : p.z)))
      )
    )
  })
  expect(axes.sort()).toEqual([
    [20, 30],
    [20, 30],
    [8, 12],
    [8, 12],
  ])
})

it('recovers circular rims after inverse stretches of an offset cylinder', async () => {
  const result = await modelGeometry(`${offsetDisk}
post = extrude(r, length = 4mm)
  |> scale(x = 2, y = 0.5, z = 1)
  |> scale(x = 0.5, y = 2, z = 1)`)
  expectClosedTopology(result, 3, 2)
  expect(result.volume).toBeCloseTo(16 * Math.PI)
  expect(postCenters(result)).toEqual(
    expect.arrayContaining([
      [10, 0, 0],
      [10, 0, 4],
    ])
  )
})

it('resolves body-local edge and face indices on a second elliptical post', async () => {
  const result = await modelGeometry(`${offsetDisk}
post = extrude(r,length = 4mm)
copy = clone(post) |> scale(x = 2,y = 3,z = 1)
rim = edgeId(copy,index = 1)
cap = faceId(copy,index = 2)`)
  const brep =
    result.gltf.userData.gltfExtensions!.KITTYCAD_boundary_representation!
  expect(result.state.variables.rim).toMatchObject({
    value: brep.edges[3].extras.KITTYCAD.uuid,
  })
  expect(result.state.variables.cap).toMatchObject({
    value: 'face_id_' + brep.faces[5].extras.KITTYCAD.uuid.replaceAll('-', '_'),
  })
})

it.each(['edgeId(post, index = 2)', 'faceId(post, index = 3)'])(
  'rejects a missing cylinder index in %s',
  async (query) => {
    await expect(
      modelGeometry(`${offsetDisk}
post = extrude(r, length = 4mm)
pick = ${query}`)
    ).rejects.toThrow(/requested index/)
  }
)

it.each([
  ['[500mm, 20mm, -7mm]', -7],
  ['offsetPlane(XY, offset = 12mm)', 12],
  ['{ direction = [1, 0, 1], origin = [0mm, 0mm, 3mm] }', 13],
] as const)(
  'extrudes an offset disk to reference %s',
  async (target, height) => {
    const result = await modelGeometry(`${offsetDisk}
post = extrude(r,to = ${target})`)
    expectClosedTopology(result, 3, 2)
    expect(result.volume).toBeCloseTo(4 * Math.PI * Math.abs(height))
    expect(postCenters(result)).toEqual(
      expect.arrayContaining([
        [10, 0, 0],
        [10, 0, height],
      ])
    )
  }
)

it.skipIf(!corpus)(
  'cuts matching crash-box mounting holes using a plane or a tagged face',
  async () => {
    const volumes = []
    for (const source of [
      'modeling-app-samples',
      'modeling-app-sketch-v1-samples',
    ]) {
      const code = await readFile(
        path.join(corpus!, 'corpus', source, 'crash-box/main.kcl'),
        'utf8'
      )
      const result = await modelGeometry(code)
      expectClosedTopology(result, 33, 92)
      volumes.push(result.volume)
    }
    expect(volumes[0]).toBeCloseTo(volumes[1]!, 3)
  }
)

it('rejects a reference extrusion along a parallel axis', async () => {
  await expect(
    modelGeometry(`${offsetDisk}
post = extrude(r, to = { direction = [0, 0, 1], origin = [3mm, 0mm, 0mm] })`)
  ).rejects.toThrow(/parallel to the extrusion direction/)
})

it('keeps both cylindrical walls pickable after deleting the annular caps', async () => {
  const result = await modelGeometry(`${nested}
ring = extrude(region(segments = [profile.outer]),length = 4mm)
walls = deleteFace(ring,faceIndices = [2,3])
moved = translate(walls,z = 5mm)`)
  expect(result.volume).toBeUndefined()
  expect(result.faces).toHaveLength(2)
  for (const face of result.faces)
    expect(face.material).toMatchObject({ side: DoubleSide })
  const edges = getBodyEdges(result.gltf)
  expect(edges).toHaveLength(4)
  expect(new Set(edges.map((e) => e.uuid)).size).toBe(4)
  for (const { uuid } of edges) {
    const ref = result.references.get(uuid!)
    expect(ref?.type === 'edge' && ref.side_faces).toHaveLength(1)
  }
  expect(
    postCenters(result)
      .map((p) => p[2])
      .sort()
  ).toEqual([5, 5, 9, 9])
})

it('extrudes separate strokes into independently pickable sheets with a shared extent', async () => {
  const result = await modelGeometry(`@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
 a = line(start = [0mm, 0mm], end = [10mm, 0mm])
 b = line(start = [0mm, 5mm], end = [10mm, 5mm])
}
sheets = extrude([profile.a, profile.b], length = 6mm, symmetric = true, bodyType = SURFACE)`)
  expect(result.volume).toBeUndefined()
  expect(result.faces).toHaveLength(2)
  expect(new Set(result.faces.map((f) => f.userData.faceUuid)).size).toBe(2)
  expect(getBodyEdges(result.gltf)).toHaveLength(8)
  for (const face of result.faces) {
    face.geometry.computeBoundingBox()
    expect(face.geometry.boundingBox!.min.y).toBeCloseTo(-0.003, 6)
    expect(face.geometry.boundingBox!.max.y).toBeCloseTo(0.003, 6)
    expect(face.material).toMatchObject({ side: DoubleSide })
  }
})

it.skipIf(!corpus)(
  'draws selectable GD&T labels attached to OpenCascade geometry',
  async () => {
    const { MbdRenderer } = await import(
      '@src/clientSideScene/localRenderer/mbd/MbdRenderer'
    )
    const { Themes } = await import('@src/lib/theme')
    const result = await modelGeometry(
      (await faceBox()).replace('@settings(', '@settings(kclVersion = 3.0, ') +
        `
gdt::datum(face = footprintRegion.tags.line3, name = "A", framePlane = XZ)
gdt::flatness(faces = [footprintRegion.tags.line1], tolerance = 0.001mm, precision = 3, framePlane = XY)
gdt::distance(
  from = getCommonEdge(faces = [footprintRegion.tags.line1, footprintRegion.tags.line4]),
  to = getCommonEdge(faces = [footprintRegion.tags.line4, footprintRegion.tags.line3]),
  tolerance = 0.1mm,
  framePlane = XY,
)
gdt::annotation(faces = [footprintRegion.tags.line4], annotation = "BREAK ALL SHARP EDGES", framePosition = [100,-100])`
    )
    const annotations = [...result.state.artifactGraph.values()].filter(
      (a) => a.type === 'gdtAnnotation'
    )
    expect(annotations).toHaveLength(4)
    const renderer = new MbdRenderer(Themes.Light)
    try {
      renderer.setGeometry(result.gltf)
      await renderer.update(result.state.artifactGraph, {})
      const picked = new Set(
        renderer.getPickTargets().map((target) => target.userData.annotationId)
      )
      expect(picked).toEqual(new Set(annotations.map((a) => a.id)))
      for (const id of picked)
        expect(result.references.get(id)).toEqual({
          type: 'annotation',
          annotation_id: id,
        })
    } finally {
      renderer.dispose()
    }
  }
)

it.skipIf(!corpus).each([
  { tail: 'yLine(length = -width - 1)', strokes: 5 },
  { tail: 'yLine(length = -width) |> xLine(length = 3)', strokes: 6 },
])(
  'keeps the legacy box solid when close retraces $tail',
  async ({ tail, strokes }) => {
    const code = await readFile(
      path.join(corpus!, 'corpus/modeling-app-sketch-v1-samples/box/main.kcl'),
      'utf8'
    )
    const edited = code.replace('|> close()', `|> ${tail} |> close()`)
    const sketch = await modelGeometry(edited.split('// extrude')[0])
    expect(sketch.gltf.userData.KITTYCAD!.sketches).toHaveLength(strokes)
    expect(
      createRegionMeshes(sketch.gltf, sketch.state.artifactGraph)
    ).toHaveLength(1)
    const result = await modelGeometry(edited)
    expect(result.volume).toBeCloseTo(1000)
    expectClosedTopology(result, 6, 12)
  }
)

it.skipIf(!corpus)(
  'extends and fillets the hook along its sweep end tangent',
  async () => {
    const code = await readFile(
      path.join(
        corpus!,
        'corpus/modeling-app-sketch-v1-samples/shepherds-hook-bolt/main.kcl'
      ),
      'utf8'
    )
    const result = await modelGeometry(
      code.split('// Create the threaded end')[0]
    )
    // The 12 mm hook ends at 150 degrees. Its tip extends 6 mm tangentially.
    const angle = (150 * Math.PI) / 180
    expect(postCenters(result)).toContainEqual([
      Math.round(12 * Math.cos(angle) - 6 * Math.sin(angle)),
      0,
      Math.round(12 * Math.sin(angle) + 6 * Math.cos(angle)),
    ])
    expectClosedTopology(result, 7, 6)
  }
)

it.skipIf(!corpus)(
  'rounds the four enclosure lip corners without cutting into the lid plate',
  async () => {
    const code = await readFile(
      path.join(corpus!, 'corpus/modeling-app-samples/enclosure/main.kcl'),
      'utf8'
    )
    const square = await modelGeometry(
      code.slice(0, code.lastIndexOf('|> fillet('))
    )
    const rounded = await modelGeometry(code)
    // Four square corners become quarter circles through the 3 mm lip.
    expect(square.volume! - rounded.volume!).toBeCloseTo(
      3 * 9 ** 2 * (4 - Math.PI),
      4
    )
    expectClosedTopology(rounded, 66, 128)
  },
  30000
)

it.skipIf(!corpus)(
  'lofts the hollow turbine blade from its round root through both rotated airfoils',
  async () => {
    const code = await readFile(
      path.join(
        corpus!,
        'corpus/modeling-app-sketch-v1-samples/wind-turbine-blade-root-inserts/main.kcl'
      ),
      'utf8'
    )
    const blade =
      code.slice(0, code.indexOf('baseExtrude =')) +
      code.slice(
        code.indexOf('baseEnd ='),
        code.indexOf('loft([baseEnd, blade01, blade02])')
      ) +
      'loft([baseEnd, blade01, blade02])'
    const result = await modelGeometry(blade)
    const brep =
      result.gltf.userData.gltfExtensions!.KITTYCAD_boundary_representation!
    expect(brep.faces.filter((face) => face.loops.length === 2)).toHaveLength(2)
    const solidEdges = new Set(
      brep.faces.flatMap((face) =>
        face.loops.flatMap(([i]) => brep.loops[i].edges.map(([edge]) => edge))
      )
    )
    expectClosedTopology(result, brep.faces.length, solidEdges.size)
  }
)

it('enters the default XY plane and resolves a picked disk to its KCL circle for Extrude', async () => {
  const { openBackend } = await import('@src/lib/openCascade/backend')
  const { getEventForQueryEntityTypeWithPoint } = await import(
    '@src/lib/selections'
  )
  const settings = createTestSettings()
  const backend = await openBackend(settings, new AbortController().signal)
  const wasm = loadAndInitialiseWasmInstance(
    'rust/kcl-wasm-lib/pkg/kcl_wasm_lib_bg.wasm'
  )
  const runtime = await createKclRuntime(wasm, backend.engine, () =>
    jsAppSettings(settings.current.peek())
  )
  const src = '/main.kcl'
  const run = (code: string) =>
    runtime.execute({
      src,
      files: new Map([[src, new TextEncoder().encode(code)]]),
    })
  try {
    const blank = await run('@settings(kclVersion = 3.0)')
    const send = (cmd: ModelingCmd) =>
      backend.manager.sendSceneCommand({
        type: 'modeling_cmd_req',
        cmd_id: crypto.randomUUID(),
        cmd,
      })
    await send({
      type: 'enable_sketch_mode',
      entity_id: blank.defaultPlanes!.xy,
      ortho: true,
      adjust_camera: false,
      animated: false,
    })
    expect(await send({ type: 'get_sketch_mode_plane' })).toMatchObject({
      resp: {
        data: { modeling_response: { data: { z_axis: { x: 0, y: 0, z: 1 } } } },
      },
    })
    await send({ type: 'sketch_mode_disable' })
    const state = await run(`@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  rim = circle(center = [0mm, 0mm], start = [10mm, 0mm])
}`)
    const files = await backend.exportModel({
      type: 'gltf',
      storage: 'binary',
      presentation: 'compact',
      tessellation: { mode: 'visual' },
      extras: ['geometry_uuids', 'sketches', 'regions'],
    })
    const gltf = (await new GLTFLoader().parseAsync(
      files![0].contents.slice().buffer,
      ''
    )) as KITTYCAD_GLTF
    const meshes = createRegionMeshes(gltf, state.artifactGraph)
    const [hit] = new Raycaster(
      new Vector3(0.003, 1, 0.001),
      new Vector3(0, -1, 0)
    ).intersectObjects(meshes)
    const region_id = hit.object.userData.faceUuid
    const segment = gltf.userData.KITTYCAD!.sketches![0].segmentId
    const response = await send({
      type: 'query_entity_type',
      entity_id: region_id,
    })
    if (!isModelingResponse(response)) throw new Error('Missing pick response')
    const query = response.resp.data.modeling_response
    if (query.type !== 'query_entity_type')
      throw new Error('Expected picked entity')
    const event = await getEventForQueryEntityTypeWithPoint(
      { reference: query.data.reference },
      {
        engineCommandManager: backend.manager,
        kclManager: {
          ast: runtime.ast.peek()!,
          artifactGraph: state.artifactGraph,
        },
        rustContext: { defaultPlanes: state.defaultPlanes },
        wasmInstance: await wasm,
      }
    )
    expect(event).toMatchObject({
      type: 'Set selection',
      data: {
        selectionType: 'engineRegionSelection',
        selection: {
          id: region_id,
          resolvableIntersectionInfo: {
            segment,
            intersection_segment: segment,
            intersection_index: 0,
            intersection_count: 1,
          },
        },
      },
    })
  } finally {
    await runtime.dispose()
    backend.dispose()
  }
})

it('keeps both circles and three selectable regions when constraints give them a shared start', async () => {
  const { gltf, state } = await modelGeometry(sharedCircles)
  expect(gltf.userData.KITTYCAD!.sketches).toHaveLength(2)
  const meshes = createRegionMeshes(gltf, state.artifactGraph)
  expect(meshes).toHaveLength(3)
  const picks = [-1, 3, 5].map((x) => {
    const hits = new Raycaster(
      new Vector3(x / 1000, 1, 0.0002),
      new Vector3(0, -1, 0)
    ).intersectObjects(meshes)
    expect(hits).toHaveLength(1)
    return hits[0].object.userData.faceUuid
  })
  expect(new Set(picks).size).toBe(3)
})

it('keeps the pen at the shared start of a full turn between two lines', async () => {
  const { gltf, state } = await modelGeometry(`@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  line(start = [9mm, 0mm], end = [5mm, 0mm])
  circle(start = [5mm, 0mm], center = [0mm, 0mm])
  line(start = [5mm, 0mm], end = [5mm, 7mm])
}`)
  const strokes = gltf.userData.KITTYCAD!.sketches!
  expect(strokes).toHaveLength(3)
  const brep = gltf.userData.gltfExtensions!.KITTYCAD_boundary_representation!
  const endpointDistances = strokes.map((stroke) => {
    const edge = brep.edges[stroke.edge]
    const points = sampleEdge(edge, brep.curves3D[edge.curve[0]], brep.vertices)
    if (points instanceof Error) throw points
    return points[0].distanceTo(points.at(-1)!) * 1000
  })
  expect(endpointDistances).toEqual([
    expect.closeTo(4),
    expect.closeTo(0),
    expect.closeTo(7),
  ])
  expect(createRegionMeshes(gltf, state.artifactGraph)).toHaveLength(1)
})

it('retains each split region selection and extrudes the picked area after KCL replay', async () => {
  const { openBackend } = await import('@src/lib/openCascade/backend')
  const { getEventForQueryEntityTypeWithPoint, handleSelectionBatch } =
    await import('@src/lib/selections')
  const { insertRegionVariablesAndOffsetPathToNode } = await import(
    '@src/lang/modifyAst'
  )
  const { recast } = await import('@src/lang/wasm')
  const settings = createTestSettings()
  const backend = await openBackend(settings, new AbortController().signal)
  const wasm = loadAndInitialiseWasmInstance(
    'rust/kcl-wasm-lib/pkg/kcl_wasm_lib_bg.wasm'
  )
  const runtime = await createKclRuntime(wasm, backend.engine, () =>
    jsAppSettings(settings.current.peek())
  )
  const code = splitCircles
  try {
    const src = '/main.kcl'
    const state = await runtime.execute({
      src,
      files: new Map([[src, new TextEncoder().encode(code)]]),
    })
    const files = await backend.exportModel({
      type: 'gltf',
      storage: 'binary',
      presentation: 'compact',
      tessellation: { mode: 'visual' },
      extras: ['geometry_uuids', 'sketches', 'regions'],
    })
    const gltf = (await new GLTFLoader().parseAsync(
      files![0].contents.slice().buffer,
      ''
    )) as KITTYCAD_GLTF
    const { artifactGraph, defaultPlanes } = state
    const meshes = createRegionMeshes(gltf, artifactGraph)
    expect(meshes).toHaveLength(4)
    const send = (cmd: ModelingCmd) =>
      backend.manager.sendSceneCommand({
        type: 'modeling_cmd_req',
        cmd_id: crypto.randomUUID(),
        cmd,
      })
    const wasmInstance = await wasm
    const ast = runtime.ast.peek()!
    const xs = [-3.5, 0, 3, 5]
    const ray = (x: number) =>
      new Raycaster(new Vector3(x / 1000, 1, 0.0002), new Vector3(0, -1, 0))
    const picked = new Set<string>()
    for (const x of xs) {
      const [hit] = ray(x).intersectObjects(meshes)
      const id = hit.object.userData.faceUuid
      picked.add(id)
      const response = await send({ type: 'query_entity_type', entity_id: id })
      if (!isModelingResponse(response))
        throw new Error('Missing pick response')
      const query = response.resp.data.modeling_response
      if (query.type !== 'query_entity_type')
        throw new Error('Expected picked entity')
      const event = await getEventForQueryEntityTypeWithPoint(
        { reference: query.data.reference },
        {
          engineCommandManager: backend.manager,
          kclManager: { ast, artifactGraph },
          rustContext: { defaultPlanes },
          wasmInstance,
        }
      )
      if (
        event?.type !== 'Set selection' ||
        event.data.selectionType !== 'engineRegionSelection'
      )
        throw new Error('Expected an editable region')
      const { selection } = event.data
      const { engineEvents } = handleSelectionBatch({
        selections: { graphSelections: [], otherSelections: [selection] },
        artifactGraph,
        code,
        ast,
        systemDeps: {
          engineCommandManager: backend.manager,
          sceneEntitiesManager: { activeSegments: {} },
          wasmInstance,
        },
      })
      for (const command of engineEvents)
        await backend.manager.sendSceneCommand(command)
      expect(await send({ type: 'select_get' })).toMatchObject({
        resp: { data: { modeling_response: { data: { entity_ids: [id] } } } },
      })
      const modifiedAst = structuredClone(ast)
      const refs = insertRegionVariablesAndOffsetPathToNode({
        engineRegions: [selection],
        modifiedAst,
        artifactGraph,
        wasmInstance,
      })
      if (refs instanceof Error) throw refs
      const [ref] = refs
      if (ref.type !== 'Name') throw new Error('Expected a region variable')
      const source = recast(modifiedAst, wasmInstance)
      if (source instanceof Error) throw source
      expect(source).toContain('region(segments = ')
      const solid = await modelGeometry(
        source + '\nbody = extrude(' + ref.name.name + ', length = 2mm)'
      )
      expect(
        xs.filter((px) => ray(px).intersectObjects(solid.faces).length)
      ).toEqual([x])
    }
    expect(picked.size).toBe(4)
  } finally {
    await runtime.dispose()
    backend.dispose()
  }
}, 25000)

it('extrudes the flat cap directly from a symmetric split region', async () => {
  const code =
    splitCircles +
    `
hidden001 = hide(sketch001)
region001 = region(point = [-2.7125032mm, -0.1413504mm], sketch = sketch001)
extrude001 = extrude([region001], length = 5, symmetric = true, tagEnd = $top)`
  const base = await modelGeometry(code)
  const extended = await modelGeometry(
    code + '\nnext = extrude([top], length = 2mm)'
  )
  expect(extended.volume).toBeCloseTo((base.volume! * 7) / 5, 4)
})

it.each([
  ['CCW', -3.5],
  ['CW', 0],
] as const)(
  'walks the line to its last circle crossing and picks the %s side',
  async (direction, x) => {
    const code = splitCircles.replace('  line(', '  divider = line(')
    const result = await modelGeometry(
      code +
        `
r = region(segments = [sketch001.divider, sketch001.circle1], direction = ${direction})
body = extrude(r, length = 2mm)`
    )
    const hits = [-3.5, 0, 3, 5].filter(
      (px) =>
        new Raycaster(
          new Vector3(px / 1000, 1, 0.0002),
          new Vector3(0, -1, 0)
        ).intersectObjects(result.faces).length
    )
    expect(hits).toEqual([x])
  }
)

it('validates a revised through-hole locally after a failed candidate', async () => {
  const wasm = await loadAndInitialiseWasmInstance(
    'rust/kcl-wasm-lib/pkg/kcl_wasm_lib_bg.wasm'
  )
  const oc = await loadOpenCascade()
  const config = JSON.stringify(
    jsAppSettings(createTestSettings().current.peek())
  )
  const run = (source: string) => previewKcl(source, oc, config, () => {}, wasm)
  const source = `@settings(kclVersion = 3.0, defaultLengthUnit = mm)
s = sketch(on = XY) {
 a = line(start = [-10mm,-10mm], end = [10mm,-10mm])
 b = line(start = [10mm,-10mm], end = [10mm,10mm])
 c = line(start = [10mm,10mm], end = [-10mm,10mm])
 d = line(start = [-10mm,10mm], end = [-10mm,-10mm])
}
base = extrude(region(segments = [s.a,s.b,s.c,s.d]), length = 10mm)
t = sketch(on = XY) {
 rim = circle(center = [0mm,0mm], start = [3mm,0mm])
}
tool = extrude(region(segments = [t.rim]), length = 12mm)
part = subtract(base, tools = [tool])`
  const withImport = source
    .replace('s = sketch', 'import height from "dims.kcl"\ns = sketch')
    .replace('length = 10mm', 'length = height')
  expect((await run(withImport)).status).toBe('error')
  const imported = await previewKcl(withImport, oc, config, () => {}, wasm, {
    imports: {
      'dims.kcl': '@settings(kclVersion = 3.0)\nexport height = 10mm\n',
    },
  })
  expect(imported.geometry?.volumeMm3).toBeCloseTo((400 - Math.PI * 9) * 10, 6)
  const failed = await run(
    source.replace('tools = [tool]', 'tools = [missingTool]')
  )
  expect(failed.status).toBe('error')
  expect(failed.diagnostics.join(' ')).toContain('missingTool')
  for (const radius of [3, 4]) {
    const result = await run(source.replace('3mm', radius + 'mm'))
    expect(result).toMatchObject({
      status: 'success',
      geometry: { bodies: 1, faces: 7, edges: 14 },
    })
    expect(result.geometry?.volumeMm3).toBeCloseTo(
      (400 - Math.PI * radius ** 2) * 10,
      6
    )
  }
})

it('offers Zookeeper local previews only while OpenCascade is selected', async () => {
  const registry = new Registry()
  const settings = createTestSettings()
  const settle = () =>
    waitForProjectShellSettled(registry, new AbortController().signal)
  try {
    await registry.configure([
      kclEditorsExtension,
      editorsExtension,
      executorsExtension,
      openCascade,
      provide(settingsService, settings),
    ])
    const commands = () =>
      registry.get(zookeeperCommandsFacet).map((c) => c.definition.id)
    await settle()
    expect(commands()).not.toContain('kcl.execute')
    expect(commands()).not.toContain('kcl.snapshot')
    settings.current.peek().modeling.kclEngine.user = 'opencascade'
    await settle()
    expect(commands()).toContain('kcl.execute')
    expect(commands()).toContain('kcl.snapshot')
    settings.current.peek().modeling.kclEngine.user = 'zoo'
    await settle()
    expect(commands()).not.toContain('kcl.execute')
    expect(commands()).not.toContain('kcl.snapshot')
  } finally {
    await registry.dispose()
  }
})
