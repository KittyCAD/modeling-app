import { assertParse } from '@src/lang/wasm'
import { editParameterCommand } from '@src/lib/kclCommands'
import { enginelessExecutor } from '@src/lib/testHelpers'
import { buildModelingMachineInput } from '@src/unitTestUtils'
import { assert, expect, it } from 'vitest'

it.each(['étude', 'etude'])(
  'Edit parameter preserves the full value after // %s',
  async (comment) => {
    const world = await buildModelingMachineInput()
    const { kclManager, wasmInstance, rustContext, commandBarActor } = world
    const code = `@settings(kclVersion = "3.0")
// ${comment}
width = 25mm
other = 9mm
`
    const ast = assertParse(code, wasmInstance)
    kclManager.updateCodeEditor(code, { shouldWriteToDisk: false })
    kclManager.adoptExecution(
      code,
      ast,
      await enginelessExecutor(ast, rustContext)
    )

    const { args } = editParameterCommand({
      ...world,
      isCurrentEditor: () => true,
    })
    const { nodeToEdit, value } = args ?? {}
    assert(
      nodeToEdit?.inputType === 'options' &&
        typeof nodeToEdit.options === 'function'
    )
    assert(
      value?.inputType === 'kcl' && typeof value.defaultValue === 'function'
    )
    const context = commandBarActor.getSnapshot().context
    const width = nodeToEdit
      .options(context)
      .find((option) => option.name === 'width')
    assert(width)
    expect(
      value.defaultValue({
        ...context,
        argumentsToSubmit: { nodeToEdit: width.value },
      })
    ).toBe('25mm')
  }
)
