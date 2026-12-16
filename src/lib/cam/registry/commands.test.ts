import { signal } from '@preact/signals-core'
import { factory, provide, Registry } from 'plankton'
import { expect, it, onTestFinished } from 'vitest'
import { CAM_SCOPE, camCommands } from '@src/lib/cam/registry/commands'
import { createCamControls } from '@src/lib/cam/debug'
import {
  commandsFacet,
  commandScopeService,
  COMMAND_PALETTE_OPEN_COMMAND_SCOPE,
} from '@src/registry/contracts/commands'
import {
  keymapFacet,
  matchKeymapKeystrokes,
} from '@src/registry/contracts/keymap'

it('routes CAM shortcuts to the focused view and keeps the palette target without intercepting expression edits', async () => {
  const registry = new Registry()
  const scopes = signal<string[]>([])
  const first = createCamControls(),
    second = createCamControls()
  const a = document.createElement('div'),
    b = document.createElement('div')
  a.tabIndex = b.tabIndex = 0
  const input = document.createElement('input')
  const palette = document.createElement('input')
  a.append(input)
  document.body.append(a, b, palette)
  onTestFinished(async () => {
    await registry.dispose()
    a.remove()
    b.remove()
    palette.remove()
  })
  await registry.configure([
    provide(commandScopeService, {
      activeScopes: scopes,
      applyScope: (name) => {
        scopes.value = [...scopes.peek(), name]
      },
      removeScope: (name) => {
        scopes.value = scopes.peek().filter((s) => s !== name)
      },
      getCurrentScopes: () => scopes.peek(),
      focusScope: () => ({ onFocus: () => {}, onBlur: () => {} }),
    }),
    factory({
      dependencies: { cam: camCommands },
      create: ({ cam }) => ({
        start() {
          const detachA = cam.attach(a, () => first),
            detachB = cam.attach(b, () => second)
          return () => {
            detachA()
            detachB()
          }
        },
      }),
    }),
  ])
  const inspect = registry
    .get(commandsFacet)
    .find((c) => c.id === 'cam.inspect')
  if (!inspect) throw Error('Missing CAM inspector')
  const match = () =>
    matchKeymapKeystrokes(registry.get(keymapFacet), scopes.value, ['g', 'i'])
  expect(inspect.disabled).toBe(true)
  a.focus()
  expect(scopes.value).toContain(CAM_SCOPE)
  expect(match()).toMatchObject({
    type: 'full',
    item: { command: 'cam.inspect' },
  })
  expect(inspect.disabled).toBe(false)
  expect(
    registry.get(commandsFacet).find((c) => c.id === 'cam.next')?.disabled
  ).toBe(true)
  input.focus()
  expect(match()).toEqual({ type: 'none' })
  b.focus()
  scopes.value = [...scopes.value, COMMAND_PALETTE_OPEN_COMMAND_SCOPE]
  palette.focus()
  inspect.onSubmit()
  expect(first.equipped.value).toBe(false)
  expect(second.inspect.value).toBe(true)
  scopes.value = scopes.value.filter(
    (s) => s !== COMMAND_PALETTE_OPEN_COMMAND_SCOPE
  )
  expect(inspect.disabled).toBe(true)
  expect(match()).toEqual({ type: 'none' })
})
