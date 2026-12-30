import { expect, it, vi } from 'vitest'
import { createSettings } from '@src/lib/settings/initialSettings'
import { createSettingsCommand } from '@src/lib/commandBarConfigs/settingsCommandConfig'
import { runCommand } from '@src/lib/commands/operation'

it('sends the chosen setting and level only when the command runs', async () => {
  const context = createSettings()
  const send = vi.fn()
  const command = createSettingsCommand({
    context,
    send,
    type: 'modeling.mouseControls',
    isProjectAvailable: false,
  })
  if (!command) throw new Error('Missing mouse controls command')
  expect(command.args?.value.target?.peek()).toBe(context)
  expect(send).not.toHaveBeenCalled()
  const data = { level: 'user', value: context.modeling.mouseControls.current }
  await runCommand(command, data)
  expect(send).toHaveBeenCalledWith({
    type: 'set.modeling.mouseControls',
    data,
  })
})
