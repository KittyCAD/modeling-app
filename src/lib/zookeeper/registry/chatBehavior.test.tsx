import {
  settingsService,
  type SettingsRegistryService,
} from '@src/registry/contracts/settings'
import {
  projectSessionService,
  type ProjectSessionService,
} from '@src/lib/projectSession/next/contract'
import type { createProjectConnections } from '@src/lib/zookeeper/registry/projectConnections'
import { newProjectService } from '@src/lib/homeProjects/registry/contract'
import { Registry, contribute, provide } from 'plankton'
import { signal } from '@preact/signals-core'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { Composer } from '@src/lib/composer/Composer'
import {
  composerAttachmentsFacet,
  composerControlsFacet,
  composerBehaviorsFacet,
} from '@src/lib/composer/registry/contract'
import { chatBehavior } from '@src/lib/zookeeper/registry/chatBehavior'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import {
  zookeeperQuickPromptService,
  projectConnectionsService,
} from '@src/lib/zookeeper/registry/contract'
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
      provide(zookeeperQuickPromptService, {
        openWithPrompt,
        attach: vi.fn(),
        forProject: vi.fn(),
        openWithDraft: vi.fn(),
      }),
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
      provide(zookeeperQuickPromptService, {
        openWithPrompt,
        attach: vi.fn(),
        forProject: vi.fn(),
        openWithDraft: vi.fn(),
      }),
      provide(newProjectService, {
        destination: () => ({ label: 'My library', create }),
      }),
    ])
    render(
      <Composer
        surface="inline"
        label="Home"
        controls={registry.observe(composerControlsFacet).value}
        attachmentSources={registry.observe(composerAttachmentsFacet).value}
        behaviors={registry.observe(composerBehaviorsFacet).value}
        initialText="Design a 3-inch hinge"
      />
    )
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent(
      'Create new project and ask Zookeeper'
    )
    expect(screen.queryByTestId('ml-copilot-efforts-button')).toBeNull()
    expect(create).not.toHaveBeenCalled()
    const input = screen.getByLabelText('Home')
    const image = new File(['png'], 'hinge.png', { type: 'image/png' })
    fireEvent.click(screen.getByRole('button', { name: 'Add attachment' }))
    fireEvent.click(
      await screen.findByRole('menuitem', { name: 'Attach images' })
    )
    const picker = document.querySelector('input[type="file"]')!
    expect(picker).toHaveAttribute('accept', 'image/*')
    fireEvent.change(picker, { target: { files: [image] } })
    expect(
      screen.getByRole('button', { name: 'Remove image 1' })
    ).toBeInTheDocument()
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() =>
      expect(openWithPrompt).toHaveBeenCalledExactlyOnceWith(
        '/new-2',
        'Design a 3-inch hinge',
        address,
        [image],
        expect.stringMatching(/^Untitled [a-f0-9]{8}$/)
      )
    )
    expect(create).toHaveBeenCalledExactlyOnceWith({
      name: openWithPrompt.mock.calls[0][4],
      units: 'in',
    })
  } finally {
    await registry.dispose()
  }
})

it('uses the project mode selected in the palette for the next message', async () => {
  const registry = new Registry()
  const sendOrQueue = vi.fn()
  const context = {
    defaultMode: 'deep',
    modeOptions: [
      {
        id: 'deep',
        label: 'Deep',
        description: 'More thorough reasoning.',
        icon: 'brain',
        disabled: false,
      },
      {
        id: 'standard',
        label: 'Standard',
        description: 'Faster reasoning.',
        icon: 'stopwatch',
        disabled: false,
      },
    ],
  }
  const snapshot = { context }
  const actor = {
    getSnapshot: () => snapshot,
    subscribe: () => ({ unsubscribe: vi.fn() }),
  }
  const session = {
    project: signal({
      metadata: { readWriteAccess: true, title: 'Gear' },
      contents: { path: '/gear' },
    }),
    signal: new AbortController().signal,
  }
  const current = signal({ app: { zookeeperMode: { project: 'deep' } } })
  const send = vi.fn(({ data }: { data: { value: string } }) => {
    current.value = { app: { zookeeperMode: { project: data.value } } }
  })
  const controller = { actor, sendOrQueue }
  try {
    await registry.configure([
      chatBehavior,
      provide(authService, {
        isLoggedIn: signal(true),
        user: signal({ id: 'abc' }),
      } as AuthRegistryService),
      provide(projectSessionService, {
        currentSession: signal(session),
      } as unknown as ProjectSessionService),
      provide(settingsService, {
        current,
        send,
      } as unknown as SettingsRegistryService),
      provide(projectConnectionsService, {
        forPath: () => controller,
      } as unknown as ReturnType<typeof createProjectConnections>),
    ])
    render(
      <Composer
        surface="palette"
        label="Palette"
        initialText="Add teeth"
        behaviors={registry.observe(composerBehaviorsFacet).value}
        controls={registry.observe(composerControlsFacet).value}
      />
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'Zookeeper mode: Deep' })
    )
    fireEvent.click(screen.getByText('Standard'))
    expect(send).toHaveBeenCalledWith({
      type: 'set.app.zookeeperMode',
      data: { level: 'project', value: 'standard' },
    })
    expect(
      await screen.findByRole('button', { name: 'Zookeeper mode: Standard' })
    ).toBeVisible()
    expect(sendOrQueue).not.toHaveBeenCalled()
    fireEvent.keyDown(screen.getByLabelText('Palette'), { key: 'Enter' })
    await waitFor(() => expect(sendOrQueue).toHaveBeenCalledOnce())
    expect(sendOrQueue.mock.calls[0].slice(0, 2)).toEqual([
      'Add teeth',
      'standard',
    ])
  } finally {
    await registry.dispose()
  }
})
