import type { Command } from '@src/lib/commandTypes'
import { signal } from '@preact/signals-core'
import { createActor } from 'xstate'
import { expect, it, vi } from 'vitest'
import { commandBarMachine } from '@src/machines/commandBarMachine'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { bindMenu } from '@src/lib/nativeMenus/bindMenu'
import { parseItems } from '@src/lib/nativeMenus/items'
import { defineOperation } from '@src/lib/commands/operation'
import { Effect, Schema } from 'effect'

it('uses the live command and ignores clicks after scope loss or withdrawal', async () => {
  const run = vi.fn()
  const command: Command = {
    id: 'demo',
    groupId: 'demo',
    name: 'Test',
    scopes: ['demo'],
    needsReview: false,
    operation: defineOperation(Schema.Struct({}), () => Effect.sync(run)),
  }
  const actor = createActor(commandBarMachine, {
    input: {
      commands: [command],
      wasmInstancePromise: Promise.resolve({} as ModuleType),
    },
  }).start()
  const active = signal(['demo'])
  const publish = vi.fn(async () => {})
  const remove = vi.fn()
  let click!: (id: string) => void
  const stop = bindMenu(
    {
      setCommandMenu: publish,
      onMenuCommand: (fn) => {
        click = fn
        return remove
      },
    },
    {
      actor,
      send: (event) => actor.send(event),
      useState: () => actor.getSnapshot(),
    },
    () => [{ menu: 'File', command: 'demo' }],
    () => active.value,
    () => []
  )
  expect(publish).toHaveBeenLastCalledWith([
    { menu: 'File', label: 'Test', enabled: true, id: 'File.demo' },
  ])
  active.value = []
  click('File.demo')
  expect(actor.getSnapshot().matches('Closed')).toBe(true)
  active.value = ['demo']
  click('File.demo')
  await vi.waitFor(() => expect(run).toHaveBeenCalledOnce())
  actor.send({ type: 'Remove commands', data: { commands: [command] } })
  click('File.demo')
  expect(actor.getSnapshot().matches('Closed')).toBe(true)
  expect(publish).toHaveBeenLastCalledWith([])
  stop()
  expect(remove).toHaveBeenCalledOnce()
  actor.stop()
})
it('accepts only display data from the renderer', () => {
  const item = { id: 'item', menu: 'View', label: 'Test', enabled: true }
  expect(parseItems([{ ...item, role: 'quit' }])).toEqual([item])
  expect(parseItems([item, item])).toBeUndefined()
  expect(parseItems([{ ...item, menu: 'Other' }])).toBeUndefined()
})
