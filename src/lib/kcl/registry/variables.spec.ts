import { Registry, provide } from 'plankton'
import { assert, beforeAll, expect, it, onTestFinished, vi } from 'vitest'
import editorsExtension from '@src/lib/editors/registry'
import { editorsService } from '@src/lib/editors/registry/contract'
import { requireSuccess } from '@src/lib/editors/testViews'
import executorsExtension from '@src/lib/executors/registry'
import {
  executorCapabilityFacet,
  executorsService,
} from '@src/lib/executors/registry/contract'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import kclExtension from '@src/lib/kcl/registry'
import * as scene from '@src/lib/kcl/scene/open'
import * as runtime from '@src/lib/kcl/execution/runtime'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import { defineBooleanExtensionSetting } from '@src/lib/settings/extensionSettings'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { settingsService } from '@src/registry/contracts/settings'
import { provideWasmPromise } from '@src/registry/contracts/wasm'
import { loadWasm } from '@src/unitTestUtils'

beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})

it('shares engine-free Variables and waits for Render after a working import changes', async () => {
  const wasm = await loadWasm()
  const registry = new Registry()
  onTestFinished(async () => {
    await registry.dispose()
    vi.restoreAllMocks()
  })
  const geometry = vi.spyOn(scene, 'openKclGeometryExecution')
  const viewport = vi.spyOn(scene, 'openKclScene')
  const mockExecution = runtime.evaluateVariables
  const evaluate = vi.spyOn(runtime, 'evaluateVariables')
  const settings = createTestSettings()
  const initial = settings.current.peek()
  initial.debug.showPanel.user = true
  const automaticallyRender = defineBooleanExtensionSetting({
    defaultValue: false,
    description: 'Automatically render changes',
  }).createSetting()
  const configured = {
    ...initial,
    textEditor: { ...initial.textEditor, automaticallyRender },
  }
  settings.current.value = configured
  await registry.configure([
    editorsExtension,
    executorsExtension,
    kclExtension,
    provide(fileOperationsService, testFileOperations),
    provide(settingsService, settings),
    provideWasmPromise(() => Promise.resolve(wasm)),
  ])
  const editors = registry.required(editorsService)
  const imported = requireSuccess(
    editors.openEditor(
      '/parameters.kcl',
      '@settings(kclVersion = 3.0)\nexport width = 2'
    )
  )
  const editor = requireSuccess(
    editors.openEditor(
      '/main.kcl',
      '@settings(kclVersion = 3.0)\nimport width from "parameters.kcl"\nanswer = width + 1'
    )
  )
  const first = requireSuccess(editors.createAreaGroup(editor, 'kcl.variables'))
  requireSuccess(editors.createAreaGroup(editor, 'kcl.variables'))
  const executor = registry
    .required(executorsService)
    .executors.peek()
    .find((e) => e.editor === editor)
  assert.isDefined(executor)
  const capabilities = registry.get(executorCapabilityFacet)
  const source = capabilities.find((c) => c.id === 'kcl.execution')
  const variables = capabilities.find((c) => c.id === 'kcl.variables')
  assert.isDefined(source)
  assert.isDefined(variables)
  const result = executor.result(variables)
  await vi.waitFor(() =>
    expect(result.peek().data?.variables).toHaveProperty('answer')
  )
  expect(evaluate).toHaveBeenCalledOnce()
  editors.closeAreaGroup(first.id)
  const end = imported.state.doc.length
  imported.dispatch({ changes: { from: end - 1, to: end, insert: '5' } })
  expect(result.peek().stale).toBe(true)
  await Promise.resolve()
  expect(evaluate).toHaveBeenCalledOnce()
  await executor.run(source)
  await vi.waitFor(() => expect(result.peek().stale).toBe(false))
  expect(evaluate).toHaveBeenCalledTimes(2)
  expect(
    new TextDecoder().decode(
      evaluate.mock.lastCall?.[0].files.get('/parameters.kcl')
    )
  ).toContain('width = 5')
  const gate = Promise.withResolvers<undefined>()
  evaluate.mockImplementationOnce(async (...args) => {
    await gate.promise
    return mockExecution(...args)
  })
  const inFlight = executor.run(variables)
  await vi.waitFor(() => expect(evaluate).toHaveBeenCalledTimes(3))
  imported.dispatch({ changes: { from: end - 1, to: end, insert: '7' } })
  gate.resolve(undefined)
  await inFlight
  expect(result.peek().stale).toBe(true)
  expect(evaluate).toHaveBeenCalledTimes(3)
  automaticallyRender.user = true
  await vi.waitFor(() => expect(result.peek().stale).toBe(false))
  expect(evaluate).toHaveBeenCalledTimes(4)
  expect(geometry).not.toHaveBeenCalled()
  expect(viewport).not.toHaveBeenCalled()
})
