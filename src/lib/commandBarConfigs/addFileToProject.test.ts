import { signal } from '@preact/signals-core'
import { expect, it } from 'vitest'
import { createAddFileToProjectCommand } from '@src/lib/commandBarConfigs/addFileToProject'

it('withdraws the legacy import when its destination is not active, without changing the shared form', () => {
  const legacyActive = signal(true)
  const command = createAddFileToProjectCommand({
    currentProjectName: () => 'bracket',
    projectOptions: () => [],
    onSubmit: () => {},
    isAvailable: () => legacyActive.value,
  })
  expect(command.disabled).toBe(false)
  expect(command.hideFromSearch).toBe(false)
  legacyActive.value = false
  expect(command.disabled).toBe(true)
  expect(command.hideFromSearch).toBe(true)
  expect(command.args).toHaveProperty('method')
  expect(command.args).toHaveProperty('projectName')
})
