import { deferOperation } from '@src/lib/commands/operation'
import { signal } from '@preact/signals-core'
import { expect, it } from 'vitest'
import { createAddFileToProjectCommand } from '@src/lib/projectSession/addFileToProject'

it('withdraws the command when unavailable and keeps the caller’s destination step', () => {
  const legacyActive = signal(true)
  const command = createAddFileToProjectCommand({
    destinationArgs: {
      projectName: {
        inputType: 'string',
        required: true,
        defaultValue: 'bracket',
      },
    },
    operation: deferOperation(() => {}),
    isAvailable: () => legacyActive.value,
  })
  expect(command.disabled).toBe(false)
  expect(command.hideFromSearch).toBe(false)
  legacyActive.value = false
  expect(command.disabled).toBe(true)
  expect(command.hideFromSearch).toBe(true)
  expect(Object.keys(command.args ?? {})).toEqual([
    'source',
    'sample',
    'projectName',
    'files',
  ])
})
