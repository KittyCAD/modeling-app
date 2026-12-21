import { updateModelingState } from '@src/lang/modelingWorkflows'
import { assertParse } from '@src/lang/wasm'
import { EXECUTION_TYPE_NONE } from '@src/lib/constants'
import { buildModelingMachineInput } from '@src/unitTestUtils'
import { expect, it, vi } from 'vitest'

it.each(['2.0', '3.0'])(
  'updates a parameter when a result shadows a function in KCL %s',
  async (version) => {
    const { kclManager, wasmInstance } = await buildModelingMachineInput()
    const program = (size: number) =>
      assertParse(
        `@settings(kclVersion = ${version})\nsize = ${size}\nsqrt = sqrt(size)`,
        wasmInstance
      )
    const write = vi
      .spyOn(kclManager, 'updateCodeEditor')
      .mockImplementation(() => {})
    await kclManager.executeAstMock(program(4))
    expect(kclManager.variables.sqrt).toMatchObject({ value: 2 })

    await updateModelingState(program(9), EXECUTION_TYPE_NONE, kclManager)

    expect(write.mock.calls[0]?.[0]).toContain('size = 9')
    expect(kclManager.variables.sqrt).toMatchObject({ value: 3 })
  }
)
