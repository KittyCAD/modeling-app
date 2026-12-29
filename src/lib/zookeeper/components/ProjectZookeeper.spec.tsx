import { signal } from '@preact/signals-core'
import { render } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'
import type { ComponentProps } from 'react'
import { ProjectZookeeperPane } from '@src/lib/zookeeper/components/ProjectZookeeper'
import { ProjectZookeeperContext as ChatContext } from '@src/lib/zookeeper/components/ProjectZookeeperContext'

const pane = vi.hoisted(() => ({
  props: undefined as Record<string, unknown> | undefined,
}))

vi.mock('@src/lib/boot', () => ({
  useApp: () => ({ registry: { optional: () => undefined } }),
}))
vi.mock('@src/lib/zookeeper/components/useRecentChatNavigation', () => ({
  useRecentChatNavigation: () => ({
    homeConversation: false,
    newChat: vi.fn(),
  }),
}))
vi.mock(
  '@src/lib/zookeeper/components/ZookeeperConversationPaneWrapper',
  () => ({
    ZookeeperPane: (props: Record<string, unknown>) => {
      pane.props = props
      return null
    },
  })
)

describe('ProjectZookeeperPane', () => {
  test('binds Mini to the active Design Workspace model as files change', () => {
    const first = {
      activateCommands: vi.fn(),
      editor: {
        path: '/project/main.kcl',
        codeSignal: signal('first = 1mm'),
      },
      selectionRanges: signal({ graphSelections: [], otherSelections: [] }),
    }
    const second = {
      activateCommands: vi.fn(),
      editor: {
        path: '/project/other.kcl',
        codeSignal: signal('second = 2mm'),
      },
      selectionRanges: signal({ graphSelections: [], otherSelections: [] }),
    }
    const document = signal(first)
    const chat = {
      opening: {
        project: signal({
          contents: { path: '/project' },
          metadata: { readWriteAccess: true },
        }),
      },
      auth: signal({ isLoggedIn: signal(true) }),
      settings: signal({ current: signal({ app: { zookeeperMode: {} } }) }),
      editor: signal(undefined),
      controller: signal({
        projectPath: '/project',
        actor: {
          getSnapshot: () => ({ context: { conversation: { exchanges: [] } } }),
        },
      }),
      document,
    } as unknown as NonNullable<
      ComponentProps<typeof ChatContext.Provider>['value']
    >

    render(
      <ChatContext.Provider value={chat}>
        <ProjectZookeeperPane />
      </ChatContext.Provider>
    )

    const currentCode = pane.props?.getCurrentCode as () => string
    const currentFile = pane.props?.getCurrentFilePath as () => string
    const activateCommands = pane.props
      ?.activateCurrentModelingCommands as () => void
    expect(currentCode()).toBe('first = 1mm')
    expect(currentFile()).toBe('/project/main.kcl')
    activateCommands()
    expect(first.activateCommands).toHaveBeenCalledOnce()
    document.value = second
    expect(currentCode()).toBe('second = 2mm')
    expect(currentFile()).toBe('/project/other.kcl')
    activateCommands()
    expect(second.activateCommands).toHaveBeenCalledOnce()
  })
})
