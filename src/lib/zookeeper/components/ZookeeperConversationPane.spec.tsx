import { signal } from '@preact/signals-core'
import localModel from '@root/local-modeling-model.json'
import { app } from '@src/lib/boot'
import {
  type AuthRegistryService,
  authService,
} from '@src/lib/auth/registry/contract'
import type * as LocalModelingCommandModule from '@src/lib/localModeling/command'
import { createMiniHistory } from '@src/lib/localModeling/history'
import type { LocalModelingModel } from '@src/lib/localModeling/model'
import type { LocalModelingReadiness } from '@src/lib/localModeling/readiness'
import {
  miniHistoryService,
  miniModelService,
} from '@src/lib/localModeling/registry/contract'
import { useNavigation } from '@src/lib/navigation/NavigationView'
import { TestNavigation } from '@src/test-setup/navigation'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const conversationRender = vi.hoisted(() => vi.fn())
const suggestLocalModelingCommand = vi.hoisted(() => vi.fn())
const applyLocalModelingSuggestion = vi.hoisted(() => vi.fn())
const toastError = vi.hoisted(() => vi.fn())
const toastSuccess = vi.hoisted(() => vi.fn())
const isDesktop = vi.hoisted(() => vi.fn(() => true))

vi.mock('react-hot-toast', () => ({
  default: { error: toastError, success: toastSuccess },
}))
vi.mock('@src/lib/localModeling/command', async (importOriginal) => ({
  ...(await importOriginal<typeof LocalModelingCommandModule>()),
  suggestLocalModelingCommand,
}))
vi.mock('@src/lib/localModeling/apply', () => ({
  applyLocalModelingSuggestion,
}))
vi.mock('@src/lib/isDesktop', () => ({ isDesktop }))

vi.mock('@src/lib/zookeeper/components/ZookeeperConversation', () => ({
  ZookeeperConversation: (props: ZookeeperConversationProps) => {
    conversationRender(props)
    return null
  },
}))

vi.mock('@src/lib/zookeeper/components/ZookeeperConversationWelcome', () => ({
  ZookeeperConversationWelcome: () => <div>Welcome</div>,
}))

import type { ModelingDocument } from '@src/lib/kcl/modeling/document'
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
    waitForProjectEdits: vi.fn(),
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
const selectMini = () => {
  act(() => latestConversationProps().onAssistantChange?.('mini'))
  expect(latestConversationProps().assistant).toBe('mini')
}

const LocationProbe = () => {
  const location = useNavigation().entry
  return <output data-testid="location-search">{location.search}</output>
}

const miniReadiness = signal<LocalModelingReadiness>({ status: 'idle' })
const miniModel = {
  readiness: miniReadiness,
  preload: vi.fn().mockResolvedValue(undefined),
} as unknown as LocalModelingModel
let testAuth: AuthRegistryService | undefined

beforeEach(() => {
  testAuth = undefined
  const originalOptional = app.registry.optional.bind(app.registry)
  const miniHistory = createMiniHistory(signal(undefined))
  vi.spyOn(app.registry, 'optional').mockImplementation(
    (service: Parameters<typeof app.registry.optional>[0]) =>
      service === authService && testAuth
        ? testAuth
        : service === miniModelService
          ? miniModel
          : service === miniHistoryService
            ? miniHistory
            : originalOptional(service)
  )
  isDesktop.mockReturnValue(true)
  conversationRender.mockClear()
  suggestLocalModelingCommand.mockReset()
  applyLocalModelingSuggestion.mockReset()
  toastError.mockReset()
  toastSuccess.mockReset()
  miniReadiness.value = { status: 'idle' }
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('ZookeeperConversationPane', () => {
  test('offers Mini in production when its model asset is configured', () => {
    isDesktop.mockReturnValue(false)
    vi.stubEnv('VERCEL_ENV', 'production')
    vi.stubEnv('VITE_LOCAL_MODEL_ASSET_PATH', '/mini-models')
    vi.stubEnv('VITE_LOCAL_MINI_ENABLED', 'true')
    const fake = createFakeController()
    render(
      <TestNavigation>
        <ZookeeperConversationPane {...createPaneProps(fake.controller)} />
      </TestNavigation>
    )

    expect(latestConversationProps().localPilotEnabled).toBe(true)
  })

  test('keeps Mini out of an installed production build before rollout', () => {
    vi.stubEnv('MODE', 'production')
    const fake = createFakeController()
    render(
      <TestNavigation>
        <ZookeeperConversationPane {...createPaneProps(fake.controller)} />
      </TestNavigation>
    )

    expect(latestConversationProps().localPilotEnabled).toBe(false)
    expect(latestConversationProps().assistant).toBe('zookeeper')
  })

  test('sends an edit to Zookeeper when the cloud assistant is selected', () => {
    miniReadiness.value = { status: 'ready' }
    const fake = createFakeController()
    fake.sendOrQueue.mockReturnValue(true)
    render(
      <TestNavigation>
        <ZookeeperConversationPane {...createPaneProps(fake.controller)} />
      </TestNavigation>
    )

    expect(latestConversationProps().assistant).toBe('zookeeper')
    expect(
      latestConversationProps().onProcess('Round this edge by 2 mm', 'auto', [])
    ).toBe(true)
    expect(fake.sendOrQueue).toHaveBeenCalledWith(
      'Round this edge by 2 mm',
      'auto',
      []
    )
    expect(suggestLocalModelingCommand).not.toHaveBeenCalled()
  })

  test('runs a selected command only after the user chooses Mini', async () => {
    miniReadiness.value = { status: 'ready' }
    suggestLocalModelingCommand.mockResolvedValue({
      status: 'suggested',
      suggestion: {
        command: 'Fillet',
        argument: 'radius',
        expression: '2mm',
        scope: 'selected',
      },
    })
    applyLocalModelingSuggestion.mockResolvedValue({
      status: 'applied',
      receipt: {
        kind: 'modeling-edit',
        command: 'Fillet',
        commit: 'changed',
        scene: 'succeeded',
      },
    })
    const fake = createFakeController()
    render(
      <TestNavigation>
        <ZookeeperConversationPane
          {...createPaneProps(fake.controller, {
            selectionRanges: {
              graphSelections: [{ engineEntityId: 'edge-1' }],
              otherSelections: [],
            },
          })}
        />
      </TestNavigation>
    )

    selectMini()
    const accepted = latestConversationProps().onProcess(
      'Round this edge by 2 mm',
      'auto',
      []
    )
    await waitFor(() =>
      expect(applyLocalModelingSuggestion).toHaveBeenCalledWith(
        {
          command: 'Fillet',
          argument: 'radius',
          expression: '2mm',
          scope: 'selected',
        },
        expect.objectContaining({ graphSelections: [expect.any(Object)] }),
        expect.any(AbortSignal),
        expect.any(Function),
        undefined
      )
    )
    expect(suggestLocalModelingCommand).toHaveBeenCalledWith(
      miniModel,
      'Round this edge by 2 mm',
      expect.any(AbortSignal),
      []
    )
    expect(fake.sendOrQueue).not.toHaveBeenCalled()
    expect(toastError).not.toHaveBeenCalled()
    expect(await accepted).toBe(true)
    expect(toastSuccess).toHaveBeenCalledWith(
      'Mini updated the model, but could not save this turn locally.'
    )
    await waitFor(() =>
      expect(latestConversationProps().miniTurns?.at(-1)).toMatchObject({
        request: 'Round this edge by 2 mm',
        status: 'applied',
        message: 'Applied Fillet. The model updated.',
        command: 'Fillet',
        durationMs: expect.any(Number),
        modelSha256: localModel.sha256,
      })
    )
  })

  test('routes whole-model color without a selection through Mini', async () => {
    miniReadiness.value = { status: 'ready' }
    suggestLocalModelingCommand.mockResolvedValue({
      status: 'suggested',
      suggestion: {
        command: 'Appearance',
        argument: 'color',
        expression: '#0000FF',
        scope: 'model',
      },
    })
    applyLocalModelingSuggestion.mockResolvedValue({
      status: 'applied',
      receipt: {
        kind: 'modeling-edit',
        command: 'Appearance',
        commit: 'changed',
        scene: 'succeeded',
      },
    })
    const fake = createFakeController()
    const activateCurrentModelingCommands = vi.fn()
    const getCurrentModelingDocument = vi.fn(() => undefined)
    render(
      <TestNavigation>
        <ZookeeperConversationPane
          {...createPaneProps(fake.controller, {
            activateCurrentModelingCommands,
            getCurrentModelingDocument,
          })}
        />
      </TestNavigation>
    )

    selectMini()
    const accepted = latestConversationProps().onProcess(
      'Change the colour of this model to blue',
      'auto',
      []
    )
    await waitFor(() =>
      expect(applyLocalModelingSuggestion).toHaveBeenCalledWith(
        expect.objectContaining({ command: 'Appearance', scope: 'model' }),
        { graphSelections: [], otherSelections: [] },
        expect.any(AbortSignal),
        expect.any(Function),
        getCurrentModelingDocument
      )
    )
    expect(activateCurrentModelingCommands).toHaveBeenCalledOnce()
    expect(
      activateCurrentModelingCommands.mock.invocationCallOrder[0]
    ).toBeLessThan(applyLocalModelingSuggestion.mock.invocationCallOrder[0])
    expect(fake.sendOrQueue).not.toHaveBeenCalled()
    expect(await accepted).toBe(true)
  })

  test('gives Mini the active document’s numeric parameter names', async () => {
    miniReadiness.value = { status: 'ready' }
    suggestLocalModelingCommand.mockResolvedValue({
      status: 'suggested',
      suggestion: {
        command: 'parameter.edit',
        argument: 'value',
        expression: '10mm',
        scope: 'named',
        targetName: 'blockHeight',
      },
    })
    applyLocalModelingSuggestion.mockResolvedValue({
      status: 'applied',
      receipt: {
        kind: 'modeling-edit',
        command: 'parameter.edit',
        commit: 'changed',
        scene: 'succeeded',
      },
    })
    const fake = createFakeController()
    const documentSignal = new AbortController().signal
    const getCurrentModelingDocument = () =>
      ({
        signal: documentSignal,
        getNumericParameterNames: () => [
          'blockWidth',
          'blockDepth',
          'blockHeight',
        ],
      }) as unknown as ModelingDocument
    render(
      <TestNavigation>
        <ZookeeperConversationPane
          {...createPaneProps(fake.controller, {
            getCurrentModelingDocument,
          })}
        />
      </TestNavigation>
    )

    selectMini()
    const accepted = latestConversationProps().onProcess(
      'Change Height to 10 mm',
      'auto',
      []
    )
    await waitFor(() =>
      expect(suggestLocalModelingCommand).toHaveBeenCalledWith(
        miniModel,
        'Change Height to 10 mm',
        expect.any(AbortSignal),
        ['blockWidth', 'blockDepth', 'blockHeight']
      )
    )
    expect(await accepted).toBe(true)
  })

  test('keeps an unsupported Mini request local for the user to revise', async () => {
    miniReadiness.value = { status: 'ready' }
    suggestLocalModelingCommand.mockResolvedValue({
      status: 'unsupported',
      reason: 'Unsupported request.',
    })
    const fake = createFakeController()
    render(
      <TestNavigation>
        <ZookeeperConversationPane
          {...createPaneProps(fake.controller, {
            selectionRanges: {
              graphSelections: [{ engineEntityId: 'edge-1' }],
              otherSelections: [],
            },
          })}
        />
      </TestNavigation>
    )

    selectMini()
    const accepted = latestConversationProps().onProcess(
      'Round this edge by 2 mm',
      'deep',
      []
    )
    expect(await accepted).toBe(false)
    expect(fake.sendOrQueue).not.toHaveBeenCalled()
    expect(applyLocalModelingSuggestion).not.toHaveBeenCalled()
    expect(toastError).toHaveBeenCalledWith(
      'Unsupported request. This turn was not saved.'
    )
  })

  test('does not send a selected Mini request if the model becomes unready', () => {
    miniReadiness.value = { status: 'ready' }
    const fake = createFakeController()
    render(
      <TestNavigation>
        <ZookeeperConversationPane {...createPaneProps(fake.controller)} />
      </TestNavigation>
    )

    selectMini()
    act(() => {
      miniReadiness.value = { status: 'loading' }
    })
    const accepted = latestConversationProps().onProcess(
      'Round this edge by 2 mm',
      'auto',
      []
    )
    expect(accepted).toBe(false)
    expect(toastError).toHaveBeenCalledWith(
      'Mini is still preparing. Retry when Mini ready appears.'
    )
    expect(suggestLocalModelingCommand).not.toHaveBeenCalled()
    expect(fake.sendOrQueue).not.toHaveBeenCalled()
  })

  test('keeps attachments local when Mini is selected', () => {
    miniReadiness.value = { status: 'ready' }
    const fake = createFakeController()
    render(
      <TestNavigation>
        <ZookeeperConversationPane {...createPaneProps(fake.controller)} />
      </TestNavigation>
    )

    selectMini()
    expect(
      latestConversationProps().onProcess('Make this blue', 'auto', [
        new File(['image'], 'model.png', { type: 'image/png' }),
      ])
    ).toBe(false)
    expect(toastError).toHaveBeenCalledWith(
      'Mini accepts text only. Remove attachments and retry.'
    )
    expect(suggestLocalModelingCommand).not.toHaveBeenCalled()
    expect(fake.sendOrQueue).not.toHaveBeenCalled()
  })

  test('cancels local inference without cancelling Zookeeper', async () => {
    miniReadiness.value = { status: 'ready' }
    let finishSuggestion: (value: unknown) => void = () => {}
    suggestLocalModelingCommand.mockReturnValue(
      new Promise((resolve) => {
        finishSuggestion = resolve
      })
    )
    const fake = createFakeController()
    render(
      <TestNavigation>
        <ZookeeperConversationPane {...createPaneProps(fake.controller)} />
      </TestNavigation>
    )

    selectMini()
    const accepted = latestConversationProps().onProcess(
      'Round this edge by 2 mm',
      'auto',
      []
    )
    await waitFor(() => expect(suggestLocalModelingCommand).toHaveBeenCalled())
    expect(latestConversationProps().miniBusy).toBe(true)
    const signal = suggestLocalModelingCommand.mock.calls[0][2] as AbortSignal
    act(() => latestConversationProps().onCancel())
    expect(signal.aborted).toBe(true)
    expect(fake.cancel).not.toHaveBeenCalled()
    await act(async () => {
      finishSuggestion({
        status: 'unsupported',
        reason: 'Unsupported request.',
      })
      expect(await accepted).toBe(false)
    })
    expect(latestConversationProps().miniBusy).toBe(false)
    expect(fake.sendOrQueue).not.toHaveBeenCalled()
  })

  test('cancels local inference when the signed-in account changes', async () => {
    miniReadiness.value = { status: 'ready' }
    const user = signal({ id: 'alice' })
    testAuth = {
      isLoggedIn: signal(true),
      user,
    } as unknown as AuthRegistryService
    let finishSuggestion: (value: unknown) => void = () => {}
    suggestLocalModelingCommand.mockReturnValue(
      new Promise((resolve) => {
        finishSuggestion = resolve
      })
    )
    const fake = createFakeController()
    render(
      <TestNavigation>
        <ZookeeperConversationPane {...createPaneProps(fake.controller)} />
      </TestNavigation>
    )

    selectMini()
    const accepted = latestConversationProps().onProcess(
      'Round this edge by 2 mm',
      'auto',
      []
    )
    await waitFor(() => expect(suggestLocalModelingCommand).toHaveBeenCalled())
    const requestSignal = suggestLocalModelingCommand.mock
      .calls[0][2] as AbortSignal
    act(() => {
      user.value = { id: 'bob' }
    })
    await waitFor(() => expect(requestSignal.aborted).toBe(true))
    await act(async () => {
      finishSuggestion({
        status: 'unsupported',
        reason: 'Unsupported request.',
      })
      expect(await accepted).toBe(false)
    })
    expect(latestConversationProps().miniBusy).toBe(false)
    expect(applyLocalModelingSuggestion).not.toHaveBeenCalled()
    expect(fake.sendOrQueue).not.toHaveBeenCalled()
  })

  test('reports a native edit that finishes after cancellation', async () => {
    miniReadiness.value = { status: 'ready' }
    suggestLocalModelingCommand.mockResolvedValue({
      status: 'suggested',
      suggestion: {
        command: 'Fillet',
        argument: 'radius',
        expression: '2mm',
        scope: 'selected',
      },
    })
    let finishEdit: (value: unknown) => void = () => {}
    applyLocalModelingSuggestion.mockReturnValue(
      new Promise((resolve) => {
        finishEdit = resolve
      })
    )
    const fake = createFakeController()
    render(
      <TestNavigation>
        <ZookeeperConversationPane {...createPaneProps(fake.controller)} />
      </TestNavigation>
    )

    selectMini()
    const accepted = latestConversationProps().onProcess(
      'Round this edge by 2 mm',
      'auto',
      []
    )
    await waitFor(() =>
      expect(applyLocalModelingSuggestion).toHaveBeenCalledOnce()
    )
    act(() => latestConversationProps().onCancel())
    await act(async () => {
      finishEdit({
        status: 'applied',
        receipt: {
          kind: 'modeling-edit',
          command: 'Fillet',
          commit: 'changed',
          scene: 'succeeded',
        },
      })
      expect(await accepted).toBe(true)
    })
    expect(toastSuccess).toHaveBeenCalledWith(
      'Mini updated the model, but could not save this turn locally.'
    )
    expect(fake.sendOrQueue).not.toHaveBeenCalled()
  })

  test('retains a failed Mini request for the composer to retry', async () => {
    miniReadiness.value = { status: 'ready' }
    suggestLocalModelingCommand.mockResolvedValue({
      status: 'suggested',
      suggestion: {
        command: 'Fillet',
        argument: 'radius',
        expression: '2mm',
        scope: 'selected',
      },
    })
    applyLocalModelingSuggestion.mockResolvedValue({
      status: 'needs-selection',
      reason: 'Select the edges to use, then retry.',
    })
    const fake = createFakeController()
    render(
      <TestNavigation>
        <ZookeeperConversationPane {...createPaneProps(fake.controller)} />
      </TestNavigation>
    )

    selectMini()
    const accepted = latestConversationProps().onProcess(
      'Round this edge by 2 mm',
      'auto',
      []
    )
    expect(await accepted).toBe(false)
    expect(toastError).toHaveBeenCalledWith(
      'Select the edges to use, then retry. This turn was not saved.'
    )
    expect(fake.sendOrQueue).not.toHaveBeenCalled()
  })

  test('does not apply a Mini result after the active file changes', async () => {
    miniReadiness.value = { status: 'ready' }
    let finishSuggestion: (value: unknown) => void = () => {}
    suggestLocalModelingCommand.mockReturnValue(
      new Promise((resolve) => {
        finishSuggestion = resolve
      })
    )
    let activeFile = '/project/main.kcl'
    const fake = createFakeController()
    render(
      <TestNavigation>
        <ZookeeperConversationPane
          {...createPaneProps(fake.controller, {
            getCurrentFilePath: () => activeFile,
          })}
        />
      </TestNavigation>
    )

    selectMini()
    const accepted = latestConversationProps().onProcess(
      'Round this edge by 2 mm',
      'auto',
      []
    )
    await waitFor(() => expect(suggestLocalModelingCommand).toHaveBeenCalled())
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
    expect(applyLocalModelingSuggestion.mock.calls[0][3]()).toBe('file')
    expect(fake.sendOrQueue).not.toHaveBeenCalled()
    expect(await accepted).toBe(false)
  })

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

  test('delegates conversation actions to the session controller', async () => {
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

    await props.onProcess('make a cylinder', 'edit', [attachment])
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
