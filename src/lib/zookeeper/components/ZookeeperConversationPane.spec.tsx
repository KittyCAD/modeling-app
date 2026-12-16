import { signal } from '@preact/signals-core'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
// eslint-disable-next-line zds/no-react-router-hooks -- URL-state migration: observe query cleanup in the legacy prompt flow (useLocation).
import { MemoryRouter, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { localKclReadinessSignal } from '@src/lib/localKclReadiness'

const conversationRender = vi.hoisted(() => vi.fn())
const describeLocalKclSelection = vi.hoisted(() => vi.fn())
const suggestLocalKclEdit = vi.hoisted(() => vi.fn())
const applyLocalKclAppend = vi.hoisted(() => vi.fn())
const toastError = vi.hoisted(() => vi.fn())

vi.mock('react-hot-toast', () => ({ default: { error: toastError } }))

vi.mock('@src/lib/boot', () => ({
  app: { singletons: { kclManager: {} }, engineCommandManager: {} },
}))
vi.mock('@src/lib/isDesktop', () => ({ isDesktop: () => true }))
vi.mock('@src/lib/localKclSelectionContext', () => ({
  describeLocalKclSelection,
}))
vi.mock('@src/lib/localKclEdit', () => ({ suggestLocalKclEdit }))
vi.mock('@src/lib/localKclApply', () => ({ applyLocalKclAppend }))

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
  localKclReadinessSignal.value = { status: 'ready' }
  toastError.mockReset()
  conversationRender.mockClear()
  describeLocalKclSelection
    .mockReset()
    .mockResolvedValue('Selected Profile: region001')
  suggestLocalKclEdit.mockReset().mockResolvedValue({
    status: 'generated',
    append: 'extrude001 = extrude(region001, length = 20mm)',
  })
  applyLocalKclAppend.mockReset().mockResolvedValue({ status: 'applied' })
})

describe('ZookeeperConversationPane', () => {
  test('sends ordinary prompts through Zookeeper', () => {
    const fake = createFakeController()
    render(
      <MemoryRouter>
        <ZookeeperConversationPane {...createPaneProps(fake.controller)} />
      </MemoryRouter>
    )
    act(() =>
      latestConversationProps().onProcess(
        'Extrude this sketch 20mm',
        'auto',
        []
      )
    )
    expect(fake.sendOrQueue).toHaveBeenCalledWith(
      'Extrude this sketch 20mm',
      'auto',
      []
    )
    expect(suggestLocalKclEdit).not.toHaveBeenCalled()
  })

  test('sends compatible prompts to Zookeeper while mini is preparing', () => {
    vi.stubEnv('MODE', 'development')
    try {
      localKclReadinessSignal.value = { status: 'loading', progress: 15 }
      const fake = createFakeController()
      render(
        <MemoryRouter>
          <ZookeeperConversationPane
            {...createPaneProps(fake.controller, {
              selectionRanges: {
                graphSelections: [{ engineEntityId: 'selected-face' }],
                otherSelections: [],
              },
            })}
          />
        </MemoryRouter>
      )
      expect(latestConversationProps().localKclReadiness).toEqual({
        status: 'loading',
        progress: 15,
      })
      act(() =>
        latestConversationProps().onProcess(
          'change the colour of this to white',
          'auto',
          []
        )
      )
      expect(fake.sendOrQueue).toHaveBeenCalledWith(
        'change the colour of this to white',
        'auto',
        []
      )
      expect(suggestLocalKclEdit).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  test('writes KCL for an unprefixed request with selected geometry', async () => {
    vi.stubEnv('MODE', 'development')
    try {
      const fake = createFakeController()
      render(
        <MemoryRouter>
          <ZookeeperConversationPane
            {...createPaneProps(fake.controller, {
              selectionRanges: {
                graphSelections: [{ engineEntityId: 'selected-profile' }],
                otherSelections: [],
              },
            })}
          />
        </MemoryRouter>
      )
      act(() =>
        latestConversationProps().onProcess(
          'Extrude this sketch 20mm',
          'auto',
          []
        )
      )
      await waitFor(() => expect(applyLocalKclAppend).toHaveBeenCalledOnce())
      expect(suggestLocalKclEdit).toHaveBeenCalledWith(
        {
          code: 'current code',
          selection: 'Selected Profile: region001',
          prompt: 'Extrude this sketch 20mm',
        },
        expect.any(AbortSignal)
      )
      expect(fake.sendOrQueue).not.toHaveBeenCalled()
      expect(toastError).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  test('writes Appearance KCL for an unprefixed selected-face request', async () => {
    vi.stubEnv('MODE', 'development')
    try {
      describeLocalKclSelection.mockResolvedValue(
        'Selected Body: block; Selected Face: faceId(block, index = 4)'
      )
      suggestLocalKclEdit.mockResolvedValue({
        status: 'generated',
        append: 'appearance001 = appearance(block, color = "#FFFFFF")',
      })
      const fake = createFakeController({
        actorContext: { conversationId: 'current-chat' },
      })
      render(
        <MemoryRouter>
          <ZookeeperConversationPane
            {...createPaneProps(fake.controller, {
              selectionRanges: {
                graphSelections: [{ engineEntityId: 'selected-face' }],
                otherSelections: [],
              },
            })}
          />
        </MemoryRouter>
      )
      act(() =>
        latestConversationProps().onProcess(
          'change the colour of this to white',
          'auto',
          []
        )
      )
      await waitFor(() =>
        expect(applyLocalKclAppend).toHaveBeenCalledWith(
          'appearance001 = appearance(block, color = "#FFFFFF")',
          'current code',
          expect.any(AbortSignal),
          expect.any(Function)
        )
      )
      await waitFor(() =>
        expect(latestConversationProps().localKclActivity).toEqual({
          status: 'applied',
        })
      )
      expect(latestConversationProps().localKclTurns).toEqual([
        expect.objectContaining({
          prompt: 'change the colour of this to white',
          activity: { status: 'applied' },
          completedAt: expect.any(Date),
        }),
      ])
      expect(fake.sendOrQueue).not.toHaveBeenCalled()
      act(() => fake.setSnapshot({ conversationId: 'next-chat' }))
      expect(latestConversationProps().localKclTurns).toEqual([])
    } finally {
      vi.unstubAllEnvs()
    }
  })

  test('shows progress and keeps a failed local edit visible', async () => {
    vi.stubEnv('MODE', 'development')
    try {
      let finishSuggestion: (value: unknown) => void = () => {}
      suggestLocalKclEdit.mockReturnValue(
        new Promise((resolve) => {
          finishSuggestion = resolve
        })
      )
      applyLocalKclAppend.mockResolvedValue({
        status: 'unavailable',
        reason: 'The CAD scene is disconnected.',
      })
      const fake = createFakeController()
      render(
        <MemoryRouter>
          <ZookeeperConversationPane
            {...createPaneProps(fake.controller, {
              selectionRanges: {
                graphSelections: [{ engineEntityId: 'selected-face' }],
                otherSelections: [],
              },
            })}
          />
        </MemoryRouter>
      )

      act(() =>
        latestConversationProps().onProcess(
          'change the colour of this to white',
          'auto',
          []
        )
      )
      await waitFor(() =>
        expect(latestConversationProps().localKclActivity).toEqual({
          status: 'running',
          stage: 'generation',
        })
      )
      await act(async () => {
        finishSuggestion({
          status: 'generated',
          append: 'appearance001 = appearance(block, color = "#FFFFFF")',
        })
      })
      expect(latestConversationProps().localKclActivity).toEqual({
        status: 'failed',
        reason: 'The CAD scene is disconnected.',
      })
      expect(toastError).toHaveBeenCalledWith('The CAD scene is disconnected.')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  test('cancels an active local edit without submitting KCL', async () => {
    vi.stubEnv('MODE', 'development')
    try {
      let finishSuggestion: (value: unknown) => void = () => {}
      suggestLocalKclEdit.mockReturnValue(
        new Promise((resolve) => {
          finishSuggestion = resolve
        })
      )
      const fake = createFakeController()
      render(
        <MemoryRouter>
          <ZookeeperConversationPane
            {...createPaneProps(fake.controller, {
              selectionRanges: {
                graphSelections: [{ engineEntityId: 'selected-face' }],
                otherSelections: [],
              },
            })}
          />
        </MemoryRouter>
      )

      act(() =>
        latestConversationProps().onProcess(
          'change the colour of this to white',
          'auto',
          []
        )
      )
      await waitFor(() =>
        expect(latestConversationProps().localKclActivity).toEqual({
          status: 'running',
          stage: 'generation',
        })
      )
      const signal = suggestLocalKclEdit.mock.calls[0][1] as AbortSignal
      act(() => latestConversationProps().onCancelLocalModeling?.())
      expect(signal.aborted).toBe(true)
      expect(latestConversationProps().localKclActivity).toEqual({
        status: 'cancelled',
      })
      await act(async () => {
        finishSuggestion({
          status: 'generated',
          append: 'appearance001 = appearance(block, color = "#FFFFFF")',
        })
      })
      expect(applyLocalKclAppend).not.toHaveBeenCalled()
      expect(fake.sendOrQueue).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  test('forwards an unsupported unprefixed request once with its mode', async () => {
    vi.stubEnv('MODE', 'development')
    try {
      suggestLocalKclEdit.mockResolvedValue({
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
      expect(applyLocalKclAppend).not.toHaveBeenCalled()
      expect(latestConversationProps().localKclTurns).toEqual([])
    } finally {
      vi.unstubAllEnvs()
    }
  })

  test('does not forward an unsupported request after the file changes', async () => {
    vi.stubEnv('MODE', 'development')
    try {
      let finishSuggestion: (value: unknown) => void = () => {}
      suggestLocalKclEdit.mockReturnValue(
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
      await waitFor(() => expect(suggestLocalKclEdit).toHaveBeenCalled())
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

  test('sends attached requests directly to Zookeeper', () => {
    vi.stubEnv('MODE', 'development')
    try {
      const fake = createFakeController()
      const attachment = new File(['example'], 'example.txt')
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
        latestConversationProps().onProcess('Round this edge by 2 mm', 'auto', [
          attachment,
        ])
      )
      expect(fake.sendOrQueue).toHaveBeenCalledWith(
        'Round this edge by 2 mm',
        'auto',
        [attachment]
      )
      expect(suggestLocalKclEdit).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  test('sends mini requests and current KCL to the local editor', async () => {
    vi.stubEnv('MODE', 'development')
    try {
      const fake = createFakeController()
      render(
        <MemoryRouter>
          <ZookeeperConversationPane {...createPaneProps(fake.controller)} />
        </MemoryRouter>
      )
      act(() =>
        latestConversationProps().onProcess(
          'mini: Extrude this sketch 20mm',
          'auto',
          []
        )
      )
      await waitFor(() => expect(applyLocalKclAppend).toHaveBeenCalledOnce())
      expect(suggestLocalKclEdit).toHaveBeenCalledWith(
        {
          code: 'current code',
          selection: 'Selected Profile: region001',
          prompt: 'Extrude this sketch 20mm',
        },
        expect.any(AbortSignal)
      )
      expect(applyLocalKclAppend).toHaveBeenCalledWith(
        'extrude001 = extrude(region001, length = 20mm)',
        'current code',
        expect.any(AbortSignal),
        expect.any(Function)
      )
      expect(fake.sendOrQueue).not.toHaveBeenCalled()
      expect(toastError).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  test('routes mini requests locally in a Vercel preview', async () => {
    vi.stubEnv('MODE', 'production')
    vi.stubEnv('VERCEL_ENV', 'preview')
    try {
      const fake = createFakeController()
      render(
        <MemoryRouter>
          <ZookeeperConversationPane {...createPaneProps(fake.controller)} />
        </MemoryRouter>
      )

      act(() =>
        latestConversationProps().onProcess(
          'mini: Extrude this sketch 20mm',
          'auto',
          []
        )
      )
      await waitFor(() => expect(suggestLocalKclEdit).toHaveBeenCalled())
      expect(latestConversationProps().localPilotEnabled).toBe(true)
      expect(fake.sendOrQueue).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  test('reports a forced mini rejection without a result card', async () => {
    vi.stubEnv('MODE', 'development')
    try {
      suggestLocalKclEdit.mockResolvedValue({
        status: 'unsupported',
        reason: 'Unsupported request.',
      })
      const fake = createFakeController()
      render(
        <MemoryRouter>
          <ZookeeperConversationPane {...createPaneProps(fake.controller)} />
        </MemoryRouter>
      )

      act(() =>
        latestConversationProps().onProcess(
          'mini: Paint this part blue',
          'auto',
          []
        )
      )

      await waitFor(() =>
        expect(toastError).toHaveBeenCalledWith('Unsupported request.')
      )
      expect(fake.sendOrQueue).not.toHaveBeenCalled()
      expect(applyLocalKclAppend).not.toHaveBeenCalled()
      expect(latestConversationProps()).not.toHaveProperty('localModelingState')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  test('keeps a mini edit from applying after the active file changes', async () => {
    vi.stubEnv('MODE', 'development')
    try {
      let currentFile = '/project/main.kcl'
      applyLocalKclAppend.mockImplementation(
        async (_append, _code, _signal, getContextChange) => ({
          status: 'unavailable',
          reason: getContextChange(),
        })
      )
      const fake = createFakeController()
      render(
        <MemoryRouter>
          <ZookeeperConversationPane
            {...createPaneProps(fake.controller)}
            getCurrentFilePath={() => currentFile}
          />
        </MemoryRouter>
      )
      act(() =>
        latestConversationProps().onProcess(
          'mini: Extrude this sketch 20mm',
          'auto',
          []
        )
      )
      currentFile = '/project/other.kcl'
      await waitFor(() => expect(toastError).toHaveBeenCalledWith('file'))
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
