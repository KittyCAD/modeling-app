import { Setting } from '@src/lib/settings/Setting'
import {
  ZookeeperConversationPaneWrapper,
  ZookeeperPane,
} from '@src/lib/zookeeper/components/ZookeeperConversationPaneWrapper'
import type { ZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import {
  commandSystemService,
  type CommandSystemService,
} from '@src/registry/contracts/commands'
import {
  homeProjectActionsService,
  homeProjectEntriesFacet,
  type HomeProjectActionsService,
  type HomeProjectEntryContribution,
} from '@src/registry/contracts/homeProjects'
import { contribute, provide, Registry, slot } from 'plankton'

let registry: Registry | undefined

const mocks = vi.hoisted(() => ({
  browserSaveFile: vi.fn(async () => undefined),
  contextModeling: { selectionRanges: [] },
  conversation: { exchanges: [] },
  markdown: vi.fn(() => '# Conversation'),
  migrationEnabled: false,
  kclVersion: '2.0',
  paneProps: undefined as Record<string, unknown> | undefined,
  settings: {
    app: { zookeeperMode: { project: undefined, user: undefined } },
  },
  settingsSend: vi.fn(),
  user: { id: 'user-id', image: 'avatar.png' },
}))

vi.mock('@headlessui/react', () => ({
  Menu: {
    Item: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  },
}))

vi.mock('@src/components/layout/Panel', () => ({
  LayoutPanel: ({
    children,
    className,
    id,
    title,
  }: {
    children: React.ReactNode
    className: string
    id: string
    title: string
  }) => (
    <section
      className={className}
      data-testid="layout-panel"
      id={id}
      title={title}
    >
      {children}
    </section>
  ),
  LayoutPanelHeader: ({
    Menu,
    icon,
    id,
    onClose,
    title,
  }: {
    Menu: React.ReactNode
    icon: string
    id: string
    onClose?: () => void
    title: string
  }) => (
    <header data-icon={icon} data-testid="layout-panel-header" id={id}>
      <span>{title}</span>
      <button type="button" onClick={onClose}>
        Close
      </button>
      {Menu}
    </header>
  ),
}))

vi.mock('@src/components/layout/Panel/HeaderMenu', () => ({
  HeaderMenu: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}))

vi.mock('@src/lib/zookeeper/components/ZookeeperConversationPane', () => ({
  ZookeeperConversationPane: (props: Record<string, unknown>) => {
    mocks.paneProps = props
    return <div data-testid="conversation-pane" />
  },
}))

vi.mock('@src/hooks/useModelingContext', () => ({
  useModelingContext: () => ({ context: mocks.contextModeling }),
}))

vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    registry,
    auth: {
      useUser: () => mocks.user,
    },
    userFeatures: {
      useHas: (feature: string) =>
        feature === 'zookeeper_kcl_migration' && mocks.migrationEnabled,
    },
    projectSignal: {
      value: {
        executingEditor: {
          value: { kclProgramVersionSignal: { value: mocks.kclVersion } },
        },
      },
    },
    settings: {
      actor: { send: mocks.settingsSend },
      useSettings: () => mocks.settings,
    },
  }),
}))

vi.mock('@src/lib/browserSaveFile', () => ({
  browserSaveFile: mocks.browserSaveFile,
}))

vi.mock('@src/lib/zookeeper/zookeeperManagerMachine', () => ({
  ZookeeperConversationToMarkdown: mocks.markdown,
}))

const actor = {
  getSnapshot: () => ({
    context: {
      conversation: mocks.conversation,
      conversationId: 'conversation-123',
    },
  }),
}
const controller = { actor } as unknown as ZookeeperSessionController

function renderWrapper(onClose = vi.fn()) {
  return {
    onClose,
    ...render(
      <ZookeeperConversationPaneWrapper
        controller={controller}
        layout={{
          id: 'zookeeper',
          label: 'Zookeeper',
        }}
        onClose={onClose}
      />
    ),
  }
}

describe('ZookeeperConversationPaneWrapper', () => {
  beforeEach(() => {
    mocks.browserSaveFile.mockClear()
    mocks.markdown.mockClear()
    mocks.paneProps = undefined
    mocks.migrationEnabled = false
    mocks.kclVersion = '2.0'
    mocks.settingsSend.mockClear()
  })

  test('passes New chat to the composer without duplicating it in the Area header', () => {
    const onNewChat = vi.fn()
    render(
      <ZookeeperPane
        controller={controller}
        composer={{ autoFocus: false, onNewChat }}
        selectionRanges={null}
        zookeeperMode={
          new Setting<string | undefined>({
            defaultValue: undefined,
            validate: () => true,
          })
        }
      />
    )
    expect(mocks.paneProps).toMatchObject({ composer: { onNewChat } })
    expect(screen.queryByRole('button', { name: 'New chat' })).toBeNull()
  })

  test('renders the pane chrome and wires the presentation props', () => {
    const { onClose } = renderWrapper()

    expect(screen.getByTestId('layout-panel')).toMatchObject({
      className: 'border-none',
      id: 'zookeeper-pane',
      title: 'Zookeeper',
    })
    expect(screen.getByTestId('layout-panel-header')).toHaveAttribute(
      'data-icon',
      'sparkles'
    )

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledOnce()

    expect(mocks.paneProps).toMatchObject({
      controller,
      selectionRanges: mocks.contextModeling.selectionRanges,
      zookeeperMode: mocks.settings.app.zookeeperMode,
      userAvatarSrc: mocks.user.image,
    })

    const changeMode = mocks.paneProps?.onMlCopilotModeChange as (
      mode: string
    ) => void
    changeMode('text-to-cad')

    expect(mocks.settingsSend).toHaveBeenCalledWith({
      type: 'set.app.zookeeperMode',
      data: { level: 'project', value: 'text-to-cad' },
    })
  })

  test.each([
    { enabled: true, version: '2.0', eligible: true },
    { enabled: false, version: '2.0', eligible: false },
    { enabled: true, version: '3.0', eligible: false },
  ])(
    'offers migration only for enabled KCL 2 entrypoints: $enabled/$version',
    ({ enabled, version, eligible }) => {
      mocks.migrationEnabled = enabled
      mocks.kclVersion = version
      renderWrapper()

      expect(mocks.paneProps?.canMigrateKcl).toBe(eligible)
    }
  )

  test('offers an editable copy when the view-only project becomes available', async () => {
    await using currentRegistry = new Registry()
    registry = currentRegistry
    const projects = slot([])
    const send = vi.fn()
    await registry.configure([
      projects,
      provide(commandSystemService, {
        send,
      } as unknown as CommandSystemService),
      provide(homeProjectActionsService, {
        canDuplicateToLibrary: () => true,
      } as unknown as HomeProjectActionsService),
    ])
    const path = '/projects/readonly'
    const view = render(
      <ZookeeperConversationPaneWrapper
        readOnlyProjectPath={path}
        layout={{
          id: 'zookeeper',
          label: 'Zookeeper',
        }}
      />
    )
    try {
      expect(screen.getByText('This project is view-only')).toBeVisible()
      expect(
        screen.queryByRole('button', { name: 'Create an editable copy' })
      ).not.toBeInTheDocument()

      await act(() =>
        currentRegistry.replace(projects, [
          contribute(
            homeProjectEntriesFacet,
            (): HomeProjectEntryContribution => ({
              id: 'view-only-project',
              source: 'remote',
              status: 'cloud-only',
              name: 'View-only project',
              projectPath: path,
              readWriteAccess: false,
            })
          ),
        ])
      )
      fireEvent.click(
        screen.getByRole('button', { name: 'Create an editable copy' })
      )
      expect(send).toHaveBeenCalledWith({
        type: 'Find and select command',
        data: {
          groupId: 'projects',
          name: 'Duplicate project',
          argDefaultValues: { project: 'view-only-project' },
        },
      })
    } finally {
      view.unmount()
      registry = undefined
    }
  })

  test('exports the current conversation from the header menu', () => {
    renderWrapper()

    fireEvent.click(screen.getByRole('button', { name: 'Export conversation' }))

    expect(mocks.markdown).toHaveBeenCalledWith(mocks.conversation)
    expect(mocks.browserSaveFile).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'text/markdown' }),
      'conversation-123.md',
      ''
    )
  })
})
