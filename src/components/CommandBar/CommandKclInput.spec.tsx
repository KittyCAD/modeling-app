import { CommandKclInput } from '@src/components/CommandBar/CommandKclInput'
import { modelingMachineCommandConfig } from '@src/lib/commandBarConfigs/modelingCommandConfig'
import { createMachineCommand } from '@src/lib/createMachineCommand'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import { isArray } from '@src/lib/utils'
import { modelingMachine } from '@src/machines/modelingMachine'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'
import { buildModelingMachineInput } from '@src/unitTestUtils'
import { act, render, screen, waitFor } from '@testing-library/react'
import { assert, expect, it, vi } from 'vitest'
import { createActor } from 'xstate'

it.each([
  ['factor', '3 - 3'],
  ['x', '-0'],
  ['y', '0_'],
  ['z', '0'],
] as const)(
  'flags a zero Scale %s and accepts a tiny correction',
  async (name, value) => {
    const input = await buildModelingMachineInput()
    const actor = createActor(modelingMachine, { input })
    const command = createMachineCommand({
      groupId: 'modeling',
      type: 'Scale',
      actor,
      state: actor.getSnapshot(),
      send: vi.fn(),
      commandBarConfig: modelingMachineCommandConfig,
      defaultScopes: GLOBAL_COMMAND_SCOPES,
    })
    assert(command && !isArray(command))
    const arg = command.args?.[name]
    assert(arg?.inputType === 'kcl')
    const onValidationChange = vi.fn()
    const props = {
      name,
      arg,
      label: name,
      kclManager: input.kclManager,
      settings: createTestSettings(),
      wasmPromise: input.kclManager.wasmInstancePromise,
      selectionRanges: { graphSelections: [], otherSelections: [] },
      onChange: vi.fn(),
      onValidationChange,
    }
    const { rerender } = await act(async () =>
      render(<CommandKclInput {...props} value={value} />)
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Cannot scale by 0'
    )
    expect(onValidationChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ canSubmit: false, isChecking: false })
    )

    rerender(<CommandKclInput {...props} value="-1 / 100000" />)
    await waitFor(() =>
      expect(onValidationChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ canSubmit: true, isChecking: false })
      )
    )
    expect(screen.getByText('-0.00001')).toBeVisible()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  }
)
