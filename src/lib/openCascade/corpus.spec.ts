import '@src/lib/projectSession/next/testFeature'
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
import { DoubleSide, Mesh, Vector3, Raycaster } from 'three'
import { assignFaceUuids } from '@src/clientSideScene/localRenderer/LocalRenderer'
import type { KITTYCAD_GLTF } from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'
import { loadOpenCascade } from '@src/lib/openCascade/load'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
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

async function modelGeometry(code: string) {
  const src = '/main.kcl'
  const result = await executeWithOpenCascade(
    { src, files: new Map([[src, new TextEncoder().encode(code)]]) },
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
  expect(faces.length).toBeGreaterThan(0)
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
  return { faces, volume: result.volume }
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
