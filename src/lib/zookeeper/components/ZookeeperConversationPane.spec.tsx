import { signal } from '@preact/signals-core'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
// eslint-disable-next-line zds/no-react-router-hooks -- URL-state migration: observe query cleanup in the legacy prompt flow (useLocation).
import { MemoryRouter, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import type * as LocalModelingCommandModule from '@src/lib/localModeling/command'

const conversationRender = vi.hoisted(() => vi.fn())
const suggestLocalModelingCommand = vi.hoisted(() => vi.fn())
const applyLocalModelingSuggestion = vi.hoisted(() => vi.fn())
const toastError = vi.hoisted(() => vi.fn())

vi.mock('react-hot-toast', () => ({ default: { error: toastError } }))

vi.mock('@src/lib/localModeling/command', async (importOriginal) => ({
  ...(await importOriginal<typeof LocalModelingCommandModule>()),
  suggestLocalModelingCommand,
}))

vi.mock('@src/lib/localModeling/apply', () => ({
  applyLocalModelingSuggestion,
}))

vi.mock('@src/lib/isDesktop', () => ({ isDesktop: () => true }))

vi.mock('@src/lib/zookeeper/components/ZookeeperConversation', () => ({
  ZookeeperConversation: (props: ZookeeperConversationProps) => {
    conversationRender(props)
    return null
  },
}))

vi.mock('@src/lib/zookeeper/components/ZookeeperConversationWelcome', () => ({
  ZookeeperConversationWelcome: () => <div>Welcome</div>,
}))

import type {
  QueuedMessage,
  ZookeeperConversationProps,
} from '@src/lib/zookeeper/components/ZookeeperConversation'
import { ZookeeperConversationPane } from '@src/lib/zookeeper/components/ZookeeperConversationPane'
import {
  KCL_MIGRATION_PROMPT,
  recordMigrationRestoreCandidate,
} from '@src/lib/zookeeper/kclMigrationRestore'
import type { ZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'
import type {
  Conversation,
  MlCopilotModeOption,
  ZookeeperAttachmentFetchState,
  ZookeeperManagerContext,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import { localModelingReadinessSignal } from '@src/lib/localModeling/readiness'
import {
  ZookeeperManagerStates,
  ZookeeperManagerTransitions,
} from '@src/lib/zookeeper/zookeeperManagerMachine'

const completedConversation: Conversation = {
  exchanges: [
    {
      request: {
        type: 'user',
        content: 'make a cube 10mm',
      },
      responses: [
        {
          end_of_stream: {
            whole_response: 'Done.',
          },
        },
      ],
      deltasAggregated: 'Done.',
    },
  ],
}

const interruptedConversation: Conversation = {
  exchanges: [
    {
      request: {
        type: 'user',
        content: 'finish the bracket',
      },
      responses: [],
      deltasAggregated: '',
    },
  ],
}

type FakeSnapshot = {
  value: string
  context: {
    abruptlyClosed: boolean
    attachmentFetches: Record<string, ZookeeperAttachmentFetchState>
    attachmentsLoadedForCurrentPrompt: boolean
    awaitingResponse: boolean
    isSendingMigration?: boolean
    migrationOriginals?: ZookeeperManagerContext['migrationOriginals']
    accessDeniedCode?: 'payment_method_failed'
    closeReason?: string
    conversation?: Conversation
    conversationId?: string
    defaultMode?: string
    modeOptions?: MlCopilotModeOption[]
    setupFailed: boolean
    replayNextCursor?: string
    replayPageRequestId?: string
    replayPageError?: string
  }
  matches: (state: unknown) => boolean
}

const createFakeActor = (
  context: Partial<FakeSnapshot['context']> = {},
  value: string = ZookeeperManagerStates.Ready
) => {
  let snapshot: FakeSnapshot
  const listeners = new Set<(next: FakeSnapshot) => void>()

  const makeSnapshot = (
    nextContext: Partial<FakeSnapshot['context']>,
    nextValue: string
  ): FakeSnapshot => ({
    value: nextValue,
    context: {
      abruptlyClosed: false,
      attachmentFetches: {},
      attachmentsLoadedForCurrentPrompt: true,
      awaitingResponse: false,
      setupFailed: false,
      ...nextContext,
    },
    matches: (state) => state === nextValue,
  })

  snapshot = makeSnapshot(context, value)

  const setSnapshot = (
    nextContext: Partial<FakeSnapshot['context']>,
    nextValue = snapshot.value
  ) => {
    snapshot = makeSnapshot({ ...snapshot.context, ...nextContext }, nextValue)
    for (const listener of listeners) {
      listener(snapshot)
    }
  }

  return {
    actor: {
      getSnapshot: () => snapshot,
      subscribe: (listener: (next: FakeSnapshot) => void) => {
        listeners.add(listener)
        return {
          unsubscribe: () => listeners.delete(listener),
        }
      },
      send: vi.fn(),
    },
    setSnapshot,
  }
}

const createFakeController = ({
  actorContext,
  actorValue,
  isClearingChat = false,
  isResumingInterruptedTurn = false,
  queue = [],
  showManualConnect = false,
}: {
  actorContext?: Partial<FakeSnapshot['context']>
  actorValue?: string
  isClearingChat?: boolean
  isResumingInterruptedTurn?: boolean
  queue?: QueuedMessage[]
  showManualConnect?: boolean
} = {}) => {
  const actor = createFakeActor(actorContext, actorValue)
  const queueSignal = signal<QueuedMessage[]>(queue)
  const clearingSignal = signal(isClearingChat)
  const resumingSignal = signal(isResumingInterruptedTurn)
  const manualConnectSignal = signal(showManualConnect)
  const methods = {
    cancel: vi.fn(),
    checkBillingAccess: vi.fn(),
    dispose: vi.fn(),
    reconnect: vi.fn(),
    migrateKcl: vi.fn(),
    restoreMigration: vi.fn(async () => {}),
    removeQueued: vi.fn(),
    resumeInterruptedTurn: vi.fn(),
    sendOrQueue: vi.fn(),
    startConversation: vi.fn().mockResolvedValue(undefined),
    steer: vi.fn(),
    updateAuthToken: vi.fn(),
  }
  const controller = {
    actor: actor.actor,
    isClearingChat: clearingSignal,
    isResumingInterruptedTurn: resumingSignal,
    projectPath: '/projects/cube',
    queue: queueSignal,
    showManualConnect: manualConnectSignal,
    ...methods,
  } as unknown as ZookeeperSessionController

  return {
    ...actor,
    ...methods,
    clearingSignal,
    controller,
    manualConnectSignal,
    queueSignal,
    resumingSignal,
  }
}

type PaneProps = Parameters<typeof ZookeeperConversationPane>[0]

const createPaneProps = (
  controller: ZookeeperSessionController,
  overrides: Partial<PaneProps> = {}
): PaneProps => ({
  controller,
  selectionRanges: {
    graphSelections: [],
    otherSelections: [],
  },
  getCurrentCode: () => 'current code',
  getCurrentFilePath: () => '/project/main.kcl',
  zookeeperMode: {
    project: undefined,
    user: undefined,
  } as PaneProps['zookeeperMode'],
  ...overrides,
})
const latestConversationProps = () => {
  const calls = conversationRender.mock.calls
  return calls[calls.length - 1][0] as ZookeeperConversationProps
}

const LocationProbe = () => {
  const location = useLocation()
  return <output data-testid="location-search">{location.search}</output>
}

beforeEach(() => {
  conversationRender.mockClear()
  suggestLocalModelingCommand.mockReset()
  applyLocalModelingSuggestion.mockReset()
  toastError.mockReset()
  localModelingReadinessSignal.value = { status: 'idle' }
})

describe('ZookeeperConversationPane', () => {
  test('sends ordinary prompts to Zookeeper unchanged', () => {
    const fake = createFakeController()
    render(
      <MemoryRouter>
        <ZookeeperConversationPane {...createPaneProps(fake.controller)} />
      </MemoryRouter>
    )

    act(() =>
      latestConversationProps().onProcess('Round this edge by 2 mm', 'auto', [])
    )
    expect(fake.sendOrQueue).toHaveBeenCalledWith(
      'Round this edge by 2 mm',
      'auto',
      []
    )
    expect(suggestLocalModelingCommand).not.toHaveBeenCalled()
  })

  test('routes an unprefixed supported request through the local command', async () => {
    vi.stubEnv('MODE', 'development')
    localModelingReadinessSignal.value = { status: 'ready' }
    try {
      suggestLocalModelingCommand.mockResolvedValue({
        status: 'suggested',
        suggestion: {
          command: 'Fillet',
          argument: 'radius',
          expression: '2mm',
          scope: 'selected',
        },
      })
      applyLocalModelingSuggestion.mockResolvedValue({ status: 'submitted' })
      const fake = createFakeController()
      render(
        <MemoryRouter>
          <ZookeeperConversationPane
            {...createPaneProps(fake.controller, {
              selectionRanges: {
                graphSelections: [{ engineEntityId: 'selected-edge' }],
                otherSelections: [],
              },
            })}
          />
        </MemoryRouter>
      )
      act(() =>
        latestConversationProps().onProcess(
          'Round this edge by 2 mm',
          'auto',
          []
        )
      )
      await waitFor(() =>
        expect(applyLocalModelingSuggestion).toHaveBeenCalledOnce()
      )
      expect(fake.sendOrQueue).not.toHaveBeenCalled()
      expect(suggestLocalModelingCommand).toHaveBeenCalledWith(
        'Round this edge by 2 mm',
        expect.any(AbortSignal)
      )
      expect(toastError).not.toHaveBeenCalled()
      expect(latestConversationProps()).not.toHaveProperty('localModelingState')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  test('routes whole-model color without a selection through mini', async () => {
    vi.stubEnv('MODE', 'development')
    localModelingReadinessSignal.value = { status: 'ready' }
    try {
      suggestLocalModelingCommand.mockResolvedValue({
        status: 'suggested',
        suggestion: {
          command: 'Appearance',
          argument: 'color',
          expression: '#0000FF',
          scope: 'model',
        },
      })
      applyLocalModelingSuggestion.mockResolvedValue({ status: 'submitted' })
      const fake = createFakeController()
      render(
        <MemoryRouter>
          <ZookeeperConversationPane {...createPaneProps(fake.controller)} />
        </MemoryRouter>
      )
      act(() =>
        latestConversationProps().onProcess(
          'Change the colour of this model to blue',
          'auto',
          []
        )
      )
      await waitFor(() =>
        expect(applyLocalModelingSuggestion).toHaveBeenCalledWith(
          {
            command: 'Appearance',
            argument: 'color',
            expression: '#0000FF',
            scope: 'model',
          },
          { graphSelections: [], otherSelections: [] },
          expect.any(AbortSignal),
          expect.any(Function)
        )
      )
      expect(fake.sendOrQueue).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  test('forwards an unsupported unprefixed request once with its mode', async () => {
    vi.stubEnv('MODE', 'development')
    localModelingReadinessSignal.value = { status: 'ready' }
    try {
      suggestLocalModelingCommand.mockResolvedValue({
        status: 'unsupported',
        reason: 'Unsupported request.',
      })
      const fake = createFakeController()
      render(
        <MemoryRouter>
          <ZookeeperConversationPane
            {...createPaneProps(fake.controller, {
              selectionRanges: {
                graphSelections: [{ engineEntityId: 'selected-edge' }],
                otherSelections: [],
              },
            })}
          />
        </MemoryRouter>
      )
      act(() =>
        latestConversationProps().onProcess(
          'Round this edge by 2 mm',
          'deep',
          []
        )
      )
      await waitFor(() =>
        expect(fake.sendOrQueue).toHaveBeenCalledExactlyOnceWith(
          'Round this edge by 2 mm',
          'deep',
          []
        )
      )
      expect(toastError).not.toHaveBeenCalled()
      expect(applyLocalModelingSuggestion).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  test('does not forward an unsupported request after the file changes', async () => {
    vi.stubEnv('MODE', 'development')
    localModelingReadinessSignal.value = { status: 'ready' }
    try {
      let finishSuggestion: (value: unknown) => void = () => {}
      suggestLocalModelingCommand.mockReturnValue(
        new Promise((resolve) => {
          finishSuggestion = resolve
        })
      )
      let activeFile = '/project/main.kcl'
      const fake = createFakeController()
      render(
        <MemoryRouter>
          <ZookeeperConversationPane
            {...createPaneProps(fake.controller, {
              selectionRanges: {
                graphSelections: [{ engineEntityId: 'selected-edge' }],
                otherSelections: [],
              },
            })}
            getCurrentFilePath={() => activeFile}
          />
        </MemoryRouter>
      )
      act(() =>
        latestConversationProps().onProcess(
          'Round this edge by 2 mm',
          'auto',
          []
        )
      )
      await waitFor(() =>
        expect(suggestLocalModelingCommand).toHaveBeenCalled()
      )
      activeFile = '/project/other.kcl'
      await act(async () => {
        finishSuggestion({
          status: 'unsupported',
          reason: 'Unsupported request.',
        })
      })
      expect(fake.sendOrQueue).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  test('routes mini-prefixed prompts to the local suggestion path', async () => {
    vi.stubEnv('MODE', 'development')
    try {
      applyLocalModelingSuggestion.mockResolvedValue({
        status: 'needs-selection',
        reason: 'Select the edges to use, then retry.',
      })
      suggestLocalModelingCommand.mockResolvedValue({
        status: 'suggested',
        suggestion: {
          command: 'Fillet',
          argument: 'radius',
          expression: '2mm',
          scope: 'selected',
        },
      })
      const fake = createFakeController()
      render(
        <MemoryRouter>
          <ZookeeperConversationPane {...createPaneProps(fake.controller)} />
        </MemoryRouter>
      )

      act(() =>
        latestConversationProps().onProcess(
          'mini: Round this edge by 2 mm',
          'auto',
          []
        )
      )
      await waitFor(() =>
        expect(toastError).toHaveBeenCalledWith(
          'Select the edges to use, then retry.'
        )
      )
      expect(suggestLocalModelingCommand).toHaveBeenCalledWith(
        'Round this edge by 2 mm',
        expect.any(AbortSignal)
      )
      expect(fake.sendOrQueue).not.toHaveBeenCalled()
      expect(applyLocalModelingSuggestion).toHaveBeenCalledWith(
        {
          command: 'Fillet',
          argument: 'radius',
          expression: '2mm',
          scope: 'selected',
        },
        { graphSelections: [], otherSelections: [] },
        expect.any(AbortSignal),
        expect.any(Function)
      )
    } finally {
      vi.unstubAllEnvs()
    }
  })

  test('does not apply a mini command after the selection changes', async () => {
    vi.stubEnv('MODE', 'development')
    try {
      let finishSuggestion: (value: unknown) => void = () => {}
      suggestLocalModelingCommand.mockReturnValue(
        new Promise((resolve) => {
          finishSuggestion = resolve
        })
      )
      applyLocalModelingSuggestion.mockImplementation(
        async (_suggestion, _selection, _signal, getContextChange) =>
          getContextChange() === 'selection'
            ? {
                status: 'unavailable',
                reason:
                  'The selection changed while this request was running. Send it again.',
              }
            : { status: 'submitted' }
      )
      const fake = createFakeController()
      const props = createPaneProps(fake.controller)
      const { rerender } = render(
        <MemoryRouter>
          <ZookeeperConversationPane {...props} />
        </MemoryRouter>
      )

      act(() =>
        latestConversationProps().onProcess(
          'mini: Round this edge by 2 mm',
          'auto',
          []
        )
      )
      rerender(
        <MemoryRouter>
          <ZookeeperConversationPane
            {...props}
            selectionRanges={{
              graphSelections: [{ engineEntityId: 'changed-selection' }],
              otherSelections: [],
            }}
          />
        </MemoryRouter>
      )
      await act(async () => {
        finishSuggestion({
          status: 'suggested',
          suggestion: {
            command: 'Fillet',
            argument: 'radius',
            expression: '2mm',
            scope: 'selected',
          },
        })
      })
      await waitFor(() =>
        expect(toastError).toHaveBeenCalledWith(
          'The selection changed while this request was running. Send it again.'
        )
      )
      expect(applyLocalModelingSuggestion.mock.calls[0][3]()).toBe('selection')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  test('does not apply a mini command after the active file changes', async () => {
    vi.stubEnv('MODE', 'development')
    try {
      let finishSuggestion: (value: unknown) => void = () => {}
      suggestLocalModelingCommand.mockReturnValue(
        new Promise((resolve) => {
          finishSuggestion = resolve
        })
      )
      applyLocalModelingSuggestion.mockImplementation(
        async (_suggestion, _selection, _signal, getContextChange) =>
          getContextChange() === 'file'
            ? {
                status: 'unavailable',
                reason:
                  'The active file changed while this request was running. Send it again.',
              }
            : { status: 'submitted' }
      )
      let activeFile = '/project/main.kcl'
      const fake = createFakeController()
      render(
        <MemoryRouter>
          <ZookeeperConversationPane
            {...createPaneProps(fake.controller)}
            getCurrentFilePath={() => activeFile}
          />
        </MemoryRouter>
      )

      act(() =>
        latestConversationProps().onProcess(
          'mini: Round this edge by 2 mm',
          'auto',
          []
        )
      )
      activeFile = '/project/other.kcl'
      await act(async () => {
        finishSuggestion({
          status: 'suggested',
          suggestion: {
            command: 'Fillet',
            argument: 'radius',
            expression: '2mm',
            scope: 'selected',
          },
        })
      })
      await waitFor(() =>
        expect(toastError).toHaveBeenCalledWith(
          'The active file changed while this request was running. Send it again.'
        )
      )
      expect(applyLocalModelingSuggestion.mock.calls[0][3]()).toBe('file')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  test('maps history paging state and delegates page requests to the actor', () => {
    const fake = createFakeController({
      actorContext: {
        conversation: completedConversation,
        replayNextCursor: 'older-cursor',
        replayPageRequestId: 'pending-request',
        replayPageError: 'Please try again',
      },
    })
    render(
      <MemoryRouter>
        <ZookeeperConversationPane {...createPaneProps(fake.controller)} />
      </MemoryRouter>
    )
    const props = latestConversationProps()
    expect(props.canLoadOlderMessages).toBe(true)
    expect(props.isLoadingOlderMessages).toBe(true)
    expect(props.olderMessagesError).toBe('Please try again')
    act(() => props.onLoadOlderMessages?.())
    expect(fake.actor.send).toHaveBeenCalledWith({
      type: ZookeeperManagerTransitions.ReplayPageFetch,
    })
  })

  test('reconnects a terminal history error without clearing the conversation', () => {
    const fake = createFakeController({
      actorContext: {
        conversation: completedConversation,
        replayPageError: 'Please reconnect',
      },
    })
    render(
      <MemoryRouter>
        <ZookeeperConversationPane {...createPaneProps(fake.controller)} />
      </MemoryRouter>
    )
    act(() => latestConversationProps().onReconnect())
    expect(fake.actor.send).toHaveBeenCalledWith({
      type: ZookeeperManagerTransitions.AbruptClose,
    })
    expect(fake.reconnect).toHaveBeenCalledOnce()
    expect(fake.actor.send.mock.invocationCallOrder[0]).toBeLessThan(
      fake.reconnect.mock.invocationCallOrder[0]
    )
  })

  test('starts a fresh chat when loading the existing conversation fails', () => {
    const fake = createFakeController({
      actorContext: { conversationId: 'unavailable-chat', setupFailed: true },
    })
    render(
      <MemoryRouter>
        <ZookeeperConversationPane {...createPaneProps(fake.controller)} />
      </MemoryRouter>
    )

    act(() => latestConversationProps().onNewChat?.())
    expect(fake.startConversation).toHaveBeenCalledOnce()
    expect(fake.reconnect).not.toHaveBeenCalled()
  })

  test('maps actor state, controller signals, and visual context to the conversation', () => {
    const attachmentFetches = {
      'prompt:0:0': { status: 'loading' as const },
    }
    const queuedMessage: QueuedMessage = {
      id: 'queued-message',
      text: 'add a fillet',
      mode: 'edit',
      attachments: [],
    }
    const modeOptions = [
      {
        id: 'edit',
        label: 'Edit',
        description: 'Edit the model',
        icon: 'sparkles',
        disabled: false,
      } as MlCopilotModeOption,
    ]
    const fake = createFakeController({
      actorContext: {
        attachmentFetches,
        attachmentsLoadedForCurrentPrompt: false,
        accessDeniedCode: 'payment_method_failed',
        awaitingResponse: true,
        closeReason: 'Connection lost.',
        conversation: completedConversation,
        conversationId: 'conversation-id',
        defaultMode: 'server-mode',
        modeOptions,
        setupFailed: true,
      },
      actorValue: ZookeeperManagerStates.Setup,
      isClearingChat: true,
      queue: [queuedMessage],
      showManualConnect: true,
    })

    render(
      <MemoryRouter>
        <ZookeeperConversationPane
          {...createPaneProps(fake.controller, {
            zookeeperMode: {
              project: 'project-mode',
              user: 'user-mode',
            } as PaneProps['zookeeperMode'],
            userAvatarSrc: 'avatar.png',
          })}
        />
      </MemoryRouter>
    )

    const props = latestConversationProps()
    expect(props.conversation).toBe(completedConversation)
    expect(props.attachmentFetches).toBe(attachmentFetches)
    expect(props.isLoading).toBe(false)
    expect(props.isLoadingAttachments).toBe(true)
    expect(props.contexts).toEqual([
      {
        type: 'selections',
        data: {
          graphSelections: [],
          otherSelections: [],
        },
      },
    ])
    expect(props.needsReconnect).toBe(true)
    expect(props.connectionError).toBe('No internet connection.')
    expect(props.connectionFailed).toBe(true)
    expect(props.accessDeniedCode).toBe('payment_method_failed')
    expect(props.showManualConnect).toBe(true)
    expect(props.isClearingChat).toBe(true)
    expect(props.loadingMessage).toBe('Connecting to Zookeeper...')
    expect(props.disabled).toBe(true)
    expect(props.hasPromptCompleted).toBe(false)
    expect(props.isProcessing).toBe(true)
    expect(props.queue).toEqual([queuedMessage])
    expect(props.initialMlCopilotMode).toBe('project-mode')
    expect(props.modeOptions).toBe(modeOptions)
    expect(props.modeScopeKey).toBe('/projects/cube')
    expect(props.userAvatarSrc).toBe('avatar.png')
  })

  test('stays reactive to actor state and controller signals', () => {
    const fake = createFakeController({
      actorContext: {
        conversation: completedConversation,
        conversationId: 'conversation-id',
      },
    })

    render(
      <MemoryRouter>
        <ZookeeperConversationPane {...createPaneProps(fake.controller)} />
      </MemoryRouter>
    )

    expect(latestConversationProps().needsReconnect).toBe(false)

    act(() => {
      fake.manualConnectSignal.value = true
      fake.queueSignal.value = [
        {
          id: 'queued-message',
          text: 'shell the part',
          attachments: [],
        },
      ]
      fake.setSnapshot({
        awaitingResponse: true,
        conversation: undefined,
      })
    })

    const props = latestConversationProps()
    expect(props.needsReconnect).toBe(true)
    expect(props.isLoading).toBe(true)
    expect(props.isProcessing).toBe(true)
    expect(props.queue).toEqual([
      {
        id: 'queued-message',
        text: 'shell the part',
        attachments: [],
      },
    ])
  })

  test('delegates conversation actions to the session controller', () => {
    const fake = createFakeController({
      actorContext: { conversation: completedConversation },
    })
    const onMlCopilotModeChange = vi.fn()
    render(
      <MemoryRouter>
        <ZookeeperConversationPane
          {...createPaneProps(fake.controller, {
            canMigrateKcl: true,
            onMlCopilotModeChange,
          })}
        />
      </MemoryRouter>
    )
    const props = latestConversationProps()
    const attachment = new File(['model'], 'model.kcl')
    const attachmentRef = {
      prompt_id: '00000000-0000-4000-8000-000000000001',
      seq: 3,
      index: 1,
      content_hash:
        'sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    }

    props.onProcess('make a cylinder', 'edit', [attachment])
    props.onFetchAttachment?.(attachmentRef)
    props.onReconnect()
    props.onCheckBilling?.()
    props.onCancel()
    props.onMigrateKcl?.()
    props.onResumeInterruptedTurn?.()
    props.onRemoveFromQueue('queued-message')
    props.onSteer('steered-message')
    props.onMlCopilotModeChange?.('ask')

    expect(fake.sendOrQueue).toHaveBeenCalledWith('make a cylinder', 'edit', [
      attachment,
    ])
    expect(fake.actor.send).toHaveBeenCalledWith({
      type: ZookeeperManagerTransitions.AttachmentFetch,
      attachmentRef,
    })
    expect(fake.reconnect).toHaveBeenCalledOnce()
    expect(fake.checkBillingAccess).toHaveBeenCalledOnce()
    expect(fake.cancel).toHaveBeenCalledOnce()
    expect(fake.migrateKcl).toHaveBeenCalledOnce()
    expect(fake.resumeInterruptedTurn).toHaveBeenCalledOnce()
    expect(fake.removeQueued).toHaveBeenCalledWith('queued-message')
    expect(fake.steer).toHaveBeenCalledWith('steered-message')
    expect(onMlCopilotModeChange).toHaveBeenCalledWith('ask')
  })

  test('offers Restore after a migration stops and requires confirmation', async () => {
    const original = {
      requestId: 'migration-b',
      projectId: 'local:project',
      savedAt: 1,
    }
    const migrationError = {
      error: { detail: 'Migration could not complete.' },
    }
    const migrated = {
      ...completedConversation.exchanges[0],
      responses: [
        migrationError,
        ...completedConversation.exchanges[0].responses,
      ],
      migrationRequestId: original.requestId,
    }
    const replayed = {
      ...interruptedConversation.exchanges[0],
      request: {
        type: 'user' as const,
        content: KCL_MIGRATION_PROMPT,
        project_name: original.projectId,
      },
    }
    const fake = createFakeController({
      actorContext: { conversation: completedConversation },
    })
    render(
      <MemoryRouter>
        <ZookeeperConversationPane
          {...createPaneProps(fake.controller, { canMigrateKcl: true })}
        />
      </MemoryRouter>
    )
    expect(latestConversationProps().onMigrateKcl).toBeDefined()

    act(() => {
      fake.queueSignal.value = [
        {
          id: original.requestId,
          text: 'Migrate this project to KCL 3.0.',
          attachments: [],
          migration: {
            request_id: original.requestId,
            project_snapshot: {
              project_id: original.projectId,
              snapshot_id: original.requestId,
            },
          },
        },
      ]
    })
    expect(latestConversationProps().onMigrateKcl).toBeUndefined()

    act(() => {
      fake.setSnapshot({ isSendingMigration: true })
      fake.queueSignal.value = []
    })
    expect(latestConversationProps().onMigrateKcl).toBeUndefined()

    act(() => {
      fake.setSnapshot({
        isSendingMigration: false,
        awaitingResponse: true,
        conversation: {
          exchanges: [
            {
              ...interruptedConversation.exchanges[0],
              migrationRequestId: original.requestId,
            },
          ],
        },
        migrationOriginals: [original],
      })
    })
    expect(latestConversationProps().onMigrateKcl).toBeUndefined()
    expect(latestConversationProps().onRestoreMigration).toBeUndefined()

    recordMigrationRestoreCandidate(
      fake.controller.projectPath,
      original.requestId
    )
    try {
      act(() => {
        fake.setSnapshot(
          {
            awaitingResponse: false,
            conversation: { exchanges: [replayed] },
          },
          ZookeeperManagerStates.ContinueCheck
        )
      })
      expect(latestConversationProps().onMigrateKcl).toBeUndefined()

      act(() => {
        fake.setSnapshot(
          {
            awaitingResponse: true,
            conversation: {
              exchanges: [{ ...replayed, responses: [migrationError] }],
            },
          },
          ZookeeperManagerStates.Ready
        )
      })
      expect(latestConversationProps().onMigrateKcl).toBeUndefined()
      expect(latestConversationProps().onRestoreMigration).toBeUndefined()
    } finally {
      localStorage.removeItem(
        `zookeeper.migrationRestoreCandidate.${fake.controller.projectPath}`
      )
    }

    act(() => {
      fake.setSnapshot({
        awaitingResponse: false,
        conversation: { exchanges: [migrated] },
      })
    })
    expect(latestConversationProps().onRestoreMigration).toBeDefined()
    expect(latestConversationProps().onMigrateKcl).toBeDefined()
    act(() => latestConversationProps().onRestoreMigration?.())
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(fake.restoreMigration).not.toHaveBeenCalled()
    act(() => latestConversationProps().onRestoreMigration?.())
    fireEvent.click(screen.getByRole('button', { name: 'Restore files' }))
    await waitFor(() =>
      expect(fake.restoreMigration).toHaveBeenCalledWith(original.requestId)
    )

    act(() => {
      fake.setSnapshot({
        conversation: {
          exchanges: [migrated, ...completedConversation.exchanges],
        },
      })
    })
    expect(latestConversationProps().onRestoreMigration).toBeUndefined()
  })

  test('checks billing access after returning from the billing page', () => {
    const fake = createFakeController({
      actorContext: {
        accessDeniedCode: 'payment_method_failed',
        setupFailed: true,
      },
    })
    render(
      <MemoryRouter>
        <ZookeeperConversationPane {...createPaneProps(fake.controller)} />
      </MemoryRouter>
    )

    latestConversationProps().onOpenBilling?.()
    window.dispatchEvent(new Event('focus'))

    expect(fake.checkBillingAccess).toHaveBeenCalledOnce()

    window.dispatchEvent(new Event('focus'))
    expect(fake.checkBillingAccess).toHaveBeenCalledOnce()
  })

  test('keeps prompts disabled and wires manual fallback for an interrupted turn', () => {
    const fake = createFakeController({
      actorContext: {
        awaitingResponse: false,
        conversation: interruptedConversation,
      },
      actorValue: ZookeeperManagerStates.WaitForContinueCheck,
      isResumingInterruptedTurn: false,
    })
    render(
      <MemoryRouter>
        <ZookeeperConversationPane {...createPaneProps(fake.controller)} />
      </MemoryRouter>
    )

    const props = latestConversationProps()
    expect(props.interruptedTurnAwaitingResume).toBe(true)
    expect(props.isResumingInterruptedTurn).toBe(false)
    expect(props.disabled).toBe(true)
    expect(props.hasPromptCompleted).toBe(false)

    props.onResumeInterruptedTurn?.()
    expect(fake.resumeInterruptedTurn).toHaveBeenCalledOnce()
  })

  test('consumes the URL prompt and falls back through user and server modes', async () => {
    const fake = createFakeController({
      actorContext: {
        conversation: completedConversation,
        defaultMode: 'server-mode',
      },
    })
    render(
      <MemoryRouter
        initialEntries={[
          '/projects/cube?zookeeper-prompt=make+a+gear&ttc-prompt=legacy&keep=yes',
        ]}
      >
        <ZookeeperConversationPane
          {...createPaneProps(fake.controller, {
            zookeeperMode: {
              project: undefined,
              user: 'user-mode',
            } as PaneProps['zookeeperMode'],
          })}
        />
        <LocationProbe />
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(latestConversationProps().defaultPrompt).toBe('make a gear')
      expect(screen.getByTestId('location-search')).toHaveTextContent(
        '?keep=yes'
      )
    })
    expect(latestConversationProps().initialMlCopilotMode).toBe('user-mode')
  })
})
