import { deepEqual, equal } from 'node:assert/strict'
import { test } from 'node:test'
import { createPaletteMachine } from './palette-machine.ts'

test('the palette wraps selection, clears it when searching, and closes before handing off a command', () => {
  const machine = createPaletteMachine()
  machine.send({ type: 'toggle' })
  machine.send({ type: 'move', selected: 0, count: 3, by: -1 })
  deepEqual(machine.state.value, { view: 'search', query: '', selected: 2 })
  machine.send({ type: 'query', value: 'settings' })
  deepEqual(machine.state.value, { view: 'search', query: 'settings', selected: 0 })
  equal(machine.send({ type: 'execute', id: 'workspace.settings' }), 'workspace.settings')
  deepEqual(machine.state.value, { view: 'closed' })
  machine.send({ type: 'toggle' })
  deepEqual(machine.state.value, { view: 'search', query: '', selected: 0 })
  machine.send({ type: 'close' })
  deepEqual(machine.state.value, { view: 'closed' })
  machine.dispose()
})
