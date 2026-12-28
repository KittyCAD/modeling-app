import { getNodePathFromSourceRange } from '@src/lang/queryAstNodePathUtils'
import { assertParse } from '@src/lang/wasm'
import { activateSceneEntityAtPoint } from '@src/lib/kcl/scene/activateEntity'
import { sendQueryEntityTypeWithPointFromSceneClick } from '@src/lib/kcl/scene/picking'
import { buildModelingMachineInput } from '@src/unitTestUtils'
import { assert, expect, it, vi } from 'vitest'

vi.mock('@src/lib/kcl/scene/picking', () => ({
  sendQueryEntityTypeWithPointFromSceneClick: vi.fn(),
}))

it('opens the picked annotation for editing from the current execution', async () => {
  const { commandBarActor, engineCommandManager, rustContext, wasmInstance } =
    await buildModelingMachineInput()
  const sendCommand = vi
    .spyOn(commandBarActor, 'send')
    .mockImplementation(() => {})
  const pick = vi.mocked(sendQueryEntityTypeWithPointFromSceneClick)

  const execute = async (code: string) => {
    const ast = assertParse(code, wasmInstance)
    const { operations, artifactGraph } = await rustContext.executeMock(
      ast,
      {},
      undefined,
      false
    )
    Object.defineProperty(operations, 'map', {
      get() {
        throw new Error(
          'Viewport annotation editing must not read raw operations'
        )
      },
    })
    return {
      ast,
      code,
      artifactGraph,
      operationsByModule: operations,
      rustContext,
    }
  }

  const code = `@settings(kclVersion = 3.0)
first = gdt::note(note = "First note")
second = gdt::note(note = "Second note")
`
  const kclManager = await execute(code)
  const click = () =>
    activateSceneEntityAtPoint(
      { clientX: 0, clientY: 0 },
      document.createElement('div'),
      {
        kclManager,
        engineCommandManager,
        commandBarActor,
        wasmInstance,
        send: vi.fn(),
        acceptsInput: () => true,
      }
    )
  const secondAnnotation = () => {
    const annotations = [...kclManager.artifactGraph.values()].filter(
      (artifact) => artifact.type === 'gdtAnnotation'
    )
    expect(annotations).toHaveLength(2)
    const second = annotations.find(
      (artifact) =>
        artifact.codeRef.range[0] ===
        kclManager.code.indexOf(
          'gdt::note',
          kclManager.code.indexOf('second =')
        )
    )
    assert(second)
    return second
  }

  const expectEdit = async (note: string) => {
    const second = secondAnnotation()
    sendCommand.mockClear()
    pick.mockResolvedValueOnce({
      reference: { type: 'annotation', annotation_id: second.id },
    })
    await click()
    expect(sendCommand).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        type: 'Find and select command',
        data: expect.objectContaining({
          name: 'GDT Note',
          argDefaultValues: expect.objectContaining({
            note,
            nodeToEdit: getNodePathFromSourceRange(
              kclManager.ast,
              second.codeRef.range
            ),
          }),
        }),
      })
    )
  }

  await expectEdit('Second note')

  // Change both the selected call's AST position and its edit defaults.
  const rerun = code.replace(
    'second = gdt::note(note = "Second note")',
    'label = "revision"\nsecond = gdt::note(note = "Revised second note")'
  )
  Object.assign(kclManager, await execute(rerun))
  await expectEdit('Revised second note')

  // A same-source rerun can replace the operations while a pick is in flight.
  const replay = await execute(rerun)
  const { id } = secondAnnotation()
  sendCommand.mockClear()
  pick.mockImplementationOnce(async () => {
    kclManager.operationsByModule = replay.operationsByModule
    return { reference: { type: 'annotation', annotation_id: id } }
  })
  await click()
  expect(sendCommand).not.toHaveBeenCalled()
})
