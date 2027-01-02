import { assertParse } from '@src/lang/wasm'
import { editParameterCommand } from '@src/lib/kclCommands'
import { enginelessExecutor } from '@src/lib/testHelpers'
import { buildModelingMachineInput } from '@src/unitTestUtils'
import { assert, expect, it } from 'vitest'

it.each([
  { source: '', expected: [] },
  {
    source: 'width = 25mm\nheight = 9mm\nnote = "text"',
    expected: ['width', 'height'],
  },
])(
  'Edit parameter offers only local numeric declarations ($expected)',
  async ({ source, expected }) => {
    const world = await buildModelingMachineInput()
    const { kclManager, wasmInstance, rustContext } = world
    const code = `@settings(kclVersion = "3.0")\n${source}\n`
    const ast = assertParse(code, wasmInstance)
    kclManager.adoptExecution(
      code,
      ast,
      await enginelessExecutor(ast, rustContext)
    )

    const command = editParameterCommand({
      ...world,
      isCurrentEditor: () => true,
    })
    const name = command.args?.nodeToEdit
    assert(name?.inputType === 'options' && typeof name.options === 'function')
    const options = name.options({ argumentsToSubmit: {} })
    expect(options.map((option) => option.name)).toEqual(expected)
  }
)
