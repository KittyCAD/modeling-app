import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createRef } from 'react'
import { expect, it, vi } from 'vitest'
import ModelingDialog from '@src/components/ModelingDialog/ModelingDialog'
import { modelingMachineCommandConfig } from '@src/lib/commandBarConfigs/modelingCommandConfig'
import { deferOperation } from '@src/lib/commands/operation'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import { isArray } from '@src/lib/utils'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'
import { buildModelingMachineInput } from '@src/unitTestUtils'

it('submits the named radius variable after switching Helix to Cylinder and back', async () => {
  const user = userEvent.setup()
  const { commandBarActor: actor, kclManager } =
    await buildModelingMachineInput()
  const helix = modelingMachineCommandConfig.Helix
  if (!helix || isArray(helix)) throw new Error('Expected one Helix command')
  actor.send({ type: 'Open' })
  actor.send({
    type: 'Select command',
    data: {
      command: {
        name: 'Helix',
        groupId: 'modeling',
        scopes: GLOBAL_COMMAND_SCOPES,
        useModelingDialog: true,
        needsReview: true,
        operation: deferOperation(() => undefined),
        args: helix.args,
      },
      argDefaultValues: { radius: '7mm' },
    },
  })
  const send = vi.fn<typeof actor.send>()
  const containerRef = createRef<HTMLDivElement>()
  render(
    <div ref={containerRef}>
      <ModelingDialog
        containerRef={containerRef}
        commands={{ actor, send, useState: () => actor.getSnapshot() }}
        kclManager={kclManager}
        settings={createTestSettings()}
        wasmPromise={kclManager.wasmInstancePromise}
        selectionRanges={{ graphSelections: [], otherSelections: [] }}
        modelingSend={vi.fn()}
      />
    </div>
  )
  const mode = await screen.findByRole('combobox', { name: /^Mode/ })
  const submit = screen.getByRole('button', { name: 'Submit' })
  await user.click(
    screen.getByLabelText('Create new variable', {
      selector: '#command-kcl-input-radius-variable-checkbox',
    })
  )
  const name = screen.getByRole('textbox', { name: 'Variable name' })
  await user.clear(name)
  await user.type(name, 'coilRadius')
  await waitFor(() => expect(submit).toBeEnabled())

  await user.selectOptions(mode, 'Cylinder')
  expect(screen.queryByRole('textbox', { name: /^Radius/ })).toBeNull()
  await user.selectOptions(mode, 'Axis')
  await waitFor(() => expect(submit).toBeEnabled())
  expect(screen.getByRole('textbox', { name: 'Variable name' })).toHaveValue(
    'coilRadius'
  )
  await user.click(submit)

  await waitFor(() => expect(send).toHaveBeenCalledOnce())
  expect(send.mock.calls[0][0]).toMatchObject({
    type: 'Submit command from dialog',
    data: {
      argumentsToSubmit: {
        radius: {
          valueText: '7mm',
          variableName: 'coilRadius',
          variableIdentifierAst: { name: { name: 'coilRadius' } },
          variableDeclarationAst: {
            declaration: { id: { name: 'coilRadius' } },
          },
        },
      },
    },
  })
})
