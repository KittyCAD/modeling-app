import { createArrangement, leaves } from '@src/lib/workspaces/layout'
import { area } from '@src/lib/workspaces/presets'
import {
  workspaceVisibility,
  workspaceVisibilityService,
} from '@src/lib/workspaces/registry/visibility'
import { Registry } from 'plankton'
import { expect, it } from 'vitest'

it('closes all visible copies of an Area in one undoable update', async () => {
  const registry = new Registry()
  try {
    await registry.configure([workspaceVisibility])
    const arrangement = createArrangement({
      id: 'chat-test',
      defaultScope: 'project',
      defaultVersion: 1,
      label: 'Chat',
      layout: {
        kind: 'split',
        id: 'root',
        direction: 'horizontal',
        sizes: [40, 30, 30],
        children: [
          area('first-chat', 'project', 'ttc'),
          area('second-chat', 'project', 'ttc'),
          area('files', 'project'),
        ],
      },
    })
    const visibility = registry.required(workspaceVisibilityService)
    visibility.attach(arrangement)

    const chat = { id: 'ttc', scope: 'project' } as const
    const initial = arrangement.get()
    expect(visibility.isOpen(chat.id)).toBe(true)
    visibility.setOpen(chat, false)

    expect(visibility.isOpen(chat.id)).toBe(false)
    expect(visibility.isOpen('files')).toBe(true)
    expect(leaves(arrangement.get()).map(({ id }) => id)).toEqual([
      'first-chat',
      'second-chat',
      'files',
    ])
    arrangement.undo()
    expect(arrangement.get()).toEqual(initial)
  } finally {
    await registry.dispose()
  }
})
