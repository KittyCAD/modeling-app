import { beforeAll, expect, it, onTestFinished } from 'vitest'
import { signal } from '@preact/signals-core'
import { assertParse } from '@src/lang/wasm'
import { loadAndInitialiseWasmInstance } from '@src/lang/wasmUtilsNode'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import fsZds from '@src/lib/fs-zds'
import { packFieldScene } from '@src/clientSideScene/localRenderer/implicit/field'
import { createContextualCommands } from '@src/lib/commands/contextual'
import { createFieldBodyCommands } from '@src/lib/kcl/machine/fieldBodyCommands'
import {
  modelingBehaviorTestContext,
  modelingTestContext,
} from '@src/lib/kcl/modeling/testContext'
import { createSceneSelection } from '@src/lib/kcl/scene/selection'
import type { KclSceneResource } from '@src/lib/kcl/scene/open'
import type { CodeRef } from '@rust/kcl-lib/bindings/Artifact'
import type { Artifact } from '@src/lang/wasm'

let wasm: ModuleType
beforeAll(async () => {
  wasm = await loadAndInitialiseWasmInstance(
    'rust/kcl-wasm-lib/pkg/kcl_wasm_lib_bg.wasm'
  )
})

function field(bodyIds: string[]) {
  return packFieldScene({
    version: 2,
    revision: 1,
    bodies: bodyIds.map((body) => ({
      body,
      bounds: [
        [-1, -1, 0],
        [1, 1, 1],
      ],
      nodes: [
        {
          op: 'base',
          origin: [0, 0, 0],
          x: [1, 0, 0],
          y: [0, 1, 0],
          normal: [0, 0, 1],
          length: 1,
          curves: [['circle', [0, 0], 1]],
        },
      ],
    })),
  })
}

async function fixture(
  kind: 'import' | 'binding' = 'import',
  duplicateOwner = false
) {
  const view = modelingTestContext()
  view.context.wasm = Promise.resolve(wasm)
  const context = modelingBehaviorTestContext(view.context)
  const source =
    kind === 'import'
      ? 'import "tire.kcl" as tire\n'
      : 'tire = revolve(profile, axis = Y)\n'
  view.editor.dispatch({
    changes: { from: 0, to: view.editor.state.doc.length, insert: source },
  })
  const selection = createSceneSelection(
    {
      pick: async () => ({
        reference: { type: 'solid3d', solid3d_id: 'body' },
      }),
      present: async () => {},
    },
    ['solid3d']
  )
  selection.setModel({ sceneId: Symbol(), executionId: Symbol() })
  const renderer = {
    implicitBodySelectionToken: 'token',
    implicitSelectionToken: null as string | null,
  }
  const scene: KclSceneResource = {
    ...view.resource,
    selection,
    sceneInfra: {
      localRenderer: renderer,
    } as unknown as KclSceneResource['sceneInfra'],
  }
  context.scene.value = scene
  const { runtime } = view.resource
  const ast = assertParse(source, wasm)
  const item = ast.body[0]
  const pathToNode: CodeRef['pathToNode'] = [
    ['body', ''],
    [0, 'index'],
  ]
  const codeNode =
    item.type === 'VariableDeclaration' ? item.declaration.init : item
  if (item.type === 'VariableDeclaration')
    pathToNode.push(
      ['declaration', 'VariableDeclaration'],
      ['init', 'VariableDeclarator']
    )
  const codeRef: CodeRef = {
    range: [codeNode.start, codeNode.end, 0],
    pathToNode,
    nodePath: { steps: [{ type: 'ProgramBodyItem', index: 0 }] },
  }
  const artifact: Artifact = {
    type: 'sweep',
    subType: 'revolve',
    id: 'body',
    surfaceIds: [],
    edgeIds: [],
    consumed: false,
    trajectoryId: null,
    method: 'new',
    codeRef,
  }
  const operations: typeof runtime.state.value.operations =
    kind === 'import'
      ? {
          map: {
            0: [
              {
                type: 'ModuleInstance' as const,
                name: 'tire',
                moduleId: 1,
                sourceRange: codeRef.range,
                nodePath: codeRef.nodePath,
              },
            ],
          },
        }
      : { map: {} }
  runtime.sources.value = {
    src: '/main.kcl',
    files: new Map([
      [fsZds.join('/main.kcl'), new TextEncoder().encode(source)],
    ]),
  }
  runtime.ast.value = ast
  runtime.state.value = {
    ...runtime.state.value,
    operations,
    artifactGraph: new Map(
      duplicateOwner
        ? [
            ['body', artifact],
            ['sibling', { ...artifact, id: 'sibling' }],
          ]
        : [['body', artifact]]
    ),
  }
  runtime.implicitField.value = {
    kind: 'ready',
    token: 'token',
    field: field(duplicateOwner ? ['body', 'sibling'] : ['body']),
  }
  await selection.pick({ clientX: 0, clientY: 0 })
  const owner = signal(false)
  const contextual = createContextualCommands()
  const appearance = createFieldBodyCommands(
    context,
    () => owner.value,
    contextual,
    () => false
  )
  const viewport = document.createElement('div')
  const detach = appearance.presentation.peek()?.attachCommands(viewport)
  viewport.dispatchEvent(new Event('pointerdown'))
  onTestFinished(() => {
    detach?.()
    appearance.dispose()
    contextual.dispose()
    selection.dispose()
    view.dispose()
  })
  await context.wasm
  const commands = () => contextual.active.peek()?.commands.peek() ?? []
  return { view, context, scene, renderer, runtime, owner, commands, source }
}

it.each(['import', 'binding'] as const)(
  'colors the exact top-level %s with one undoable editor transaction',
  async (kind) => {
    const f = await fixture(kind)
    const command = f.commands()[0]?.prepare?.()
    expect(command?.name).toBe('Appearance')
    expect(await command?.onSubmit({ color: '#12abef' })).toBeUndefined()
    expect(f.view.editor.contents.peek()).toContain(
      'appearance(tire, color = "#12abef")'
    )
    expect(f.view.context.render).toHaveBeenCalledOnce()
    expect(f.view.editor.undo()).toBe(true)
    expect(f.view.editor.contents.peek()).toBe(f.source)
  }
)

it('withholds the command when more than one live owner maps to the same import', async () => {
  const f = await fixture('import', true)
  expect(f.commands()).toEqual([])
  expect(f.view.context.render).not.toHaveBeenCalled()
})

it('moves only the selected import in world millimetres', async () => {
  const f = await fixture()
  const command = f
    .commands()
    .find(({ name }) => name === 'Translate')
    ?.prepare?.()
  expect(command?.name).toBe('Translate')
  expect(
    await command?.onSubmit({ x: '100', y: '0', z: '-2.5' })
  ).toBeUndefined()
  expect(f.view.editor.contents.peek()).toMatch(
    /translate\(\s*tire,\s*x = 100mm,\s*z = -2\.5mm,\s*global = true,?\s*\)/
  )
  expect(f.view.context.render).toHaveBeenCalledOnce()
  expect(f.view.editor.undo()).toBe(true)
  expect(f.view.editor.contents.peek()).toBe(f.source)
})

it('refuses an invalid distance or a changed selection before translating', async () => {
  const f = await fixture()
  const translate = f.commands().find(({ name }) => name === 'Translate')
  expect(await translate?.prepare?.()?.onSubmit({ x: '1 + 2' })).toBeInstanceOf(
    Error
  )
  const prepared = translate?.prepare?.()
  f.scene.selection.setModel({ sceneId: Symbol(), executionId: Symbol() })
  expect(await prepared?.onSubmit({ x: '100' })).toBeInstanceOf(Error)
  expect(f.view.editor.contents.peek()).toBe(f.source)
  expect(f.view.context.render).not.toHaveBeenCalled()
})

it.each([
  'token',
  'model',
  'scene',
  'source',
  'cancellation',
  'topology owner',
] as const)('refuses a prepared command after %s changes', async (change) => {
  const f = await fixture()
  const command = f.commands()[0]?.prepare?.()
  expect(command?.name).toBe('Appearance')
  if (change === 'token') f.renderer.implicitBodySelectionToken = 'successor'
  if (change === 'model')
    f.scene.selection.setModel({ sceneId: Symbol(), executionId: Symbol() })
  if (change === 'scene') f.context.scene.value = undefined
  if (change === 'source')
    f.view.editor.dispatch({ changes: { from: 0, insert: '// changed\n' } })
  if (change === 'cancellation') command?.onCancel?.()
  if (change === 'topology owner') {
    f.renderer.implicitSelectionToken = 'token'
    f.owner.value = true
  }
  const before = f.view.editor.contents.peek()
  expect(await command?.onSubmit({ color: '#12abef' })).toBeInstanceOf(Error)
  expect(f.view.editor.contents.peek()).toBe(before)
  expect(f.view.context.render).not.toHaveBeenCalled()
})
