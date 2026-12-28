import type { KclManager } from '@src/lang/KclManager'
import { assertParse, recast } from '@src/lang/wasm'
import { initialiseWasmNode } from '@src/lang/wasmUtilsNode'
import { runCommand } from '@src/lib/commands/operation'
import {
  createKclImportCommand,
  editParameterCommand,
} from '@src/lib/kclCommands'
import type { CommandBarContext } from '@src/machines/commandBarMachine'
import { buildModelingMachineInput } from '@src/unitTestUtils'
import { assert, expect, it, vi } from 'vitest'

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

it('reuses the edit command with live options and edits only the selected declaration', async () => {
  const { kclManager, wasmInstance, commandBarActor } =
    await buildModelingMachineInput()
  const command = editParameterCommand({
    kclManager,
    wasmInstance,
    isCurrentEditor: () => true,
  })
  const picker = command.args?.nodeToEdit
  assert(
    picker?.inputType === 'options' && typeof picker.options === 'function'
  )
  const options = picker.options
  const readOptions = () => options(commandBarActor.getSnapshot().context)

  const run = async (source: string) => {
    const ast = assertParse(
      `@settings(kclVersion = 3.0)\n${source}`,
      wasmInstance
    )
    const code = recast(ast, wasmInstance)
    assert(typeof code === 'string')
    kclManager.updateCodeEditor(code, { shouldExecute: false })
    expect(await kclManager.executeAstMock(ast)).toBeNull()
    expect(kclManager.errors).toEqual([])
    Object.defineProperty(kclManager.operationsByModule, 'map', {
      get() {
        throw new Error('Edit parameter must not read the legacy map')
      },
    })
  }
  expect(readOptions()).toEqual([])
  await run('width = 10\nheight = 20\nlabel = "part"\n')
  const first = readOptions()
  expect(first.map(({ name }) => name)).toEqual([
    'width',
    'height',
    'PI',
    'E',
    'TAU',
  ])

  const next = 'neighbor = 11\ndecoy = 12\nheight = 30 + 2\nlabel = "part"\n'
  await run(next)
  const second = readOptions()
  expect(second.map(({ name }) => name)).toEqual([
    'neighbor',
    'decoy',
    'height',
    'PI',
    'E',
    'TAU',
  ])
  const [oldHeight] = first.filter(({ name }) => name === 'height')
  const [, decoy, height] = second
  expect(oldHeight.value).toEqual(decoy.value)
  expect(height.value).not.toEqual(oldHeight.value)

  const context = {
    ...commandBarActor.getSnapshot().context,
    argumentsToSubmit: { nodeToEdit: height.value },
  }
  const expression = command.args?.value
  assert(expression?.inputType === 'kcl')
  const defaultValue = expression.defaultValue
  assert(typeof defaultValue === 'function')
  expect(defaultValue(context)).toBe('30 + 2')

  const value = assertParse('77', wasmInstance).body[0]
  assert(value.type === 'ExpressionStatement')
  await runCommand(command, {
    nodeToEdit: height.value,
    value: {
      valueAst: value.expression,
      valueText: '77',
      valueCalculated: '77',
    },
  })
  await expect
    .poll(() => kclManager.code)
    .toContain(next.replace('30 + 2', '77'))

  const operations = vi
    .spyOn(kclManager, 'operationsByModule', 'get')
    .mockReturnValue({
      get map(): never {
        throw new Error(
          'An absent reader must not fall back to legacy operations'
        )
      },
    })
  try {
    expect(readOptions()).toEqual([])
  } finally {
    operations.mockRestore()
  }
})
