import '@src/lib/projectSession/next/testFeature'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { provide, Registry } from 'plankton'
import init from 'replicad-opencascadejs'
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
  'measures the corpus $model and its unsaved height through the registered executor',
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
          editor.dispatch({
            changes: { from: 0, to: editor.state.doc.length, insert: text },
          })
          await lease.executor.run(capability)
          const result = lease.executor.result(capability).value
          expect(result.error).toBeUndefined()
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
