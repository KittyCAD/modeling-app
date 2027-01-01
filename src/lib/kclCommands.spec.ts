import type { KclManager } from '@src/lang/KclManager'
import { assertParse } from '@src/lang/wasm'
import { initialiseWasmNode } from '@src/lang/wasmUtilsNode'
import {
  createKclImportCommand,
  editParameterCommand,
} from '@src/lib/kclCommands'
import { runCommand } from '@src/lib/commands/operation'
import { enginelessExecutor, getKclCommandValue } from '@src/lib/testHelpers'
import type { CommandBarContext } from '@src/machines/commandBarMachine'
import { buildModelingMachineInput } from '@src/unitTestUtils'
import { assert, expect, it } from 'vitest'

it('checks the local import name against the KCL grammar', async () => {
  const command = createKclImportCommand({
    kclManager: { variables: {} } as KclManager,
    wasmInstance: await initialiseWasmNode(),
    getProject: () => undefined,
    isCurrentEditor: () => true,
  })
  const arg = command.args?.localName
  if (arg?.inputType !== 'string' || !arg.validation)
    throw new Error('Missing local name validation')
  const validate = arg.validation
  const check = (localName: string) =>
    validate({
      data: { path: 'plate.kcl', localName },
      context: {} as CommandBarContext,
    })

  for (const name of ['front_sensor', 'plate2', 'café', '部品']) {
    expect(await check(name)).toBe(true)
  }
  for (const name of ['Front sensor', 'rear-plate', '3pins', 'import']) {
    expect(await check(name)).toEqual(expect.stringContaining('KCL name'))
  }
})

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

it('returns a forward reference error to Edit parameter without saving the draft', async () => {
  const world = await buildModelingMachineInput()
  const { kclManager, wasmInstance, rustContext, commandBarActor } = world
  const code = '@settings(kclVersion = 3.0)\nwidth = 5mm\nheight = 10mm'
  const ast = assertParse(code, wasmInstance)
  kclManager.updateCodeEditor(code, { shouldWriteToDisk: false })
  kclManager.adoptExecution(
    code,
    ast,
    await enginelessExecutor(ast, rustContext)
  )
  const command = editParameterCommand({
    ...world,
    isCurrentEditor: () => true,
  })
  const field = command.args?.nodeToEdit
  assert(field?.inputType === 'options' && typeof field.options === 'function')
  const width = field
    .options(commandBarActor.getSnapshot().context)
    .find((option) => option.name === 'width')
  assert(width)
  const result = await runCommand(command, {
    nodeToEdit: width.value,
    value: await getKclCommandValue('height', wasmInstance, rustContext),
  })
  expect(result).toMatchObject({ message: expect.stringContaining('height') })
  expect(kclManager.code).toBe(code)
})
