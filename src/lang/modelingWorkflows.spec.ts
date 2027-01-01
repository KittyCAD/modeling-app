import { staleExecutionError } from '@src/lang/executionInterruption'
import { mockExecAstAndReportErrors } from '@src/lang/modelingWorkflows'
import { assertParse } from '@src/lang/wasm'
import { buildModelingMachineInput } from '@src/unitTestUtils'
import { expect, it, vi } from 'vitest'

it('rejects a modeling edit that executes with an error diagnostic', async () => {
  const { rustContext, wasmInstance: instance } =
    await buildModelingMachineInput()
  const ast = assertParse(
    `@settings(kclVersion = 3.0)
fn increment(@x) { return x + 1 }
answer = increment(x = 10)`,
    instance
  )
  expect(await mockExecAstAndReportErrors(ast, rustContext)).toMatchObject({
    message: expect.stringContaining('unlabeled'),
  })
})

it.each([staleExecutionError(), new Error('Preview failed')])(
  'stops the edit when preview throws $name',
  async (failure) => {
    const { rustContext, wasmInstance: instance } =
      await buildModelingMachineInput()
    const ast = assertParse('width = 2mm', instance)
    vi.spyOn(rustContext, 'executeMock').mockRejectedValueOnce(failure)
    expect(await mockExecAstAndReportErrors(ast, rustContext)).toBeInstanceOf(
      Error
    )
  }
)

it('checks the whole proposed file without borrowing or replacing saved variables', async () => {
  const { rustContext, wasmInstance: instance } =
    await buildModelingMachineInput()
  const parse = (code: string) =>
    assertParse('@settings(kclVersion = 3.0)\n' + code, instance)
  await rustContext.executeMock(parse('width = 5mm'), {}, undefined, false)
  const missing = await mockExecAstAndReportErrors(
    parse('height = width'),
    rustContext
  )
  const changed = await mockExecAstAndReportErrors(
    parse('width = 10mm'),
    rustContext
  )
  const saved = await rustContext.executeMock(parse('result = width'), {})
  expect(missing).toBeInstanceOf(Error)
  expect(changed).toBeUndefined()
  expect(saved.variables.result).toMatchObject({ value: 5 })
})
