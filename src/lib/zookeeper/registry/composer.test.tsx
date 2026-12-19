import { newProjectService } from '@src/lib/homeProjects/registry/contract'
import { Registry, contribute, provide } from 'plankton'
import { signal } from '@preact/signals-core'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { Composer } from '@src/lib/composer/Composer'
import { composerBehaviorsFacet } from '@src/lib/composer/registry/contract'
import { chatBehavior } from '@src/lib/zookeeper/registry/composer'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import { zookeeperQuickPromptService } from '@src/lib/zookeeper/registry/contract'
import {
  homeProjectEntriesFacet,
  homeProjectActionsService,
  type HomeProjectActionsService,
  type HomeProjectEntry,
} from '@src/registry/contracts/homeProjects'

it('waits for a project choice and uses only the selected writable destination', async () => {
  const registry = new Registry()
  const openWithPrompt = vi.fn()
  const project: HomeProjectEntry = {
    id: 'a',
    title: 'Gear',
    name: 'Gear',
    source: 'local',
    status: 'local',
    localProjectPath: '/gear',
    readWriteAccess: true,
    thumbnail: { type: 'remote', url: 'https://example.com/gear.png' },
  }
  const address = { type: 'local', path: '/gear' }
  const open = vi.fn(async () => ({ address }))
  try {
    await registry.configure([
      chatBehavior,
      provide(authService, {
        isLoggedIn: signal(true),
        user: signal({ id: 'abc' }),
      } as AuthRegistryService),
      provide(zookeeperQuickPromptService, { openWithPrompt, attach: vi.fn() }),
      provide(homeProjectActionsService, {
        open,
        canOpen: () => true,
      } as unknown as HomeProjectActionsService),
      contribute(homeProjectEntriesFacet, () => [
        project,
        { ...project, id: 'b', title: 'Read only', readWriteAccess: false },
      ]),
    ])
    render(
      <Composer
        surface="palette"
        label="Palette"
        behaviors={registry.observe(composerBehaviorsFacet).value}
        initialText="Add teeth"
      />
    )
    expect(screen.queryByText('Ask in Read only')).toBeNull()
    fireEvent.keyDown(screen.getByLabelText('Palette'), { key: 'Enter' })
    expect(open).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Ask in Gear'))
    await waitFor(() =>
      expect(openWithPrompt).toHaveBeenCalledExactlyOnceWith(
        '/gear',
        'Add teeth',
        address
      )
    )
    expect(open).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining(project)
    )
  } finally {
    await registry.dispose()
  }
})

it('creates a new project only on submit and delivers the prompt once to its resolved path', async () => {
  const registry = new Registry()
  const openWithPrompt = vi.fn()
  const address = { type: 'local' as const, path: '/new-2' }
  const create = vi.fn(async () => ({ path: address.path, address }))
  try {
    await registry.configure([
      chatBehavior,
      provide(authService, {
        isLoggedIn: signal(true),
        user: signal({ id: 'abc' }),
      } as AuthRegistryService),
      provide(zookeeperQuickPromptService, { openWithPrompt, attach: vi.fn() }),
      provide(newProjectService, {
        destination: () => ({ label: 'My library', create }),
      }),
    ])
    render(
      <Composer
        surface="inline"
        label="Home"
        behaviors={registry.observe(composerBehaviorsFacet).value}
        initialText="Design a hinge"
      />
    )
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent(
      'Create new project and ask Zookeeper'
    )
    expect(create).not.toHaveBeenCalled()
    const input = screen.getByLabelText('Home')
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() =>
      expect(openWithPrompt).toHaveBeenCalledExactlyOnceWith(
        '/new-2',
        'Design a hinge',
        address
      )
    )
    expect(create).toHaveBeenCalledOnce()
  } finally {
    await registry.dispose()
  }
})
