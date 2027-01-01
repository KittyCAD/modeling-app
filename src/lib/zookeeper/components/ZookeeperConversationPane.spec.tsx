import { useNavigation } from '@src/lib/navigation/NavigationView'
import { TestNavigation } from '@src/test-setup/navigation'
import { Toaster } from 'react-hot-toast'
import { signal } from '@preact/signals-core'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, test, vi } from 'vitest'

const conversationRender = vi.hoisted(() => vi.fn())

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
import { createComposerDrafts } from '@src/lib/zookeeper/composerDrafts'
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
  const currentConversationId = signal<string | undefined>()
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
    waitForProjectEdits: vi.fn(),
    sendOrQueue: vi.fn(),
    startConversation: vi.fn().mockResolvedValue(undefined),
    steer: vi.fn(),
    updateAuthToken: vi.fn(),
  }
  const controller = {
    actor: actor.actor,
    currentConversationId,
    isClearingChat: clearingSignal,
    isResumingInterruptedTurn: resumingSignal,
    projectPath: '/projects/cube',
    queue: queueSignal,
    showManualConnect: manualConnectSignal,
    conversationLookupFailed: signal(false),
    ...methods,
  } as unknown as ZookeeperSessionController

  return {
    ...actor,
    ...methods,
    currentConversationId,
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
  const location = useNavigation().entry
  return <output data-testid="location-search">{location.search}</output>
}

beforeEach(() => {
  conversationRender.mockClear()
})

describe('ZookeeperConversationPane', () => {
  test.each([true, false])(
    'keeps text typed before a saved chat finishes loading (Home: %s)',
    (home) => {
      const fake = createFakeController()
      fake.currentConversationId.value = 'older'
      const drafts = createComposerDrafts().drafts
      render(
        <TestNavigation>
          <ZookeeperConversationPane
            {...createPaneProps(fake.controller, {
              composer: home ? { autoFocus: false } : undefined,
            })}
          />
        </TestNavigation>
      )
      const key = latestConversationProps().draftKey
      expect(key).toBe(JSON.stringify(['/projects/cube', 'older']))
      drafts.get(key!).setText('Keep the bracket')
      act(() =>
        fake.setSnapshot({
          conversationId: 'older',
          conversation: completedConversation,
        })
      )
      expect(drafts.get(latestConversationProps().draftKey!).text()).toBe(
        'Keep the bracket'
      )
    }
  )

  test('keeps newly assigned conversation IDs on the shared first draft until sending', () => {
    const fake = createFakeController({
      actorContext: {
        conversationId: 'new-id',
        conversation: { exchanges: [] },
      },
    })
    render(
      <TestNavigation>
        <ZookeeperConversationPane
          {...createPaneProps(fake.controller, {
            composer: { autoFocus: false },
          })}
        />
      </TestNavigation>
    )
    expect(latestConversationProps().draftKey).toBe(
      JSON.stringify(['/projects/cube', null])
    )
    act(() => fake.setSnapshot({ conversation: completedConversation }))
    expect(latestConversationProps().draftKey).toBe(
      JSON.stringify(['/projects/cube', 'new-id'])
    )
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
      <TestNavigation>
        <ZookeeperConversationPane {...createPaneProps(fake.controller)} />
      </TestNavigation>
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

  test('offers Reconnect when the saved chat fails to load from project history', () => {
    const fake = createFakeController()
    render(
      <TestNavigation>
        <ZookeeperConversationPane
          {...createPaneProps({
            ...fake.controller,
            conversationLookupFailed: signal(true),
          })}
        />
      </TestNavigation>
    )
    const props = latestConversationProps()
    expect(props.connectionError).toContain("couldn't load this chat")
    expect(props.connectionFailed).toBe(true)
    expect(props.needsReconnect).toBe(true)
    expect(props.disabled).toBe(true)
    act(() => props.onReconnect())
    expect(fake.reconnect).toHaveBeenCalledOnce()
    expect(fake.startConversation).not.toHaveBeenCalled()
  })

  test('offers Reconnect if history ended without the interrupted prompt', () => {
    const fake = createFakeController({
      actorContext: {
        conversation: { exchanges: [{ responses: [], deltasAggregated: '' }] },
      },
      actorValue: ZookeeperManagerStates.WaitForContinueCheck,
    })
    render(
      <TestNavigation>
        <ZookeeperConversationPane {...createPaneProps(fake.controller)} />
      </TestNavigation>
    )
    const props = latestConversationProps()
    expect(props.disabled).toBe(true)
    expect(props.olderMessagesError).toContain('Please reconnect')
    act(() => props.onReconnect())
    expect(fake.actor.send).toHaveBeenCalledWith({
      type: ZookeeperManagerTransitions.AbruptClose,
    })
    expect(fake.reconnect).toHaveBeenCalledOnce()
  })

  test('reconnects a terminal history error without clearing the conversation', () => {
    const fake = createFakeController({
      actorContext: {
        conversation: completedConversation,
        replayPageError: 'Please reconnect',
      },
    })
    render(
      <TestNavigation>
        <ZookeeperConversationPane {...createPaneProps(fake.controller)} />
      </TestNavigation>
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
      <TestNavigation>
        <ZookeeperConversationPane {...createPaneProps(fake.controller)} />
      </TestNavigation>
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
      <TestNavigation>
        <ZookeeperConversationPane
          {...createPaneProps(fake.controller, {
            zookeeperMode: {
              project: 'project-mode',
              user: 'user-mode',
            } as PaneProps['zookeeperMode'],
          })}
        />
      </TestNavigation>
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
  })

  test('stays reactive to actor state and controller signals', () => {
    const fake = createFakeController({
      actorContext: {
        conversation: completedConversation,
        conversationId: 'conversation-id',
      },
    })

    render(
      <TestNavigation>
        <ZookeeperConversationPane {...createPaneProps(fake.controller)} />
      </TestNavigation>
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

  test('keeps a follow-up unsent until the user opens a file and submits again', async () => {
    const fake = createFakeController({
      actorContext: { conversation: completedConversation },
    })
    let activeFile: string | undefined
    fake.controller.activeFilePath = () => activeFile
    render(
      <TestNavigation>
        <Toaster />
        <ZookeeperConversationPane {...createPaneProps(fake.controller)} />
      </TestNavigation>
    )
    const submit = () =>
      latestConversationProps().onProcess('check the bracket', undefined, [])
    expect(submit()).toBe(false)
    expect(
      await screen.findByText('Open a file in this project before sending.')
    ).toHaveAttribute('role', 'status')
    activeFile = '/projects/cube/notes.md'
    expect(fake.sendOrQueue).not.toHaveBeenCalled()
    fake.sendOrQueue.mockReturnValue(true)
    expect(submit()).toBe(true)
    expect(fake.sendOrQueue).toHaveBeenCalledOnce()
  })

  test('delegates conversation actions to the session controller', () => {
    const fake = createFakeController({
      actorContext: { conversation: completedConversation },
    })
    const onMlCopilotModeChange = vi.fn()
    render(
      <TestNavigation>
        <ZookeeperConversationPane
          {...createPaneProps(fake.controller, {
            canMigrateKcl: true,
            onMlCopilotModeChange,
          })}
        />
      </TestNavigation>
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
      <TestNavigation>
        <ZookeeperConversationPane
          {...createPaneProps(fake.controller, { canMigrateKcl: true })}
        />
      </TestNavigation>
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
      <TestNavigation>
        <ZookeeperConversationPane {...createPaneProps(fake.controller)} />
      </TestNavigation>
    )

    latestConversationProps().onOpenBilling?.()
    window.dispatchEvent(new Event('focus'))

    expect(fake.checkBillingAccess).toHaveBeenCalledOnce()

    window.dispatchEvent(new Event('focus'))
    expect(fake.checkBillingAccess).toHaveBeenCalledOnce()
  })

  test('keeps Cancel available for a result transfer while history is paused', () => {
    const fake = createFakeController({
      actorContext: {
        awaitingResponse: false,
        conversation: interruptedConversation,
      },
      actorValue: ZookeeperManagerStates.WaitForContinueCheck,
    })
    const controller = { ...fake.controller, savingResults: signal(true) }
    render(
      <TestNavigation>
        <ZookeeperConversationPane {...createPaneProps(controller)} />
      </TestNavigation>
    )
    const props = latestConversationProps()
    expect(props.isProcessing).toBe(true)
    expect(props.isResumingInterruptedTurn).toBe(false)
    props.onCancel()
    expect(fake.cancel).toHaveBeenCalledOnce()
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
      <TestNavigation>
        <ZookeeperConversationPane {...createPaneProps(fake.controller)} />
      </TestNavigation>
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
      <TestNavigation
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
      </TestNavigation>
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
