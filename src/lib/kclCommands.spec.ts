import type { KclManager } from '@src/lang/KclManager'
import { initialiseWasmNode } from '@src/lang/wasmUtilsNode'
import { createKclImportCommand } from '@src/lib/kclCommands'
import type { CommandBarContext } from '@src/machines/commandBarMachine'
import { expect, it } from 'vitest'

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
