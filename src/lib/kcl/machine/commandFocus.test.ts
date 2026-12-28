import { signal } from '@preact/signals-core'
import { createContextualCommands } from '@src/lib/commands/contextual'
import { expect, it } from 'vitest'
import { createModelingCommandFocus } from '@src/lib/kcl/machine/commandFocus'

it('keeps sketch shortcuts in the viewport when a sibling panel opens or closes', () => {
  const commands = createContextualCommands()
  const source = { commands: signal([]), scopes: signal([]) }
  let dialogOpen = false
  const attach = createModelingCommandFocus(
    commands.register(source),
    () => dialogOpen
  )
  const viewport = document.createElement('button')
  const tree = document.createElement('button')
  const outside = document.createElement('input')
  document.body.append(viewport, tree, outside)
  const detachViewport = attach(viewport)
  const detachTree = attach(tree)
  try {
    tree.focus()
    expect(commands.active.peek()).toBe(source)
    viewport.focus()
    expect(commands.active.peek()).toBe(source)
    detachTree()
    expect(commands.active.peek()).toBe(source)
    dialogOpen = true
    outside.focus()
    expect(commands.active.peek()).toBe(source)
    dialogOpen = false
    viewport.focus()
    outside.focus()
    expect(commands.active.peek()).toBeUndefined()
    viewport.focus()
    detachViewport()
    expect(commands.active.peek()).toBeUndefined()
  } finally {
    detachViewport()
    detachTree()
    viewport.remove()
    tree.remove()
    outside.remove()
    commands.dispose()
  }
})
