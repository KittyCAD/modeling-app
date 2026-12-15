import '@src/lib/projectSession/next/testFeature'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { provide, Registry } from 'plankton'
import init from 'replicad-opencascadejs'
import { act, render } from '@testing-library/react'
import { createElement } from 'react'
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

import type { SolidMesh } from '@src/lib/openCascade/geometry'
import { Mesh, Vector3, type Scene } from 'three'
import type * as Three from 'three'

const { draw } = vi.hoisted(() => ({ draw: vi.fn<(scene: Scene) => void>() }))
// Capture the Three.js geometry at the GPU boundary. The scene, controls,
// OpenCascade tessellator and Modeling binding all run normally.
vi.mock('three', async (importOriginal) => ({
  ...(await importOriginal<typeof Three>()),
  WebGLRenderer: class {
    setPixelRatio() {}
    setSize() {}
    render = draw
    dispose() {}
  },
}))

function expectSolidMesh(mesh: SolidMesh, model: string, height: number) {
  const vertices = Array.from({ length: mesh.positions.length / 3 }, (_, i) =>
    new Vector3().fromArray(mesh.positions, i * 3)
  )
  const z = vertices.map((p) => p.z)
  expect(Math.min(...z)).toBeCloseTo(0)
  expect(Math.max(...z)).toBeCloseTo(height)
  for (const p of vertices) {
    if (model === 'box') {
      expect(Math.abs(p.x)).toBeCloseTo(5)
      expect(Math.abs(p.y)).toBeCloseTo(5)
    } else expect(Math.hypot(p.x, p.y)).toBeCloseTo(5)
  }
  // Integrating the signed triangle volumes exercises the cap, wall and winding
  // independently of the B-rep mass calculation.
  let signedVolume = 0
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((n) => vertices[mesh.indices[i + n]])
    const cross = b.clone().sub(a).cross(c.clone().sub(a))
    const normal = new Vector3().fromArray(mesh.normals, mesh.indices[i] * 3)
    expect(normal.dot(cross.normalize())).toBeGreaterThan(0.95)
    signedVolume += a.dot(b.clone().cross(c)) / 6
  }
  const expected = (model === 'box' ? 100 : Math.PI * 25) * height
  expect(Math.abs(signedVolume / expected - 1)).toBeLessThan(0.005)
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
it.skipIf(!corpus).each([
  { model: 'box', area: 100, parameter: 'height' },
  { model: 'cylinder', area: Math.PI * 25, parameter: 'length' },
])(
  'draws the corpus $model and updates its mesh after an unsaved height edit',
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
      const editors = registry.required(editorsService)
      const instance = requireSuccess(
        editors.createView(editor, 'kcl.modeling')
      )
      const binding = editors.viewState(instance).peek().binding
      if (binding.type !== 'ready') throw new Error('Modeling did not bind')
      const { unmount } = render(
        createElement(binding.Component, { editor, instance, active: true })
      )
      const width = vi
        .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
        .mockReturnValue(640)
      const heightPx = vi
        .spyOn(HTMLElement.prototype, 'clientHeight', 'get')
        .mockReturnValue(480)
      try {
        for (const [expression, height] of [
          ['10', 10],
          ['1in', 25.4],
        ] as const) {
          const text = contents.replace(
            `${parameter} = 10`,
            `${parameter} = ${expression}`
          )
          draw.mockClear()
          await act(async () => {
            editor.dispatch({
              changes: { from: 0, to: editor.state.doc.length, insert: text },
            })
            await lease.executor.run(capability)
          })
          const result = lease.executor.result(capability).value
          expect(result.error).toBeUndefined()
          await vi.waitFor(() => {
            const scene = draw.mock.lastCall?.[0]
            const solid = scene?.children.find(
              (object) => object instanceof Mesh
            )
            expect(solid).toBeInstanceOf(Mesh)
            if (!(solid instanceof Mesh)) return
            const geometry = solid.geometry
            expectSolidMesh(
              {
                positions: geometry.getAttribute('position').array,
                normals: geometry.getAttribute('normal').array,
                indices: geometry.index!.array,
              },
              model,
              height
            )
          })
          expect(result.data?.volume).toBeCloseTo(area * height, 7)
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
        unmount()
        width.mockRestore()
        heightPx.mockRestore()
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
