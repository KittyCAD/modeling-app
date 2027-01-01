import { deferOperation } from '@src/lib/commands/operation'
import { activateZoodleRuntimeExtension } from '@src/lib/zoodle/registry/runtime'
import { OUT_OF_CREDITS_BILLING_GUIDANCE } from '@src/lib/zookeeper/components/ZookeeperConnectionErrorBanner'
import type { Command } from '@src/lib/commandTypes'
import type { MachineManager } from '@src/lib/MachineManager'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { commandBarMachine } from '@src/machines/commandBarMachine'
import {
  GLOBAL_COMMAND_SCOPES,
  type CommandSystemService,
} from '@src/registry/contracts/commands'
import { S } from '@src/machines/utils'
import { useSelector } from '@xstate/react'
import { createActor, waitFor as waitForActor } from 'xstate'
import {
  ControllableSetupWebSocket,
  encodeReplayMessage,
  mockMicrophone,
} from '@src/lib/zookeeper/testUtils'
import { composerDrafts } from '@src/lib/zookeeper/registry/drafts'
import { createZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'
import { ZookeeperConversationPane } from '@src/lib/zookeeper/components/ZookeeperConversationPane'
import { TestNavigation } from '@src/test-setup/navigation'
import { createSettings } from '@src/lib/settings/initialSettings'
import { ReduceMotionContext } from '@src/lib/settings/ReduceMotionContext'
import type { BillingRegistryService } from '@src/lib/billing/registry/contract'
import { createProjectForTest } from '@src/lib/projectTestUtils'
import { createFileOperationsScheduler } from '@src/lib/fileSystem/scheduler'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { createMemoryFileSystem } from '@src/lib/fs-zds/memory'
import nodefs from '@src/lib/fs-zds/nodefs'
import { discardDictation } from '@src/lib/zookeeper/components/ComposerDictation'
import {
  zookeeperManagerMachine,
  hasBeenInterruptedOnLast,
  ZookeeperManagerTransitions,
  ZookeeperManagerStates,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const bootMockState = vi.hoisted<{
  registry: Registry | undefined
  commands?: CommandSystemService
}>(() => ({
  registry: undefined,
}))

vi.mock('@src/lib/announcements/useAnnouncements', () => ({
  useAnnouncements: () => ({ banners: [], loading: false, failed: false }),
}))

// Mock useSingletons which requires heavy initialization
vi.mock('@src/lib/boot', () => ({
  useApp: () => {
    return {
      auth: { useToken: () => '' },
      registry: bootMockState.registry,
      commands: bootMockState.commands,
    }
  },
  useSingletons: () => ({
    kclManager: {
      astSignal: { value: null },
    },
  }),
}))

import { ZookeeperConversationWelcome } from '@src/lib/zookeeper/components/ZookeeperConversationWelcome'
import { signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { ExchangeCard } from '@src/components/ExchangeCard'
import { MAKEATHON_ANNOUNCEMENT_DISMISSED_STORAGE_KEY } from '@src/components/MakeathonAnnouncement'
import { withSiteBaseURL } from '@src/lib/withBaseURL'
import type { ZookeeperActivity } from '@src/lib/zookeeper/activityMessages'
import {
  ZookeeperConversation,
  type ZookeeperConversationProps,
} from '@src/lib/zookeeper/components/ZookeeperConversation'
import type {
  Conversation,
  MlCopilotModeId,
  MlCopilotModeOption,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import {
  type EngineSceneExtensionContext,
  engineSceneRuntimeExtensionsSlot,
  engineSceneStreamLayersFacet,
} from '@src/registry/contracts/engineScene'
import { viewportScreenshotService } from '@src/registry/contracts/viewportScreenshot'
import { ZOODLE_BRUSH_SIZE_DEFAULT_PX } from '@src/registry/contracts/zoodle'
import {
  type CapabilityOf,
  factory as defineFactory,
  provide,
  Registry,
} from 'plankton'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'

const captureViewportScreenshot = vi.fn<() => string>()
const openGlobal = vi.fn(async () => {})

const configureTestRegistry = async () => {
  const registry = new Registry()
  await registry.configure([
    composerDrafts,
    provide(viewportScreenshotService, { capture: captureViewportScreenshot }),
    provide(workspaceTabsService, {
      openGlobal,
      items: signal([]),
      activeId: signal(undefined),
      selection: signal(undefined),
    } as unknown as CapabilityOf<typeof workspaceTabsService>),
    defineFactory({
      ...engineSceneRuntimeExtensionsSlot,
      create: () => ({
        items: [],
      }),
    }),
  ])
  bootMockState.registry = registry
  return registry
}

const testEngineSceneContext = {
  modelingState: { matches: () => false },
  modelingSend: vi.fn(),
  sketchSolveDimming: 0.8,
  setSketchSolveDimming: vi.fn(),
} as unknown as EngineSceneExtensionContext

const TestEngineSceneStreamLayers = () => {
  useSignals()
  const registry = bootMockState.registry as Registry
  const layers = registry.observe(engineSceneStreamLayersFacet).value
  return (
    <>
      {layers.map((layer) => {
        const Component = layer.Component
        return <Component key={layer.id} {...testEngineSceneContext} />
      })}
    </>
  )
}

const SERVER_MODE_OPTIONS: MlCopilotModeOption[] = [
  {
    id: 'standard',
    label: 'Standard',
    description: 'Faster reasoning.',
    icon: 'stopwatch',
    disabled: false,
  },
  {
    id: 'deep',
    label: 'Deep',
    description: 'More thorough reasoning.',
    icon: 'brain',
    disabled: false,
  },
]

describe('ZookeeperConversation', () => {
  beforeEach(async () => {
    openGlobal.mockClear()
    await configureTestRegistry()
    window.localStorage.removeItem(MAKEATHON_ANNOUNCEMENT_DISMISSED_STORAGE_KEY)
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:image-preview')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  })

  afterEach(async () => {
    await bootMockState.registry?.dispose()
    bootMockState.commands?.actor.stop()
    bootMockState.commands = undefined
    vi.restoreAllMocks()
  })

  function renderComposer(
    commands: Command[],
    props: Partial<ZookeeperConversationProps> = {}
  ) {
    const actor = createActor(commandBarMachine, {
      input: {
        commands,
        wasmInstancePromise: Promise.resolve({} as ModuleType),
        machineManager: {} as MachineManager,
      },
    }).start()
    bootMockState.commands = {
      actor,
      send: (event) => actor.send(event),
      useState: () => actor.getSnapshot(),
    }
    const onProcess = vi.fn()
    const conversation = (
      overrides: Partial<ZookeeperConversationProps> = {}
    ) => (
      <ZookeeperConversation
        composer={{ autoFocus: true }}
        isLoading={false}
        conversation={{ exchanges: [] }}
        contexts={[]}
        onProcess={onProcess}
        onCancel={vi.fn()}
        onReconnect={vi.fn()}
        needsReconnect={false}
        hasPromptCompleted
        isProcessing={false}
        queue={[]}
        onRemoveFromQueue={vi.fn()}
        onSteer={vi.fn()}
        {...props}
        {...overrides}
      />
    )
    const mounted = render(conversation())
    return {
      update: (overrides: Partial<ZookeeperConversationProps>) =>
        mounted.rerender(conversation(overrides)),
      onProcess,
      prompt: screen.getByRole('textbox', { name: 'Ask Zookeeper' }),
    }
  }

  test('keeps the prompt and attachments when the controller cannot accept a send', async () => {
    const { prompt, onProcess } = renderComposer([])
    onProcess.mockReturnValue(false)
    fireEvent.change(prompt, { target: { value: 'Trace this bracket' } })
    const image = new File(['image'], 'bracket.png', { type: 'image/png' })
    fireEvent.paste(prompt, { clipboardData: { files: [image] } })
    const preview = await screen.findByRole('img', {
      name: 'Attachment preview',
    })
    fireEvent.keyDown(prompt, { key: 'Enter' })
    expect(onProcess).toHaveBeenCalledOnce()
    expect(onProcess.mock.calls[0][2]).toHaveLength(1)
    expect(prompt).toHaveValue('Trace this bracket')
    expect(preview).toBeVisible()
  })

  test('waits for another Send when a file is replaced while dictation finishes', async () => {
    const audio = mockMicrophone()
    try {
      const { prompt, onProcess } = renderComposer([])
      const original = new File(['old'], 'old.txt')
      const replacement = new File(['new'], 'new.txt')
      fireEvent.paste(prompt, { clipboardData: { files: [original] } })
      fireEvent.click(screen.getByRole('button', { name: 'Start dictation' }))
      await screen.findByText('Listening for dictation')

      const send = screen.getByRole('button', { name: 'Send' })
      fireEvent.click(send)
      await screen.findByText('Finishing dictation')
      fireEvent.click(screen.getByRole('button', { name: 'Remove old.txt' }))
      fireEvent.paste(prompt, { clipboardData: { files: [replacement] } })
      await act(async () => {
        audio.recognition.onresult?.({
          resultIndex: 0,
          results: [{ isFinal: true, 0: { transcript: 'Trace this bracket' } }],
        })
        audio.recognition.onend?.()
      })

      expect(onProcess).not.toHaveBeenCalled()
      expect(prompt).toHaveValue('Trace this bracket')
      fireEvent.click(send)
      expect(onProcess).toHaveBeenCalledOnce()
      expect(onProcess).toHaveBeenCalledWith('Trace this bracket', undefined, [
        expect.objectContaining({ name: replacement.name }),
      ])
    } finally {
      discardDictation()
      audio.restore()
      vi.unstubAllGlobals()
    }
  })

  test('leaving dictation keeps the original chat’s prompt and screenshot and ignores late transcripts', async () => {
    const audio = mockMicrophone()
    try {
      const { prompt } = renderComposer([], { draftKey: 'bracket' })
      fireEvent.change(prompt, { target: { value: 'Trace this bracket' } })
      const image = new File(['image'], 'bracket.png', { type: 'image/png' })
      fireEvent.paste(prompt, { clipboardData: { files: [image] } })
      const preview = await screen.findByRole('img', {
        name: 'Attachment preview',
      })

      fireEvent.click(screen.getByRole('button', { name: 'Start dictation' }))
      await screen.findByText('Listening for dictation')
      const lateResult = audio.recognition.onresult
      act(() => discardDictation())
      act(() =>
        lateResult?.({
          resultIndex: 0,
          results: [{ isFinal: true, 0: { transcript: 'late words' } }],
        })
      )

      expect(audio.stopTrack).toHaveBeenCalledOnce()
      expect(prompt).toHaveValue('Trace this bracket')
      expect(preview).toBeInTheDocument()
    } finally {
      discardDictation()
      audio.restore()
      vi.unstubAllGlobals()
    }
  })

  test('the project announcement opens Billing and dismisses without losing the draft', () => {
    const { prompt, onProcess } = renderComposer([], {
      composer: { autoFocus: false },
      welcomeMessage: <ZookeeperConversationWelcome />,
    })
    expect(prompt).toHaveAttribute('placeholder', 'Describe your design...')
    const announcement = screen.getByRole('region', {
      name: 'New Simulations on Pro and up',
    })
    fireEvent.click(
      within(announcement).getByRole('button', { name: 'Pro and up' })
    )
    expect(openGlobal).toHaveBeenCalledExactlyOnceWith(
      'account',
      'account.billing'
    )
    fireEvent.change(prompt, { target: { value: 'Use aluminum.' } })
    fireEvent.click(
      within(announcement).getByRole('button', {
        name: 'Dismiss announcements',
      })
    )
    expect(announcement).toHaveAttribute('aria-hidden', 'true')
    expect(prompt).toHaveValue('Use aluminum.')
    expect(onProcess).not.toHaveBeenCalled()
  })

  test('offers billing once for a completed simulation upgrade, never from chat text', () => {
    const { update } = renderComposer([])
    const answer =
      'Compare the outlet flows. [Manage plan](https://zoo.dev/account?updatePlan=true)'
    const activity = {
      kind: 'tool',
      call_id: 'a',
      name: 'show_simulation_upgrade',
      status: 'completed',
      ok: true,
    }
    const end = { end_of_stream: { whole_response: answer } }
    const show = (responses: Conversation['exchanges'][number]['responses']) =>
      update({
        conversation: {
          exchanges: [
            {
              request: { type: 'user', content: 'Does the water flow evenly?' },
              responses,
              deltasAggregated: answer,
            },
          ],
        },
      })
    const upgrade = () =>
      screen.queryByRole('button', { name: 'Upgrade to Pro' })
    show([end])
    expect(upgrade()).toBeNull()
    show([{ activity }])
    expect(upgrade()).toBeNull()
    show([{ activity }, { error: { detail: 'Interrupted' } }])
    expect(upgrade()).toBeNull()
    for (const change of [
      { ok: false },
      { status: 'started' },
      { name: 'inspect' },
    ]) {
      show([{ activity: { ...activity, ...change } }, end])
      expect(upgrade()).toBeNull()
    }
    show([{ activity }, { activity }, end])
    expect(screen.getByRole('link', { name: 'Manage plan' })).toBeVisible()
    expect(screen.getByText('Simulations on Pro and up')).toBeVisible()
    expect(screen.getByText('Example heatmap')).toBeVisible()
    const button = screen.getByRole('button', { name: 'Upgrade to Pro' })
    expect(button).toAppearBefore(
      screen.getByRole('button', { name: 'Copy to clipboard' })
    )
    fireEvent.click(button)
    expect(openGlobal).toHaveBeenCalledExactlyOnceWith(
      'account',
      'account.billing'
    )
  })

  test('the live feed remains available as an alternative to the simulation announcement', () => {
    renderComposer([], {
      composer: { autoFocus: false },
      welcomeMessage: <ZookeeperConversationWelcome announcement="feed" />,
    })
    expect(
      screen.getByRole('heading', {
        level: 3,
        name: "Here's what's new in Zoo:",
      })
    ).toBeVisible()
    expect(screen.getByText('No announcements right now.')).toBeVisible()
    expect(screen.queryByText(/Simulations on/)).toBeNull()
  })

  test('Home skips a brief queue flash but lets you remove a stalled first message', async () => {
    const onRemoveFromQueue = vi.fn()
    renderComposer([], {
      composer: { autoFocus: false, home: true },
      queue: [{ id: 'first', text: 'A bracket', attachments: [] }],
      onRemoveFromQueue,
    })
    expect(screen.queryByText('Queued')).not.toBeInTheDocument()
    const remove = await screen.findByRole('button', {
      name: 'Remove queued message 1',
    })
    fireEvent.click(remove)
    expect(onRemoveFromQueue).toHaveBeenCalledWith('first')
  })

  test('New chat uses the current project without sending the draft', () => {
    const onNewChat = vi.fn()
    const { prompt, onProcess } = renderComposer([], {
      composer: { autoFocus: false, onNewChat },
    })
    fireEvent.change(prompt, { target: { value: 'A bracket' } })
    fireEvent.click(screen.getByRole('button', { name: 'New chat' }))
    expect(onNewChat).toHaveBeenCalledOnce()
    expect(onProcess).not.toHaveBeenCalled()
  })

  test('the effort menu marks just the selected mode when reopened', () => {
    renderComposer([], {
      initialMlCopilotMode: 'standard',
      modeOptions: SERVER_MODE_OPTIONS,
    })
    const effort = screen.getByRole('button', { name: 'Reasoning effort' })
    fireEvent.click(effort)
    expect(screen.getByRole('button', { pressed: true })).toHaveTextContent(
      'Standard'
    )
    fireEvent.click(screen.getByRole('button', { name: /Deep/ }))
    fireEvent.click(effort)
    expect(screen.getByRole('button', { pressed: true })).toHaveTextContent(
      'Deep'
    )
  })

  test.each([
    { workspace: 'Home', home: true },
    { workspace: 'Modeling', home: false },
  ])(
    'the $workspace composer lets you change reasoning effort while drafting a prompt',
    ({ home }) => {
      const { prompt, onProcess } = renderComposer([], {
        composer: { autoFocus: true, home },
        initialMlCopilotMode: 'standard',
        modeOptions: SERVER_MODE_OPTIONS,
      })
      const effort = { name: 'Reasoning effort' }
      fireEvent.change(prompt, { target: { value: 'Make a bracket' } })
      fireEvent.click(screen.getByRole('button', effort))
      fireEvent.click(screen.getByRole('button', { name: /Deep/ }))
      expect(prompt).toHaveValue('Make a bracket')
      expect(screen.getByRole('button', effort)).toHaveTextContent('Deep')
      fireEvent.keyDown(prompt, { key: 'Enter' })
      expect(onProcess).toHaveBeenCalledWith('Make a bracket', 'deep', [])
      expect(screen.getByRole('button', effort)).toHaveTextContent('Deep')
    }
  )

  test.each(['Tab', 'ArrowDown'])(
    'Composer only runs an exact command after selection with %s',
    (key) => {
      const arrange = vi.fn()
      const { prompt, onProcess } = renderComposer([
        {
          name: 'Arrange Workspace',
          groupId: 'workspaces',
          scopes: GLOBAL_COMMAND_SCOPES,
          needsReview: false,
          operation: deferOperation(arrange),
        },
      ])
      expect(prompt).toHaveFocus()
      fireEvent.change(prompt, {
        target: { value: 'Arrange a little shelf' },
      })
      expect(
        screen.queryByRole('listbox', { name: 'Command completions' })
      ).not.toBeInTheDocument()
      fireEvent.keyDown(prompt, { key: 'Enter' })
      expect(onProcess.mock.calls).toEqual([
        ['Arrange a little shelf', undefined, []],
      ])
      fireEvent.change(prompt, { target: { value: 'Arrange Workspace' } })
      expect(
        screen.getByRole('option', { name: 'Arrange Workspace' })
      ).toBeVisible()
      fireEvent.keyDown(prompt, { key: 'Enter' })
      expect(arrange).not.toHaveBeenCalled()
      expect(onProcess.mock.calls.at(-1)).toEqual([
        'Arrange Workspace',
        undefined,
        [],
      ])
      fireEvent.change(prompt, { target: { value: 'Arrange w' } })
      fireEvent.keyDown(prompt, { key })
      fireEvent.keyDown(prompt, { key: 'Enter' })
      expect(arrange).toHaveBeenCalledOnce()
      expect(onProcess).toHaveBeenCalledTimes(2)
    }
  )

  test.each(['succeeds', 'fails'])(
    'the prompt stays locked until an asynchronous command %s',
    async (outcome) => {
      const creation = Promise.withResolvers<undefined>()
      const { prompt, onProcess } = renderComposer([
        {
          name: 'Create project',
          groupId: 'projects',
          scopes: GLOBAL_COMMAND_SCOPES,
          needsReview: false,
          operation: deferOperation(() => creation.promise),
        },
      ])
      fireEvent.change(prompt, { target: { value: 'create project' } })
      fireEvent.keyDown(prompt, { key: 'Tab' })
      fireEvent.keyDown(prompt, { key: 'Enter' })
      expect(prompt).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
      expect(
        screen.getByRole('button', { name: 'Attach files' })
      ).toBeDisabled()
      fireEvent.drop(prompt, {
        dataTransfer: { files: [new File(['notes'], 'notes.txt')] },
      })
      expect(screen.queryByText('notes.txt')).not.toBeInTheDocument()
      expect(onProcess).not.toHaveBeenCalled()

      await act(async () => {
        if (outcome === 'fails') creation.reject(new Error('Creation failed'))
        else creation.resolve(undefined)
      })
      expect(prompt).toBeEnabled()
      fireEvent.change(prompt, { target: { value: 'Make a bracket' } })
      fireEvent.keyDown(prompt, { key: 'Enter' })
      expect(onProcess).toHaveBeenCalledWith('Make a bracket', undefined, [])
    }
  )

  test('submits the chat prompt with Enter after text composition finishes', () => {
    const onProcess = vi.fn()
    render(
      <ZookeeperConversation
        isLoading={false}
        conversation={{ exchanges: [] }}
        contexts={[]}
        onProcess={onProcess}
        onCancel={vi.fn()}
        onReconnect={vi.fn()}
        needsReconnect={false}
        hasPromptCompleted={true}
        isProcessing={false}
        queue={[]}
        onRemoveFromQueue={vi.fn()}
        onSteer={vi.fn()}
      />
    )

    const prompt = screen.getByTestId('ml-ephant-conversation-input')
    fireEvent.change(prompt, { target: { value: 'Make a bracket' } })
    fireEvent.keyDown(prompt, { key: 'Enter', shiftKey: true })
    fireEvent.keyDown(prompt, { key: 'Enter', isComposing: true })
    expect(onProcess).not.toHaveBeenCalled()

    fireEvent.keyDown(prompt, { key: 'Enter' })
    expect(onProcess.mock.calls).toEqual([['Make a bracket', undefined, []]])
  })

  test('loads older messages without moving the visible exchange or resetting its card while activity arrives', () => {
    const latest: Conversation['exchanges'][number] = {
      request: { type: 'user', content: 'Latest question' },
      responses: [],
      deltasAggregated: '',
    }
    const conversation: Conversation = { exchanges: [latest] }
    const onLoadOlderMessages = vi.fn()
    const props: ZookeeperConversationProps = {
      isLoading: false,
      conversation,
      contexts: [],
      onProcess: vi.fn(),
      onCancel: vi.fn(),
      onReconnect: vi.fn(),
      needsReconnect: false,
      hasPromptCompleted: true,
      isProcessing: false,
      queue: [],
      onRemoveFromQueue: vi.fn(),
      onSteer: vi.fn(),
      canLoadOlderMessages: true,
      onLoadOlderMessages,
    }
    const { container, rerender } = render(<ZookeeperConversation {...props} />)
    const originalCard = container.querySelector('[data-zookeeper-exchange]')
    const scroll = originalCard?.parentElement
    if (!originalCard || !scroll)
      throw new Error('Missing conversation scroll container')
    const scrollTo = vi.spyOn(scroll, 'scrollTo')
    let top = 100
    vi.spyOn(scroll, 'getBoundingClientRect').mockImplementation(
      () => new DOMRect(0, 0, 100, 500)
    )
    vi.spyOn(originalCard, 'getBoundingClientRect').mockImplementation(
      () => new DOMRect(0, top, 100, 100)
    )
    scroll.scrollTop = 30
    fireEvent.click(screen.getByRole('button', { name: 'Load older messages' }))
    expect(onLoadOlderMessages).toHaveBeenCalledOnce()
    rerender(<ZookeeperConversation {...props} isLoadingOlderMessages />)
    expect(
      screen.getByRole('button', { name: 'Loading older messages...' })
    ).toBeDisabled()
    const updatedLatest: Conversation['exchanges'][number] = {
      ...latest,
      responses: [
        {
          activity: {
            kind: 'commentary',
            text: 'Checking the model.',
          } satisfies ZookeeperActivity,
        },
      ],
    }
    rerender(
      <ZookeeperConversation
        {...props}
        conversation={{ exchanges: [updatedLatest] }}
        isLoadingOlderMessages
      />
    )
    expect(scrollTo).not.toHaveBeenCalled()
    top = 340
    const expanded: Conversation = {
      exchanges: [
        {
          request: { type: 'user', content: 'Older question' },
          responses: [
            { reasoning: { type: 'text', content: 'Checking the project.' } },
            { end_of_stream: { whole_response: 'The project is ready.' } },
          ],
          deltasAggregated: 'The project is ready.',
        },
        updatedLatest,
      ],
    }
    rerender(<ZookeeperConversation {...props} conversation={expanded} />)
    expect(scroll.scrollTop).toBe(270)
    expect(scrollTo).not.toHaveBeenCalled()
    expect(container.querySelectorAll('[data-zookeeper-exchange]')[1]).toBe(
      originalCard
    )
    expect(screen.getByText('See reasoning')).toBeVisible()
    expect(screen.getByTestId('zookeeper-activity-card')).toHaveTextContent(
      'Checking the model.'
    )
    expect(
      screen.getByRole('button', { name: 'Load older messages' })
    ).toBeEnabled()
    rerender(
      <ZookeeperConversation
        {...props}
        conversation={expanded}
        olderMessagesError="Please try again"
      />
    )
    expect(screen.getByRole('alert')).toHaveTextContent('Please try again')
    expect(
      screen.getByRole('button', { name: 'Load older messages' })
    ).toBeEnabled()
    rerender(
      <ZookeeperConversation
        {...props}
        conversation={expanded}
        canLoadOlderMessages={false}
      />
    )
    expect(
      screen.queryByRole('button', { name: 'Load older messages' })
    ).not.toBeInTheDocument()
  })

  test('shows a dismissible warning when returning to a chat with unverified edits', () => {
    const dismiss = vi.fn()
    const view = renderComposer([], { onDismissEditWarning: dismiss })
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Some edits could not be applied'
    )
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(dismiss).toHaveBeenCalledOnce()
    view.update({ onDismissEditWarning: undefined })
    expect(screen.queryByText('Some edits could not be applied')).toBeNull()
  })

  test('keeps queued prompts removable while waiting for edit acknowledgement', () => {
    const acknowledge = vi.fn()
    renderComposer([], {
      onDismissEditWarning: acknowledge,
      queue: [{ id: 'later', text: 'Fillet those holes', attachments: [] }],
    })
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Queued prompts are paused'
    )
    expect(
      screen.getByRole('button', { name: 'Send queued message 1 now' })
    ).toBeDisabled()
    expect(
      screen.getByRole('button', { name: 'Remove queued message 1' })
    ).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Resume queue' }))
    expect(acknowledge).toHaveBeenCalledOnce()
  })

  test('offers reconnection when older history cannot be retried', () => {
    const onReconnect = vi.fn()
    render(
      <ZookeeperConversation
        isLoading={false}
        conversation={{ exchanges: [] }}
        contexts={[]}
        olderMessagesError="Loading older messages timed out. Please reconnect."
        onProcess={vi.fn()}
        onCancel={vi.fn()}
        onReconnect={onReconnect}
        needsReconnect={false}
        hasPromptCompleted
        isProcessing={false}
        queue={[]}
        onRemoveFromQueue={vi.fn()}
        onSteer={vi.fn()}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Reconnect' }))
    expect(onReconnect).toHaveBeenCalledOnce()
  })

  test.each([
    { home: true, stage: 'encoding' },
    { home: false, stage: 'encoding' },
    { home: true, stage: 'retry' },
    { home: false, stage: 'retry' },
    { home: true, stage: 'assign ID' },
    { home: false, stage: 'assign ID' },
    { home: true, stage: 'remount after ID' },
    { home: false, stage: 'remount after ID' },
    { home: true, stage: 'failed attachment' },
    { home: false, stage: 'failed attachment' },
    { home: true, stage: 'failed attachment offline' },
    { home: false, stage: 'failed attachment offline' },
    { home: true, stage: 'steer during encoding' },
    { home: false, stage: 'steer during encoding' },
    { home: true, stage: 'remove queued' },
    { home: false, stage: 'remove queued' },
  ])(
    'keeps the follow-up across first prompt setup, retry and cancellation (Home $home, $stage)',
    async ({ home, stage }) => {
      await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
      const fs = createMemoryFileSystem(nodefs.impl)
      const path = fs.resolve('/projects/bracket')
      const file = {
        path: fs.join(path, 'main.kcl'),
        name: 'main.kcl',
        children: null,
      }
      await fs.mkdir(path, { recursive: true })
      await fs.writeFile(file.path, new Uint8Array())
      const project = createProjectForTest(path, { children: [file] })
      const scheduler = createFileOperationsScheduler(fs)
      ControllableSetupWebSocket.instances = []
      vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
      const billing: Pick<BillingRegistryService, 'send'> = { send: vi.fn() }
      const controller = createZookeeperSessionController({
        apiToken: 'test',
        billing: billing as BillingRegistryService,
        conversationStore: {
          readHistory: async () => ({ ids: [], resumeId: undefined }),
          clearActiveConversation: vi.fn(),
          saveProjectConversationId: vi.fn(),
        },
        fileOperations: scheduler.operations,
        projectId: undefined,
        projectReference: project,
        projectOperations: { applyEdits: vi.fn() },
        projectHost: {
          identity: () => project,
          project: () => project,
          activeEditor: () => undefined,
          activeFile: () => file,
          activeSource: () => ({ file, code: '' }),
        },
        savedRevision: () => undefined,
        refreshOpening: vi.fn(),
      })
      const connect = async () => {
        const socket = await vi.waitUntil(() =>
          ControllableSetupWebSocket.instances.shift()
        )
        socket.open()
        await vi.waitUntil(() =>
          socket.sentPayloads.includes(JSON.stringify({ type: 'list_modes' }))
        )
        socket.receive({ conversation_id: { conversation_id: 'bracket' } })
        return socket
      }
      const first = Promise.withResolvers<ArrayBuffer>()
      const retry = Promise.withResolvers<ArrayBuffer>()
      try {
        const attachment = new File(['part'], 'part.txt')
        const read = vi
          .spyOn(attachment, 'arrayBuffer')
          .mockReturnValueOnce(first.promise)
          .mockReturnValueOnce(retry.promise)
        controller.sendOrQueue('Check this part', undefined, [attachment])
        const remount = stage === 'remount after ID'
        const beforeId =
          stage === 'assign ID' || stage === 'remove queued' || remount
        const mount = () =>
          render(
            <TestNavigation>
              <ReduceMotionContext.Provider
                value={stage === 'steer during encoding'}
              >
                <ZookeeperConversationPane
                  controller={controller}
                  composer={{ autoFocus: false, home }}
                  selectionRanges={null}
                  zookeeperMode={createSettings().app.zookeeperMode}
                />
              </ReduceMotionContext.Provider>
            </TestNavigation>
          )
        const typeFollowUp = async () => {
          const view = mount()
          const followUp = screen.getByRole('textbox', {
            name: 'Ask Zookeeper',
          })
          fireEvent.change(followUp, { target: { value: 'Adjust the part' } })
          if (remount) view.unmount()
          // Text is editable during setup. File attachments require a socket.
          if (beforeId) return
          fireEvent.paste(followUp, {
            clipboardData: {
              files: [new File(['notes'], 'notes.txt', { type: 'text/plain' })],
            },
          })
          expect(await screen.findByText('notes.txt')).toBeVisible()
        }
        const expectFollowUp = () => {
          expect(
            screen.getByRole('textbox', { name: 'Ask Zookeeper' })
          ).toHaveValue('Adjust the part')
          if (!beforeId) expect(screen.getByText('notes.txt')).toBeVisible()
        }
        if (beforeId) {
          await typeFollowUp()
          if (stage === 'remove queued') {
            act(() => controller.removeQueued(controller.queue.peek()[0].id))
            expectFollowUp()
            return
          }
        }
        const retrying = stage === 'retry'
        let socket = await connect()
        await vi.waitFor(() => expect(read).toHaveBeenCalledOnce())
        if (stage === 'steer during encoding') {
          await typeFollowUp()
          fireEvent.click(screen.getByRole('button', { name: 'Queue' }))
          const steer = () =>
            screen.getByRole('button', {
              name: 'Send queued message 1 now',
            })
          await waitFor(() => expect(steer()).toBeDisabled())
          await act(async () => first.resolve(new ArrayBuffer(4)))
          await vi.waitUntil(
            () => controller.actor.getSnapshot().context.awaitingResponse
          )
          await waitFor(() => expect(steer()).toBeEnabled())
          expect(controller.queue.peek()[0].text).toBe('Adjust the part')
          return
        }
        if (stage.startsWith('failed attachment')) {
          vi.spyOn(console, 'error').mockImplementation(() => {})
          first.reject(new Error('Cannot read attachment'))
          await vi.waitUntil(
            () => controller.queue.peek()[0]?.preparationFailed
          )
          await typeFollowUp()
          const button = () =>
            screen.getByRole('button', {
              name: 'Retry queued message 1',
            })
          expect(button()).toHaveTextContent('Retry')
          if (stage === 'failed attachment offline') {
            act(() => socket.closeWithCode(1006))
            await waitFor(() => expect(button()).toBeDisabled())
            fireEvent.click(button())
            expect(
              screen.getByRole('button', { name: 'Remove queued message 1' })
            ).toBeEnabled()
            act(() => controller.reconnect())
            expect(button()).toBeDisabled()
            socket = await connect()
            await waitFor(() => expect(button()).toBeEnabled())
            expect(read).toHaveBeenCalledOnce()
            expectFollowUp()
          }
          fireEvent.click(button())
          await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2))
          expectFollowUp()
          await act(async () => retry.resolve(new ArrayBuffer(4)))
          await vi.waitUntil(
            () => controller.actor.getSnapshot().context.awaitingResponse
          )
          expect(controller.queue.peek()).toHaveLength(0)
          expectFollowUp()
          return
        }
        if (retrying) {
          socket.closeWithCode(1006)
          first.resolve(new ArrayBuffer(4))
          controller.reconnect()
          socket = await connect()
          await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2))
        }
        const before = [...socket.sentPayloads]
        expect(controller.queue.peek()).toHaveLength(0)
        if (remount) mount()
        else if (!beforeId) await typeFollowUp()
        expectFollowUp()
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
        const inFlight = retrying ? retry : first
        await act(async () => inFlight.resolve(new ArrayBuffer(4)))
        expect(socket.sentPayloads).toEqual(before)
        expect(controller.hasPendingWork.peek()).toBe(false)
        expectFollowUp()
        expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
      } finally {
        first.resolve(new ArrayBuffer(4))
        retry.resolve(new ArrayBuffer(4))
        await controller.dispose()
        await scheduler.dispose()
        vi.unstubAllGlobals()
        ControllableSetupWebSocket.instances = []
      }
    }
  )

  test('connects with pagination, loads older history from the UI, and replaces cursors on reconnect', async () => {
    ControllableSetupWebSocket.instances = []
    vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
    const actor = createActor(zookeeperManagerMachine, {
      input: { apiToken: 'test-token' },
    }).start()
    const messages = (content: string) =>
      [
        { type: 'user', content },
        { end_of_stream: { whole_response: `${content} answer` } },
      ].map(encodeReplayMessage)
    const connect = () =>
      actor.send({
        type: ZookeeperManagerTransitions.CacheSetupAndConnect,
        conversationId: 'conversation-id',
        refParentSend: (event) => actor.send(event),
      })
    const View = () => {
      const context = useSelector(actor, (snapshot) => snapshot.context)
      return (
        <ZookeeperConversation
          isLoading={!context.conversation}
          conversation={context.conversation}
          contexts={[]}
          canLoadOlderMessages={Boolean(context.replayNextCursor)}
          isLoadingOlderMessages={Boolean(context.replayPageRequestId)}
          olderMessagesError={context.replayPageError}
          onLoadOlderMessages={() =>
            actor.send({ type: ZookeeperManagerTransitions.ReplayPageFetch })
          }
          onProcess={vi.fn()}
          onCancel={vi.fn()}
          onReconnect={connect}
          needsReconnect={context.abruptlyClosed}
          hasPromptCompleted={!context.awaitingResponse}
          isProcessing={context.awaitingResponse}
          queue={[]}
          onRemoveFromQueue={vi.fn()}
          onSteer={vi.fn()}
        />
      )
    }
    const { unmount } = render(<View />)
    try {
      act(connect)
      const socket = ControllableSetupWebSocket.instances[0]
      expect(new URL(socket.url).searchParams.get('replay_pagination')).toBe(
        'true'
      )
      act(() => socket.open())
      await waitFor(() =>
        expect(socket.sentPayloads).toContain(
          JSON.stringify({ type: 'list_modes' })
        )
      )
      act(() => {
        socket.receive(
          {
            replay_page: {
              conversation_id: 'conversation-id',
              messages: messages('Latest question'),
              next_cursor: 'older-cursor',
            },
          },
          'msgpack'
        )
        socket.receive({
          conversation_id: { conversation_id: 'conversation-id' },
        })
      })
      await screen.findByText('Latest question')
      expect(screen.queryByText('Older question')).not.toBeInTheDocument()
      fireEvent.click(
        screen.getByRole('button', { name: 'Load older messages' })
      )
      expect(
        screen.getByRole('button', { name: 'Loading older messages...' })
      ).toBeDisabled()
      const requestId = actor.getSnapshot().context.replayPageRequestId
      expect(JSON.parse(socket.sentPayloads.at(-1) ?? '')).toMatchObject({
        type: 'fetch_replay_page',
        cursor: 'older-cursor',
        request_id: requestId,
      })
      act(() =>
        socket.receive(
          {
            replay_page: {
              request_id: requestId,
              conversation_id: 'conversation-id',
              messages: messages('Older question'),
            },
          },
          'msgpack'
        )
      )
      await screen.findByText('Older question')
      expect(screen.getByText('Latest question')).toBeVisible()
      expect(
        screen.queryByRole('button', { name: 'Load older messages' })
      ).not.toBeInTheDocument()
      act(() => socket.closeWithCode(1006))
      await waitForActor(actor, (state) => state.matches(S.Await))
      act(connect)
      const replacement = ControllableSetupWebSocket.instances.at(-1)
      if (!replacement || replacement === socket)
        throw new Error('Missing replacement connection')
      act(() => replacement.open())
      await waitFor(() =>
        expect(replacement.sentPayloads).toContain(
          JSON.stringify({ type: 'list_modes' })
        )
      )
      act(() => {
        socket.receive(
          {
            replay_page: {
              request_id: requestId,
              conversation_id: 'conversation-id',
              messages: messages('Stale history'),
              next_cursor: 'stale-cursor',
            },
          },
          'msgpack'
        )
        replacement.receive(
          {
            replay_page: {
              conversation_id: 'conversation-id',
              messages: messages('Latest question'),
              next_cursor: 'new-cursor',
            },
          },
          'msgpack'
        )
        replacement.receive({
          conversation_id: { conversation_id: 'conversation-id' },
        })
      })
      await waitForActor(actor, (state) =>
        state.matches(ZookeeperManagerStates.WaitForContinueCheck)
      )
      expect(actor.getSnapshot().context.replayNextCursor).toBe('new-cursor')
      expect(screen.queryByText('Stale history')).not.toBeInTheDocument()
      expect(screen.queryByText('Older question')).not.toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Load older messages' })
      ).toBeEnabled()
    } finally {
      unmount()
      actor.stop()
      vi.unstubAllGlobals()
    }
  })

  // Synthetic ordering from the Slack report; the production replay tail has
  // not been captured: https://kittycadworkspace.slack.com/archives/C06L2RHP9SL/p1794959500968199
  test('offers recovery after reopening a completed reply with late old-run output', async () => {
    ControllableSetupWebSocket.instances = []
    vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
    const createManager = () =>
      createActor(zookeeperManagerMachine, {
        input: { apiToken: 'test-token' },
      }).start()
    let actor = createManager()
    const request = { type: 'user', content: 'Make a bracket' }
    const completion = {
      end_of_stream: { whole_response: 'Resumed request complete.' },
    }
    const lateEdit = {
      tool_output: {
        result: {
          type: 'edit_kcl_code',
          status_code: 200,
          outputs: { 'main.kcl': '@settings(kclVersion = 3.0)\nsize = 25\n' },
        },
      },
    }
    const connect = async (messages: unknown[]) => {
      act(() =>
        actor.send({
          type: ZookeeperManagerTransitions.CacheSetupAndConnect,
          conversationId: 'conversation-id',
          refParentSend: (event) => actor.send(event),
        })
      )
      const socket = ControllableSetupWebSocket.instances.at(-1)!
      act(() => socket.open())
      await waitFor(() =>
        expect(socket.sentPayloads).toContain(
          JSON.stringify({ type: 'list_modes' })
        )
      )
      act(() => {
        socket.receive(
          {
            replay_page: {
              conversation_id: 'conversation-id',
              messages: messages.map(encodeReplayMessage),
            },
          },
          'msgpack'
        )
        socket.receive({
          conversation_id: { conversation_id: 'conversation-id' },
        })
      })
      await waitForActor(actor, (state) =>
        state.matches(ZookeeperManagerStates.WaitForContinueCheck)
      )
      return socket
    }
    const onResumeInterruptedTurn = vi.fn(() =>
      actor.send({
        type: ZookeeperManagerStates.ContinueCheck,
        projectName: 'demo',
        projectFiles: [],
      })
    )
    // Match the pane's actor-derived composer and recovery props. Use a fresh
    // actor on reopen so no live connection state can mask the saved history.
    const View = () => {
      const snapshot = useSelector(actor, (state) => state)
      const interrupted =
        snapshot.matches(ZookeeperManagerStates.WaitForContinueCheck) &&
        hasBeenInterruptedOnLast(snapshot.context.conversation?.exchanges ?? [])
      return (
        <ZookeeperConversation
          isLoading={!snapshot.context.conversation}
          conversation={snapshot.context.conversation}
          contexts={[]}
          onProcess={vi.fn()}
          onCancel={vi.fn()}
          onReconnect={vi.fn()}
          needsReconnect={snapshot.context.abruptlyClosed}
          disabled={snapshot.context.abruptlyClosed || interrupted}
          hasPromptCompleted={
            !snapshot.context.awaitingResponse && !interrupted
          }
          isProcessing={snapshot.context.awaitingResponse}
          interruptedTurnAwaitingResume={interrupted}
          onResumeInterruptedTurn={onResumeInterruptedTurn}
          queue={[]}
          onRemoveFromQueue={vi.fn()}
          onSteer={vi.fn()}
        />
      )
    }
    let view = render(<View />)
    try {
      const socket = await connect([request])
      act(() =>
        actor.send({
          type: ZookeeperManagerStates.ContinueCheck,
          projectName: 'demo',
          projectFiles: [],
        })
      )
      await waitForActor(actor, (state) =>
        state.matches(ZookeeperManagerStates.Ready)
      )
      act(() => {
        socket.receive(completion)
        socket.receive(lateEdit)
      })
      expect(
        actor.getSnapshot().context.conversation?.exchanges.at(-1)?.responses
      ).toEqual([completion, lateEdit])
      expect(
        hasBeenInterruptedOnLast(
          actor.getSnapshot().context.conversation?.exchanges ?? []
        )
      ).toBe(true)

      expect(
        screen.getByTestId('ml-ephant-conversation-input-button')
      ).toBeEnabled()

      view.unmount()
      actor.stop()
      actor = createManager()
      view = render(<View />)
      const reopenedSocket = await connect([request, completion, lateEdit])
      await screen.findByText('Resumed request complete.')
      expect(actor.getSnapshot().context.awaitingResponse).toBe(false)
      expect(
        screen.getByTestId('ml-ephant-conversation-input-button')
      ).toBeDisabled()
      expect(
        screen.queryByTestId('ml-ephant-conversation-cancel-button')
      ).not.toBeInTheDocument()
      // Send is blocked by the unfinished tail, so an explicit recovery action
      // must remain available even though this exchange has an earlier answer.
      const resumeButton = screen.getByRole('button', {
        name: 'Resume interrupted request',
      })
      expect(resumeButton).toBeEnabled()
      fireEvent.click(resumeButton)
      expect(onResumeInterruptedTurn).toHaveBeenCalledOnce()
      await waitForActor(actor, (state) =>
        state.matches(ZookeeperManagerStates.Ready)
      )
      act(() =>
        reopenedSocket.receive({
          end_of_stream: { whole_response: 'Unfinished work recovered.' },
        })
      )
      expect(
        actor
          .getSnapshot()
          .context.conversation?.exchanges.at(-1)
          ?.responses.at(-1)
      ).toEqual({
        end_of_stream: { whole_response: 'Unfinished work recovered.' },
      })
      expect(
        screen.queryByRole('button', { name: 'Resume interrupted request' })
      ).not.toBeInTheDocument()
      expect(
        screen.getByTestId('ml-ephant-conversation-input-button')
      ).toBeEnabled()
    } finally {
      view.unmount()
      actor.stop()
      vi.unstubAllGlobals()
    }
  })

  test('shows recovery actions after conversation loading gives up', () => {
    const onReconnect = vi.fn()
    const onNewChat = vi.fn()
    const recoveryProps = {
      isLoading: true,
      connectionError:
        "Zookeeper couldn't load this conversation after 3 attempts.",
      connectionFailed: true,
      onNewChat,
      onProcess: () => true,
      onReconnect,
      onCancel: () => {},
      needsReconnect: true,
      contexts: [],
      disabled: true,
      hasPromptCompleted: true,
      isProcessing: false,
      queue: [],
      onRemoveFromQueue: () => {},
      onSteer: () => {},
    }
    const { rerender } = render(<ZookeeperConversation {...recoveryProps} />)

    expect(screen.getByRole('alert')).toHaveTextContent(
      "Zookeeper couldn't load this conversation after 3 attempts."
    )
    expect(screen.queryByTestId('loading')).not.toBeInTheDocument()

    const reconnectButton = screen.getByRole('button', { name: 'Reconnect' })
    const newChatButton = screen.getByRole('button', { name: 'New chat' })

    fireEvent.click(reconnectButton)

    expect(onReconnect).toHaveBeenCalledTimes(1)
    expect(onNewChat).not.toHaveBeenCalled()
    fireEvent.click(newChatButton)
    expect(onNewChat).toHaveBeenCalledOnce()

    rerender(<ZookeeperConversation {...recoveryProps} isClearingChat={true} />)

    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeDisabled()
    expect(newChatButton).toBeDisabled()

    rerender(
      <ZookeeperConversation
        {...recoveryProps}
        connectionError="Zookeeper couldn't connect after 3 attempts."
        onNewChat={undefined}
      />
    )

    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeEnabled()
    expect(
      screen.queryByRole('button', { name: 'New chat' })
    ).not.toBeInTheDocument()
    expect(screen.getByRole('alert')).not.toHaveTextContent('a last resort')
  })

  test('shows manual fallback only when an interrupted request is not resuming', () => {
    const onResumeInterruptedTurn = vi.fn()
    const onCancel = vi.fn()
    const interruptedConversation: Conversation = {
      exchanges: [
        {
          request: {
            type: 'user',
            content: 'finish the bracket',
          },
          responses: [
            {
              info: {
                text: 'Temporary connection issue. Retrying automatically…',
              },
            },
          ],
          deltasAggregated: '',
        },
      ],
    }

    const conversationProps = {
      isLoading: false,
      conversation: interruptedConversation,
      interruptedTurnAwaitingResume: true,
      onResumeInterruptedTurn,
      onProcess: () => true,
      onReconnect: () => {},
      onCancel,
      needsReconnect: false,
      contexts: [],
      disabled: true,
      hasPromptCompleted: false,
      isProcessing: false,
      queue: [],
      onRemoveFromQueue: () => {},
      onSteer: () => {},
    }

    const { rerender } = render(
      <ZookeeperConversation {...conversationProps} />
    )

    rerender(
      <ZookeeperConversation
        {...conversationProps}
        conversation={{ exchanges: [{ responses: [], deltasAggregated: '' }] }}
        canLoadOlderMessages
        isLoadingOlderMessages
      />
    )
    expect(screen.getByText('Loading older messages...')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Resume interrupted request' })
    ).not.toBeInTheDocument()
    rerender(<ZookeeperConversation {...conversationProps} />)

    expect(screen.getByRole('status')).toHaveTextContent(
      'This request was interrupted before it finished.'
    )
    const resumeButton = screen.getByRole('button', {
      name: 'Resume interrupted request',
    })
    fireEvent.click(resumeButton)
    expect(onResumeInterruptedTurn).toHaveBeenCalledOnce()
    expect(
      screen.getByTestId('ml-ephant-conversation-input-button')
    ).toBeDisabled()

    rerender(
      <ZookeeperConversation
        {...conversationProps}
        isResumingInterruptedTurn={true}
        queue={[{ id: 'later', text: 'Change width', attachments: [] }]}
      />
    )

    expect(screen.getByRole('status')).toHaveTextContent(
      'Resuming your request...'
    )
    expect(
      screen.getByRole('button', { name: 'Send queued message 1 now' })
    ).toBeDisabled()
    expect(
      screen.getByRole('button', { name: 'Remove queued message 1' })
    ).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onCancel).toHaveBeenCalledOnce()
    expect(
      screen.queryByRole('button', { name: 'Resume interrupted request' })
    ).not.toBeInTheDocument()

    rerender(
      <ZookeeperConversation
        {...conversationProps}
        conversation={undefined}
        interruptedTurnAwaitingResume={false}
        isLoading
        isResumingInterruptedTurn
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onCancel).toHaveBeenCalledTimes(2)
  })

  test('shows billing recovery without offering a new chat', () => {
    const onCheckBilling = vi.fn()
    const onOpenBilling = vi.fn()
    const billingError = 'Update your payment method.'

    render(
      <ZookeeperConversation
        isLoading={false}
        connectionError={billingError}
        accessDeniedCode="payment_method_failed"
        connectionFailed={true}
        onNewChat={vi.fn()}
        onProcess={() => true}
        onReconnect={() => {}}
        onCheckBilling={onCheckBilling}
        onOpenBilling={onOpenBilling}
        onCancel={() => {}}
        needsReconnect={true}
        contexts={[]}
        disabled={true}
        hasPromptCompleted={true}
        isProcessing={false}
        queue={[]}
        onRemoveFromQueue={() => {}}
        onSteer={() => {}}
      />
    )

    const alert = screen.getByRole('alert')
    expect(alert).toHaveClass('bg-2', 'b-3/40')
    expect(alert).toHaveTextContent('Your payment needs attention.')
    expect(alert).toHaveTextContent('Update or confirm your payment method')
    expect(
      screen.queryByRole('button', { name: 'New chat' })
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Update payment' }))
    expect(openGlobal).toHaveBeenCalledExactlyOnceWith(
      'account',
      'account.billing'
    )
    expect(onOpenBilling).toHaveBeenCalledOnce()

    const reconnectButton = screen.getByRole('button', {
      name: 'Check again',
    })
    expect(reconnectButton).toBeEnabled()
    expect(
      reconnectButton.querySelector('svg[aria-label="refresh"]')?.parentElement
    ).toHaveClass('!bg-transparent', 'ml-1')
    fireEvent.click(reconnectButton)
    expect(onCheckBilling).toHaveBeenCalledOnce()
  })

  test.each([
    [
      'missing_payment_method' as const,
      'Add a payment method to continue.',
      'Add payment method',
    ],
    [
      'billing_threshold_reached' as const,
      'An outstanding invoice needs payment.',
      'Open billing',
    ],
    [
      'pay_as_you_go_disabled' as const,
      "You're out of Zookeeper credits.",
      'Manage billing',
    ],
    [
      'upgrade_downgrade_abuse' as const,
      'Plan changes temporarily locked.',
      'Contact support',
    ],
    ['admin' as const, 'Your account is blocked.', 'Contact support'],
  ])('maps %s to its specific recovery', (code, title, actionLabel) => {
    render(
      <ZookeeperConversation
        isLoading={false}
        connectionError="Account access denied."
        accessDeniedCode={code}
        connectionFailed={true}
        onProcess={() => true}
        onReconnect={() => {}}
        onCancel={() => {}}
        needsReconnect={true}
        contexts={[]}
        disabled={true}
        hasPromptCompleted={true}
        isProcessing={false}
        queue={[]}
        onRemoveFromQueue={() => {}}
        onSteer={() => {}}
      />
    )

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent(title)
    expect(alert).toHaveTextContent(
      code === 'pay_as_you_go_disabled'
        ? OUT_OF_CREDITS_BILLING_GUIDANCE
        : title
    )
    if (actionLabel === 'Contact support')
      expect(screen.getByRole('link', { name: actionLabel })).toHaveAttribute(
        'href',
        'https://community.zoo.dev/'
      )
    else expect(screen.getByRole('button', { name: actionLabel })).toBeVisible()
  })

  test('allows migration while busy and follows ordinary input availability', () => {
    const onMigrateKcl = vi.fn()
    const props = {
      isLoading: false,
      conversation: { exchanges: [] },
      onProcess: vi.fn(),
      onMigrateKcl,
      onReconnect: vi.fn(),
      onCancel: vi.fn(),
      needsReconnect: false,
      contexts: [],
      hasPromptCompleted: false,
      isProcessing: true,
      queue: [],
      onRemoveFromQueue: vi.fn(),
      onSteer: vi.fn(),
    }
    const { rerender } = render(<ZookeeperConversation {...props} />)
    const button = screen.getByRole('button', { name: 'Migrate to KCL 3' })

    expect(button).toBeEnabled()
    fireEvent.click(button)
    expect(onMigrateKcl).toHaveBeenCalledOnce()
    expect(props.onProcess).not.toHaveBeenCalled()

    rerender(<ZookeeperConversation {...props} disabled={true} />)
    expect(button).toBeDisabled()
    fireEvent.click(button)
    expect(onMigrateKcl).toHaveBeenCalledOnce()

    const onRestoreMigration = vi.fn()
    rerender(
      <ZookeeperConversation
        {...props}
        hasPromptCompleted={true}
        isProcessing={false}
        onMigrateKcl={undefined}
        onRestoreMigration={onRestoreMigration}
      />
    )
    const actions = within(screen.getByTestId('ml-ephant-composer-actions'))
    fireEvent.click(
      actions.getByRole('button', { name: 'Restore original files' })
    )
    expect(onRestoreMigration).toHaveBeenCalledOnce()
  })

  test('shows setup progress while loading a conversation', () => {
    render(
      <ZookeeperConversation
        isLoading={true}
        conversation={undefined}
        loadingMessage="Connecting to Zookeeper (attempt 2 of 3)..."
        onProcess={() => true}
        onReconnect={() => {}}
        onCancel={() => {}}
        needsReconnect={false}
        contexts={[]}
        hasPromptCompleted={true}
        isProcessing={false}
        queue={[]}
        onRemoveFromQueue={() => {}}
        onSteer={() => {}}
      />
    )

    expect(
      screen.getByText('Connecting to Zookeeper (attempt 2 of 3)...')
    ).toHaveClass('text-chalkboard-100', 'dark:text-chalkboard-10')
  })

  function rendersRequestBubbleThenDisplayResponse(
    mode: MlCopilotModeId = 'deep'
  ) {
    vi.useFakeTimers()

    let latestConversation: Conversation | undefined = { exchanges: [] }

    const handleProcess = vi.fn(
      (prompt: string, _mode: MlCopilotModeId | undefined, _files: File[]) => {
        latestConversation = {
          exchanges: [
            {
              request: {
                type: 'user',
                content: prompt,
              },
              responses: [],
              deltasAggregated: '',
            },
          ],
        }
        return true
      }
    )

    const renderConversation = (
      conversation?: Conversation,
      hasPromptCompleted = true
    ) => {
      return (
        <ZookeeperConversation
          isLoading={false}
          conversation={conversation}
          onProcess={handleProcess}
          onReconnect={() => {}}
          onCancel={() => {}}
          needsReconnect={false}
          contexts={[]}
          disabled={false}
          hasPromptCompleted={hasPromptCompleted}
          isProcessing={!hasPromptCompleted}
          queue={[]}
          onRemoveFromQueue={() => {}}
          onSteer={() => {}}
          initialMlCopilotMode="deep"
          modeOptions={SERVER_MODE_OPTIONS}
        />
      )
    }

    const { rerender } = render(renderConversation(latestConversation))

    try {
      const promptText = 'Generate a cube with rounded edges'

      if (mode !== 'deep') {
        fireEvent.click(screen.getByTestId('ml-copilot-efforts-button'))
        fireEvent.click(screen.getByTestId(`ml-copilot-effort-button-${mode}`))
      }

      const promptInput = screen.getByTestId('ml-ephant-conversation-input')

      fireEvent.input(promptInput, { target: { textContent: promptText } })
      fireEvent.click(screen.getByTestId('ml-ephant-conversation-input-button'))

      expect(handleProcess).toHaveBeenCalledWith(promptText, mode, [])

      act(() => {
        rerender(renderConversation(latestConversation))
      })

      const requestBubble = screen.getByTestId('ml-request-chat-bubble')
      expect(requestBubble).toHaveTextContent(promptText)

      const responseBubble = screen.getByTestId('ml-response-chat-bubble')
      expect(
        within(responseBubble).getByTestId('ml-response-chat-bubble-thinking')
      ).toBeInTheDocument()

      const finalResponse = 'Rounded cube generated successfully.'
      latestConversation = {
        exchanges: [
          {
            request: {
              type: 'user',
              content: promptText,
            },
            responses: [
              {
                end_of_stream: {
                  whole_response: finalResponse,
                },
              },
            ],
            deltasAggregated: finalResponse,
          },
        ],
      }

      act(() => {
        rerender(renderConversation(latestConversation, true))
      })

      expect(
        screen.queryByTestId('ml-response-chat-bubble-thinking')
      ).not.toBeInTheDocument()
      expect(screen.getByTestId('ml-response-chat-bubble')).toHaveTextContent(
        finalResponse
      )
    } finally {
      vi.clearAllTimers()
      vi.useRealTimers()
    }
  }

  test('renders request bubble, shows thinking state, then displays response text after completion', () => {
    rendersRequestBubbleThenDisplayResponse()
  })

  test('renders request bubble, shows thinking state, then displays response text after completion (non-default reasoning effort)', () => {
    rendersRequestBubbleThenDisplayResponse('standard')
  })

  test('shows an attachments loading indicator while attachment processing is in progress', () => {
    render(
      <ZookeeperConversation
        isLoading={false}
        isLoadingAttachments={true}
        conversation={{
          exchanges: [
            {
              request: {
                type: 'user',
                content: 'Use these files',
                additional_files: [
                  {
                    name: 'front-view.png',
                    mimetype: 'image/png',
                    data: [],
                  },
                ],
              },
              responses: [],
              deltasAggregated: '',
            },
          ],
        }}
        onProcess={vi.fn()}
        onReconnect={() => {}}
        onCancel={() => {}}
        needsReconnect={false}
        contexts={[]}
        disabled={false}
        hasPromptCompleted={false}
        isProcessing={true}
        queue={[]}
        onRemoveFromQueue={() => {}}
        onSteer={() => {}}
      />
    )

    expect(
      screen.getByText('Progressively loading attachments into context...')
    ).toBeInTheDocument()
  })

  test('omits mode while server mode metadata is unavailable', () => {
    const handleProcess = vi.fn()
    render(
      <ZookeeperConversation
        isLoading={false}
        conversation={{ exchanges: [] }}
        onProcess={handleProcess}
        onReconnect={() => {}}
        onCancel={() => {}}
        needsReconnect={false}
        disabled={false}
        hasPromptCompleted={true}
        contexts={[]}
        initialMlCopilotMode="standard"
        isProcessing={false}
        queue={[]}
        onRemoveFromQueue={() => {}}
        onSteer={() => {}}
      />
    )

    expect(
      screen.queryByTestId('ml-copilot-efforts-button')
    ).not.toBeInTheDocument()

    fireEvent.change(screen.getByTestId('ml-ephant-conversation-input'), {
      target: { value: 'Generate a cube' },
    })
    fireEvent.click(screen.getByTestId('ml-ephant-conversation-input-button'))

    expect(handleProcess).toHaveBeenCalledWith('Generate a cube', undefined, [])
  })

  test('resets a local mode pick when the mode scope changes', () => {
    const handleProcess = vi.fn()
    const renderConversation = (modeScopeKey: string) => (
      <ZookeeperConversation
        isLoading={false}
        conversation={{ exchanges: [] }}
        onProcess={handleProcess}
        onReconnect={() => {}}
        onCancel={() => {}}
        needsReconnect={false}
        disabled={false}
        hasPromptCompleted={true}
        contexts={[]}
        initialMlCopilotMode="deep"
        modeOptions={SERVER_MODE_OPTIONS}
        modeScopeKey={modeScopeKey}
        isProcessing={false}
        queue={[]}
        onRemoveFromQueue={() => {}}
        onSteer={() => {}}
      />
    )

    const { rerender } = render(renderConversation('project-a'))

    fireEvent.click(screen.getByTestId('ml-copilot-efforts-button'))
    fireEvent.click(screen.getByTestId('ml-copilot-effort-button-standard'))

    expect(screen.getByTestId('ml-copilot-efforts-button')).toHaveTextContent(
      'Standard'
    )

    rerender(renderConversation('project-b'))

    expect(screen.getByTestId('ml-copilot-efforts-button')).toHaveTextContent(
      'Deep'
    )

    fireEvent.change(screen.getByTestId('ml-ephant-conversation-input'), {
      target: { value: 'Generate a cube' },
    })
    fireEvent.click(screen.getByTestId('ml-ephant-conversation-input-button'))

    expect(handleProcess).toHaveBeenCalledWith('Generate a cube', 'deep', [])
  })

  test('keeps disabled mode options visible but unelectable with upgrade copy', () => {
    const handleProcess = vi.fn()
    const modeOptions: MlCopilotModeOption[] = [
      { ...SERVER_MODE_OPTIONS[0], disabled: true },
      SERVER_MODE_OPTIONS[1],
    ]

    render(
      <ZookeeperConversation
        isLoading={false}
        conversation={{ exchanges: [] }}
        onProcess={handleProcess}
        onReconnect={() => {}}
        onCancel={() => {}}
        needsReconnect={false}
        disabled={false}
        hasPromptCompleted={true}
        contexts={[]}
        initialMlCopilotMode="deep"
        modeOptions={modeOptions}
        isProcessing={false}
        queue={[]}
        onRemoveFromQueue={() => {}}
        onSteer={() => {}}
      />
    )

    fireEvent.click(screen.getByTestId('ml-copilot-efforts-button'))

    const disabledMode = screen.getByTestId('ml-copilot-effort-button-standard')
    expect(disabledMode).toBeDisabled()
    expect(disabledMode).toHaveTextContent('Upgrade your plan to use this mode')

    fireEvent.click(disabledMode)

    expect(screen.getByTestId('ml-copilot-efforts-button')).toHaveTextContent(
      'Deep'
    )

    fireEvent.change(screen.getByTestId('ml-ephant-conversation-input'), {
      target: { value: 'Generate a cube' },
    })
    fireEvent.click(screen.getByTestId('ml-ephant-conversation-input-button'))

    expect(handleProcess).toHaveBeenCalledWith('Generate a cube', 'deep', [])
  })

  test('falls back to an enabled mode when the initial mode is disabled', async () => {
    const handleProcess = vi.fn()
    const modeOptions: MlCopilotModeOption[] = [
      { ...SERVER_MODE_OPTIONS[0], disabled: true },
      SERVER_MODE_OPTIONS[1],
    ]

    render(
      <ZookeeperConversation
        isLoading={false}
        conversation={{ exchanges: [] }}
        onProcess={handleProcess}
        onReconnect={() => {}}
        onCancel={() => {}}
        needsReconnect={false}
        disabled={false}
        hasPromptCompleted={true}
        contexts={[]}
        initialMlCopilotMode="standard"
        modeOptions={modeOptions}
        isProcessing={false}
        queue={[]}
        onRemoveFromQueue={() => {}}
        onSteer={() => {}}
      />
    )

    await waitFor(() => {
      expect(screen.getByTestId('ml-copilot-efforts-button')).toHaveTextContent(
        'Deep'
      )
    })

    fireEvent.change(screen.getByTestId('ml-ephant-conversation-input'), {
      target: { value: 'Generate a cube' },
    })
    fireEvent.click(screen.getByTestId('ml-ephant-conversation-input-button'))

    expect(handleProcess).toHaveBeenCalledWith('Generate a cube', 'deep', [])
  })

  test('does not render unknown response types', () => {
    const unknownResponseText = 'this should never be visible'

    const conversation: Conversation = {
      exchanges: [
        {
          request: {
            type: 'user',
            content: 'Render a torus',
          },
          responses: [
            {
              unexpected_response: {
                detail: unknownResponseText,
              },
            } as any, // we must do this because it's a type that doesn't exist.
          ],
          deltasAggregated: '',
        },
      ],
    }

    render(
      <ZookeeperConversation
        isLoading={false}
        conversation={conversation}
        onProcess={vi.fn()}
        onReconnect={() => {}}
        onCancel={() => {}}
        needsReconnect={false}
        disabled={false}
        hasPromptCompleted={true}
        contexts={[]}
        isProcessing={false}
        queue={[]}
        onRemoveFromQueue={() => {}}
        onSteer={() => {}}
      />
    )

    const responseBubble = screen.getByTestId('ml-response-chat-bubble')

    expect(
      within(responseBubble).queryByText(unknownResponseText)
    ).not.toBeInTheDocument()
    expect(
      screen.getByTestId('ml-response-chat-bubble-thinking')
    ).toBeInTheDocument()
  })

  test.each([
    'Manual edits detected since the last Zookeeper state.',
    'Temporary connection issue. Retrying automatically…',
  ])(
    'keeps reasoning expanded for non-terminal info notices: %s',
    async (infoText) => {
      const conversation: Conversation = {
        exchanges: [
          {
            request: {
              type: 'user',
              content: 'Render a bracket',
            },
            responses: [
              {
                reasoning: {
                  type: 'text',
                  content: 'Checking the model stream...',
                },
              },
              {
                info: {
                  text: infoText,
                },
              },
            ],
            deltasAggregated: '',
          },
        ],
      }

      render(
        <ZookeeperConversation
          isLoading={false}
          conversation={conversation}
          onProcess={vi.fn()}
          onReconnect={() => {}}
          onCancel={() => {}}
          needsReconnect={false}
          disabled={false}
          hasPromptCompleted={false}
          contexts={[]}
          isProcessing={true}
          queue={[]}
          onRemoveFromQueue={() => {}}
          onSteer={() => {}}
        />
      )

      if (infoText === 'Temporary connection issue. Retrying automatically…') {
        expect(
          screen.getByTestId('ml-response-retry-status')
        ).toHaveTextContent(infoText)
      } else {
        expect(screen.queryByText(infoText)).not.toBeInTheDocument()
      }
      expect(
        screen.queryByTestId('ml-response-info-chat-bubble')
      ).not.toBeInTheDocument()
      expect(
        screen.getByTestId('ml-response-chat-bubble-thinking')
      ).toBeInTheDocument()

      await waitFor(() => {
        expect(
          screen.getByTestId('ml-response-thinking-view')
        ).toBeInTheDocument()
      })
      expect(screen.getByText('Collapse')).toBeInTheDocument()
      expect(screen.queryByText('See reasoning')).not.toBeInTheDocument()
    }
  )

  test('preserves active reasoning time when its exchange remounts', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-15T12:20:00.000Z'))

    const renderExchange = () =>
      render(
        <ExchangeCard
          request={{ type: 'user', content: 'Render an assembly' }}
          responses={[
            { reasoning: { type: 'text', content: 'Checking constraints' } },
          ]}
          deltasAggregated=""
          startedAt={new Date('2026-07-15T12:00:00.000Z')}
          isLastResponse={true}
        />
      )

    try {
      const { unmount } = renderExchange()
      expect(screen.getByText('Reasoned for 20 minutes')).toBeInTheDocument()
      unmount()

      vi.setSystemTime(new Date('2026-07-15T12:21:00.000Z'))
      renderExchange()
      expect(screen.getByText('Reasoned for 21 minutes')).toBeInTheDocument()
    } finally {
      vi.clearAllTimers()
      vi.useRealTimers()
    }
  })

  test('keeps activity toggles pinned only when already at the bottom', () => {
    render(
      <ZookeeperConversation
        isLoading={false}
        conversation={{
          exchanges: [
            {
              request: { type: 'user', content: 'Inspect the project' },
              responses: [
                {
                  activity: { kind: 'commentary', text: 'Checking the model.' },
                },
                { end_of_stream: { whole_response: 'Done.' } },
              ],
              deltasAggregated: 'Done.',
            },
          ],
        }}
        contexts={[]}
        onProcess={vi.fn()}
        onCancel={vi.fn()}
        onReconnect={vi.fn()}
        needsReconnect={false}
        hasPromptCompleted
        isProcessing={false}
        queue={[]}
        onRemoveFromQueue={vi.fn()}
        onSteer={vi.fn()}
      />
    )
    const scroll = screen.getByTestId('zookeeper-conversation-scroll')
    let top = 699.5
    Object.defineProperties(scroll, {
      clientHeight: { value: 300 },
      scrollHeight: {
        get: () =>
          scroll.textContent?.includes('Hide activity') ? 1250 : 1000,
      },
      scrollTop: {
        get: () => top,
        set: (value: number) => {
          top = Math.min(value, scroll.scrollHeight - scroll.clientHeight)
        },
      },
    })

    fireEvent.click(screen.getByText('View activity'))
    expect(scroll.scrollTop).toBe(950)
    fireEvent.click(screen.getByText('Hide activity'))
    expect(scroll.scrollTop).toBe(700)

    scroll.scrollTop = 690
    fireEvent.scroll(scroll)
    fireEvent.click(screen.getByText('View activity'))
    expect(scroll.scrollTop).toBe(690)
    fireEvent.click(screen.getByText('Hide activity'))
    expect(scroll.scrollTop).toBe(690)
  })

  test('keeps the bottom visible as the prompt grows or the thread rewraps unless the reader scrolled up', ({
    onTestFinished,
  }) => {
    vi.useFakeTimers()
    let resize = () => {}
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly callback: () => void) {}
        observe(element: Element) {
          if (
            element.getAttribute('data-testid') ===
            'zookeeper-conversation-scroll'
          ) {
            resize = this.callback
          }
        }
        disconnect() {}
      }
    )
    onTestFinished(() => {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    })

    render(
      <ZookeeperConversation
        isLoading={false}
        conversation={{
          exchanges: [
            {
              request: { type: 'user', content: 'Inspect the project' },
              responses: [{ end_of_stream: { whole_response: 'Done.' } }],
              deltasAggregated: 'Done.',
            },
          ],
        }}
        contexts={[]}
        onProcess={vi.fn()}
        onCancel={vi.fn()}
        onReconnect={vi.fn()}
        needsReconnect={false}
        hasPromptCompleted
        isProcessing={false}
        queue={[]}
        onRemoveFromQueue={vi.fn()}
        onSteer={vi.fn()}
      />
    )
    const scroll = screen.getByTestId('zookeeper-conversation-scroll')
    let height = 300
    let width = 360
    let contentHeight = 1000
    let top = 700
    Object.defineProperties(scroll, {
      scrollHeight: { get: () => contentHeight },
      clientWidth: { get: () => width },
      clientHeight: { get: () => height },
      scrollTop: {
        get: () => top,
        set: (value: number) => {
          top = Math.min(value, contentHeight - height)
        },
      },
    })
    resize()
    vi.advanceTimersToNextFrame()
    height = 280
    resize()
    expect(scroll.scrollTop).toBe(700)
    vi.advanceTimersToNextFrame()
    expect(scroll.scrollTop).toBe(720)

    scroll.scrollTop = 710
    fireEvent.scroll(scroll)
    height = 260
    resize()
    vi.advanceTimersToNextFrame()
    expect(scroll.scrollTop).toBe(710)

    scroll.scrollTop = 740
    fireEvent.scroll(scroll)
    height = 240
    resize()
    vi.advanceTimersToNextFrame()
    expect(scroll.scrollTop).toBe(760)

    width = 278
    contentHeight = 1120
    resize()
    vi.advanceTimersToNextFrame()
    expect(scroll.scrollTop).toBe(880)

    scroll.scrollTop = 850
    fireEvent.scroll(scroll)
    width = 196
    contentHeight = 1300
    resize()
    vi.advanceTimersToNextFrame()
    expect(scroll.scrollTop).toBe(850)
  })

  test('eases a live turn into view and yields to manual scrolling', ({
    onTestFinished,
  }) => {
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-reduced-motion: no-preference)',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    onTestFinished(() => {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    })

    const props: ZookeeperConversationProps = {
      isLoading: false,
      onProcess: vi.fn(),
      onCancel: vi.fn(),
      onReconnect: vi.fn(),
      needsReconnect: false,
      contexts: [],
      hasPromptCompleted: false,
      isProcessing: true,
      queue: [],
      onRemoveFromQueue: vi.fn(),
      onSteer: vi.fn(),
    }
    const request = { type: 'user' as const, content: 'Inspect the project' }
    const exchange: Conversation['exchanges'][number] = {
      request,
      responses: [],
      deltasAggregated: '',
    }
    const { rerender } = render(
      <ZookeeperConversation {...props} conversation={{ exchanges: [] }} />
    )
    const scroll = screen.getByTestId('zookeeper-conversation-scroll')
    let height = 400
    Object.defineProperties(scroll, {
      clientHeight: { value: 200 },
      scrollHeight: { get: () => height },
      scrollTop: { value: 0, writable: true },
    })

    rerender(
      <ZookeeperConversation
        {...props}
        conversation={{ exchanges: [exchange] }}
      />
    )
    act(() => {
      vi.advanceTimersByTime(80)
    })
    expect(scroll.scrollTop).toBeGreaterThan(0)
    expect(scroll.scrollTop).toBeLessThan(200)
    fireEvent.scroll(scroll)

    const update = (text: string) => {
      height += 40
      exchange.responses.push({
        activity: { kind: 'commentary', text } satisfies ZookeeperActivity,
      })
      rerender(
        <ZookeeperConversation
          {...props}
          conversation={{ exchanges: [exchange] }}
        />
      )
    }
    update('Checking the model.')
    act(() => {
      vi.advanceTimersByTime(200)
    })
    expect(scroll.scrollTop).toBe(240)

    update('Checking the edges.')
    act(() => {
      vi.advanceTimersByTime(64)
    })
    fireEvent.wheel(scroll, { deltaY: -100 })
    scroll.scrollTop = 120
    fireEvent.scroll(scroll)
    act(() => {
      vi.advanceTimersByTime(200)
    })
    expect(scroll.scrollTop).toBe(120)
  })

  test('follows activity and errors until the reader scrolls away', () => {
    const activity = (payload: ZookeeperActivity) => ({ activity: payload })
    const responses = [
      activity({ kind: 'commentary', text: 'Checking the project.' }),
    ]
    const conversationProps = {
      isLoading: false,
      onProcess: vi.fn(),
      onReconnect: vi.fn(),
      onCancel: vi.fn(),
      needsReconnect: false,
      contexts: [],
      disabled: false,
      hasPromptCompleted: false,
      isProcessing: true,
      queue: [],
      onRemoveFromQueue: vi.fn(),
      onSteer: vi.fn(),
    }
    const renderConversation = (
      messages: Conversation['exchanges'][number]['responses']
    ) => (
      <ZookeeperConversation
        {...conversationProps}
        conversation={{
          exchanges: [
            {
              request: { type: 'user', content: 'Inspect the project' },
              responses: messages,
              deltasAggregated: '',
            },
          ],
        }}
      />
    )
    const { rerender } = render(renderConversation(responses))
    const scrollPane = screen.getByTestId('zookeeper-conversation-scroll')
    const scrollTo = vi.fn()
    Object.defineProperties(scrollPane, {
      scrollHeight: { configurable: true, value: 1_000 },
      clientHeight: { configurable: true, value: 200 },
      scrollTop: { configurable: true, writable: true, value: 800 },
      scrollTo: { configurable: true, value: scrollTo },
    })
    fireEvent.scroll(scrollPane)

    const started = activity({
      kind: 'tool',
      call_id: 'call-1',
      name: 'read_project_file',
      status: 'started',
    })
    rerender(renderConversation([...responses, started]))
    expect(scrollTo).toHaveBeenCalledWith({ top: 1_000, behavior: 'auto' })

    scrollPane.scrollTop = 0
    fireEvent.scroll(scrollPane)
    scrollTo.mockClear()
    rerender(
      renderConversation([
        ...responses,
        started,
        activity({
          kind: 'tool',
          call_id: 'call-1',
          name: 'read_project_file',
          status: 'completed',
        }),
      ])
    )
    expect(scrollTo).not.toHaveBeenCalled()

    scrollPane.scrollTop = 775
    fireEvent.scroll(scrollPane)
    const failure = { error: { detail: 'Request failed.' } }
    rerender(renderConversation([...responses, started, failure]))
    expect(scrollTo).not.toHaveBeenCalled()
  })

  test('hides the immediate thought when end_of_stream is followed by another response', () => {
    const finalResponse = 'Rendered.'

    const conversation: Conversation = {
      exchanges: [
        {
          request: {
            type: 'user',
            content: 'Render a bracket',
          },
          responses: [
            {
              reasoning: {
                type: 'text',
                content: 'Starting render...',
              },
            },
            {
              end_of_stream: {
                whole_response: finalResponse,
                started_at: '2026-05-18T12:00:00.000Z',
                completed_at: '2026-05-18T12:01:00.000Z',
              },
            },
            {
              reasoning: {
                type: 'text',
                content: 'Checking Constraints...',
              },
            },
          ],
          deltasAggregated: finalResponse,
        },
      ],
    }

    render(
      <ZookeeperConversation
        isLoading={false}
        conversation={conversation}
        onProcess={vi.fn()}
        onReconnect={() => {}}
        onCancel={() => {}}
        needsReconnect={false}
        disabled={false}
        hasPromptCompleted={true}
        contexts={[]}
        isProcessing={false}
        queue={[]}
        onRemoveFromQueue={() => {}}
        onSteer={() => {}}
      />
    )

    expect(screen.queryByTestId('thinking-immediate')).not.toBeInTheDocument()
    expect(screen.getByTestId('ml-response-chat-bubble')).toHaveTextContent(
      finalResponse
    )
  })

  test('renders user message additional files as attachments under the prompt', () => {
    const conversation: Conversation = {
      exchanges: [
        {
          request: {
            type: 'user',
            content: 'Use these reference files',
            additional_files: [
              {
                name: 'front-view.png',
                mimetype: 'image/png',
                data: [1, 2, 3],
              },
              {
                name: 'requirements.pdf',
                mimetype: 'application/pdf',
                data: [4, 5, 6],
              },
            ],
          },
          responses: [],
          deltasAggregated: '',
        },
      ],
    }

    render(
      <ZookeeperConversation
        isLoading={false}
        conversation={conversation}
        onProcess={vi.fn()}
        onReconnect={() => {}}
        onCancel={() => {}}
        needsReconnect={false}
        disabled={false}
        hasPromptCompleted={true}
        contexts={[]}
        isProcessing={false}
        queue={[]}
        onRemoveFromQueue={() => {}}
        onSteer={() => {}}
      />
    )

    const requestBubble = screen.getByTestId('ml-request-chat-bubble')
    const attachments = screen.getByTestId('ml-request-chat-bubble-attachments')

    expect(
      within(requestBubble).getByText('Use these reference files')
    ).toBeInTheDocument()
    expect(
      within(requestBubble).queryByText('Attachments')
    ).not.toBeInTheDocument()
    expect(within(attachments).getByText('Attachments')).toBeInTheDocument()
    expect(within(attachments).getByTitle('front-view.png')).toBeInTheDocument()
    expect(
      within(attachments).getByText('requirements.pdf')
    ).toBeInTheDocument()
    expect(within(attachments).queryByText('+ more')).not.toBeInTheDocument()
  })

  test('expands and collapses user message attachments when there are more than two', () => {
    const conversation: Conversation = {
      exchanges: [
        {
          request: {
            type: 'user',
            content: 'Use these reference files',
            additional_files: [
              {
                name: 'front-view.png',
                mimetype: 'image/png',
                data: [1, 2, 3],
              },
              {
                name: 'requirements.pdf',
                mimetype: 'application/pdf',
                data: [4, 5, 6],
              },
              {
                name: 'side-view.jpg',
                mimetype: 'image/jpeg',
                data: [7, 8, 9],
              },
            ],
          },
          responses: [],
          deltasAggregated: '',
        },
      ],
    }

    render(
      <ZookeeperConversation
        isLoading={false}
        conversation={conversation}
        onProcess={vi.fn()}
        onReconnect={() => {}}
        onCancel={() => {}}
        needsReconnect={false}
        disabled={false}
        hasPromptCompleted={true}
        contexts={[]}
        isProcessing={false}
        queue={[]}
        onRemoveFromQueue={() => {}}
        onSteer={() => {}}
      />
    )

    const attachments = screen.getByTestId('ml-request-chat-bubble-attachments')

    expect(within(attachments).getByTitle('front-view.png')).toBeInTheDocument()
    expect(
      within(attachments).getByText('requirements.pdf')
    ).toBeInTheDocument()
    expect(
      within(attachments).queryByTitle('side-view.jpg')
    ).not.toBeInTheDocument()

    fireEvent.click(within(attachments).getByText('+ more'))

    expect(within(attachments).getByTitle('side-view.jpg')).toBeInTheDocument()
    expect(within(attachments).getByText('- collapse')).toBeInTheDocument()

    fireEvent.click(within(attachments).getByText('- collapse'))

    expect(
      within(attachments).queryByTitle('side-view.jpg')
    ).not.toBeInTheDocument()
    expect(within(attachments).getByText('+ more')).toBeInTheDocument()
  })

  test('hides the welcome message on the first request and restores it for a new chat', () => {
    const props: ZookeeperConversationProps = {
      isLoading: false,
      conversation: { exchanges: [] },
      welcomeMessage: <div>Welcome content</div>,
      onProcess: vi.fn(),
      onReconnect: vi.fn(),
      onCancel: vi.fn(),
      needsReconnect: false,
      hasPromptCompleted: true,
      contexts: [],
      isProcessing: false,
      queue: [],
      onRemoveFromQueue: vi.fn(),
      onSteer: vi.fn(),
    }
    const { rerender } = render(<ZookeeperConversation {...props} />)
    expect(screen.getByText('Welcome content')).toBeInTheDocument()

    rerender(
      <ZookeeperConversation
        {...props}
        isProcessing
        hasPromptCompleted={false}
        conversation={{
          exchanges: [
            {
              request: { type: 'user', content: 'Render a bracket' },
              responses: [],
              deltasAggregated: '',
            },
          ],
        }}
      />
    )
    expect(screen.getByText('Render a bracket')).toBeInTheDocument()
    expect(
      screen.queryByTestId('ml-ephant-conversation-welcome-section')
    ).not.toBeInTheDocument()

    rerender(<ZookeeperConversation {...props} />)
    expect(screen.getByText('Welcome content')).toBeInTheDocument()
    expect(screen.queryByText('Render a bracket')).not.toBeInTheDocument()
  })

  test('keeps the welcome message hidden when opening an existing conversation', () => {
    render(
      <ZookeeperConversation
        isLoading={false}
        conversation={{
          exchanges: [
            {
              request: {
                type: 'user',
                content: 'Render a bracket',
              },
              responses: [
                {
                  end_of_stream: {
                    whole_response: 'Rendered.',
                  },
                },
              ],
              deltasAggregated: 'Rendered.',
            },
          ],
        }}
        welcomeMessage={
          <div data-testid="custom-welcome-message">Welcome content</div>
        }
        onProcess={vi.fn()}
        onReconnect={() => {}}
        onCancel={() => {}}
        needsReconnect={false}
        disabled={false}
        hasPromptCompleted={true}
        contexts={[]}
        isProcessing={false}
        queue={[]}
        onRemoveFromQueue={() => {}}
        onSteer={() => {}}
      />
    )

    expect(screen.getByTestId('ml-request-chat-bubble')).toBeInTheDocument()
    expect(
      screen.queryByTestId('custom-welcome-message')
    ).not.toBeInTheDocument()
  })

  test('renders the Makeathon announcement in the Zookeeper pane', () => {
    render(
      <ZookeeperConversation
        isLoading={false}
        conversation={{ exchanges: [] }}
        onProcess={vi.fn()}
        onReconnect={() => {}}
        onCancel={() => {}}
        needsReconnect={false}
        disabled={false}
        hasPromptCompleted={true}
        contexts={[]}
        isProcessing={false}
        queue={[]}
        onRemoveFromQueue={() => {}}
        onSteer={() => {}}
        showMakeathonAnnouncement={true}
      />
    )

    const announcement = screen.getByTestId('zookeeper-makeathon-announcement')
    const overlay = screen.getByTestId(
      'zookeeper-makeathon-announcement-overlay'
    )

    expect(announcement).toBeVisible()
    expect(overlay).toBeVisible()
    expect(
      within(announcement).getByRole('link', { name: 'Register now' })
    ).toHaveAttribute('href', withSiteBaseURL('/makeathon'))
  })

  test('does not render the Makeathon announcement when hidden', () => {
    render(
      <ZookeeperConversation
        isLoading={false}
        conversation={{ exchanges: [] }}
        onProcess={vi.fn()}
        onReconnect={() => {}}
        onCancel={() => {}}
        needsReconnect={false}
        disabled={false}
        hasPromptCompleted={true}
        contexts={[]}
        isProcessing={false}
        queue={[]}
        onRemoveFromQueue={() => {}}
        onSteer={() => {}}
        showMakeathonAnnouncement={false}
      />
    )

    expect(
      screen.queryByTestId('zookeeper-makeathon-announcement')
    ).not.toBeInTheDocument()
  })

  test('dismisses the Makeathon announcement and persists the choice', () => {
    render(
      <ZookeeperConversation
        isLoading={false}
        conversation={{ exchanges: [] }}
        onProcess={vi.fn()}
        onReconnect={() => {}}
        onCancel={() => {}}
        needsReconnect={false}
        disabled={false}
        hasPromptCompleted={true}
        contexts={[]}
        isProcessing={false}
        queue={[]}
        onRemoveFromQueue={() => {}}
        onSteer={() => {}}
        showMakeathonAnnouncement={true}
      />
    )

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Dismiss Makeathon announcement',
      })
    )

    expect(
      screen.queryByTestId('zookeeper-makeathon-announcement')
    ).not.toBeInTheDocument()
    expect(
      window.localStorage.getItem(MAKEATHON_ANNOUNCEMENT_DISMISSED_STORAGE_KEY)
    ).toBe('true')
  })

  test('does not render the Makeathon announcement after persisted dismissal', () => {
    window.localStorage.setItem(
      MAKEATHON_ANNOUNCEMENT_DISMISSED_STORAGE_KEY,
      'true'
    )

    render(
      <ZookeeperConversation
        isLoading={false}
        conversation={{ exchanges: [] }}
        onProcess={vi.fn()}
        onReconnect={() => {}}
        onCancel={() => {}}
        needsReconnect={false}
        disabled={false}
        hasPromptCompleted={true}
        contexts={[]}
        isProcessing={false}
        queue={[]}
        onRemoveFromQueue={() => {}}
        onSteer={() => {}}
        showMakeathonAnnouncement={true}
      />
    )

    expect(
      screen.queryByTestId('zookeeper-makeathon-announcement')
    ).not.toBeInTheDocument()
  })

  describe('file attachments', () => {
    const createMockFile = (
      name: string,
      type: string,
      size: number = 1024
    ): File => {
      const content = new Array(size).fill('a').join('')
      return new File([content], name, { type })
    }

    const renderConversation = (handleProcess = vi.fn(), disabled = false) => {
      return render(
        <>
          <ZookeeperConversation
            isLoading={false}
            conversation={{ exchanges: [] }}
            onProcess={handleProcess}
            onReconnect={() => {}}
            onCancel={() => {}}
            needsReconnect={false}
            disabled={disabled}
            hasPromptCompleted={true}
            contexts={[]}
            isProcessing={false}
            queue={[]}
            onRemoveFromQueue={() => {}}
            onSteer={() => {}}
          />
          <TestEngineSceneStreamLayers />
        </>
      )
    }

    beforeEach(() => {
      vi.clearAllMocks()
      captureViewportScreenshot.mockReturnValue(
        'data:image/png;base64,aGVsbG8='
      )
    })

    afterEach(() => {
      vi.clearAllMocks()
    })

    test('displays attachment button', () => {
      renderConversation()
      expect(
        screen.getByTestId('ml-ephant-attachments-button')
      ).toBeInTheDocument()
    })

    test('displays screenshot annotation button', () => {
      renderConversation()
      const zoodleButton = screen.getByTestId(
        'ml-ephant-annotate-screenshot-button'
      )
      expect(zoodleButton).toBeInTheDocument()
      expect(zoodleButton).toHaveAttribute('aria-pressed', 'false')
      expect(screen.getByText('Zoodle')).toBeInTheDocument()
    })
    test('marks screenshot annotation button active and cancels on second click', async () => {
      renderConversation()

      const zoodleButton = screen.getByTestId(
        'ml-ephant-annotate-screenshot-button'
      )

      fireEvent.click(zoodleButton)

      expect(zoodleButton).toHaveAttribute('aria-pressed', 'true')
      expect(
        await screen.findByTestId('viewport-annotation-overlay')
      ).toBeInTheDocument()

      fireEvent.click(zoodleButton)

      expect(zoodleButton).toHaveAttribute('aria-pressed', 'false')
      await waitFor(() =>
        expect(
          screen.queryByTestId('viewport-annotation-overlay')
        ).not.toBeInTheDocument()
      )
    })

    const mockZoodleImage = () => {
      class MockImage {
        onload: (() => void) | null = null
        onerror: (() => void) | null = null
        complete = true
        naturalWidth = 16
        naturalHeight = 16
        width = 16
        height = 16

        set src(_value: string) {
          queueMicrotask(() => this.onload?.())
        }
      }

      vi.spyOn(
        CanvasRenderingContext2D.prototype,
        'drawImage'
      ).mockImplementation(() => {})
      vi.stubGlobal('Image', MockImage)
    }

    test('uses the last active Modeling pane for the camera without changing the Zoodle picker', async () => {
      const [first, second] = ['1', '2'].map((id) => ({
        id,
        label: 'Modeling pane ' + id,
        target: document.createElement('div'),
        capture: vi.fn(() => 'data:image/png;base64,aGVsbG8='),
      }))
      const { update } = renderComposer([], {
        composer: {
          autoFocus: false,
          previewCapture: first,
          zoodleViewports: [first, second],
        },
      })
      const camera = screen.getByRole('button', {
        name: 'Capture viewport screenshot',
      })
      fireEvent.pointerDown(second.target)
      fireEvent.click(camera)
      expect(second.capture).toHaveBeenCalledOnce()
      expect(first.capture).not.toHaveBeenCalled()
      fireEvent.focusIn(first.target)
      fireEvent.click(camera)
      expect(first.capture).toHaveBeenCalledOnce()
      fireEvent.pointerDown(second.target)
      update({
        composer: {
          autoFocus: false,
          previewCapture: first,
          zoodleViewports: [first],
        },
      })
      fireEvent.click(camera)
      expect(first.capture).toHaveBeenCalledTimes(2)
      update({
        composer: {
          autoFocus: false,
          previewCapture: first,
          zoodleViewports: [first, second],
        },
      })
      fireEvent.click(camera)
      expect(first.capture).toHaveBeenCalledTimes(3)
      fireEvent.click(screen.getByRole('button', { name: 'Zoodle' }))
      expect(
        await screen.findByRole('button', { name: 'Annotate Modeling pane 2' })
      ).toBeTruthy()
      expect(second.capture).toHaveBeenCalledOnce()
      expect(captureViewportScreenshot).not.toHaveBeenCalled()
    })

    test('Design annotates the mounted Modeling viewport', () => {
      const target = document.createElement('div')
      const capture = vi.fn(() => 'data:image/png;base64,aGVsbG8=')
      renderComposer([], {
        composer: {
          autoFocus: false,
          previewCapture: { target, capture },
        },
      })

      fireEvent.click(screen.getByRole('button', { name: 'Zoodle' }))

      expect(capture).toHaveBeenCalledOnce()
      expect(
        within(target).getByTestId('viewport-annotation-overlay')
      ).toBeTruthy()
      expect(captureViewportScreenshot).not.toHaveBeenCalled()
    })

    test('Home cancels only its own annotation when the preview changes', async () => {
      const registry = bootMockState.registry!
      const release = await activateZoodleRuntimeExtension(registry, {
        imageDataUrl: 'engine',
        captureImageRef: null,
        onCancel: vi.fn(),
        onAttach: vi.fn(),
      })
      const layers = registry.get(engineSceneStreamLayersFacet)
      const target = document.createElement('div')
      const capture = vi.fn(() => 'data:image/png;base64,aGVsbG8=')
      const composer = {
        home: true,
        autoFocus: false,
        previewCapture: { target, capture },
      }
      const { update } = renderComposer([], { composer })
      const button = screen.getByRole('button', { name: 'Zoodle' })
      fireEvent.click(button)
      expect(
        within(target).getByTestId('viewport-annotation-overlay')
      ).toBeTruthy()
      fireEvent.click(button)
      fireEvent.click(button)
      update({
        composer: { ...composer, previewCapture: { target, capture: vi.fn() } },
      })
      await waitFor(() =>
        expect(button).toHaveAttribute('aria-pressed', 'false')
      )
      expect(target.childElementCount).toBe(0)
      expect(registry.get(engineSceneStreamLayersFacet)).toEqual(layers)
      expect(captureViewportScreenshot).not.toHaveBeenCalled()
      await release()
    })

    test('Home attaches the annotated preview to the originating draft', async () => {
      mockZoodleImage()
      const target = document.createElement('div')
      document.body.append(target)
      try {
        const capture = vi.fn(() => 'data:image/png;base64,aGVsbG8=')
        const composer = {
          home: true,
          autoFocus: false,
          previewCapture: { target, capture },
        }
        const { prompt, update, onProcess } = renderComposer([], {
          composer,
          draftKey: 'first',
        })
        fireEvent.change(prompt, { target: { value: 'First' } })
        fireEvent.click(screen.getByRole('button', { name: 'Zoodle' }))
        const attach = await within(target).findByRole('button', {
          name: 'Attach to chat',
        })
        await waitFor(() => expect(attach).toBeEnabled())
        fireEvent.click(attach)
        expect(capture).toHaveBeenCalledOnce()
        expect(
          screen.getByRole('img', { name: 'Attachment preview' })
        ).toBeVisible()
        update({ draftKey: 'second' })
        expect(
          screen.queryByRole('img', { name: 'Attachment preview' })
        ).toBeNull()
        update({ draftKey: 'first' })
        fireEvent.keyDown(
          screen.getByRole('textbox', { name: 'Ask Zookeeper' }),
          { key: 'Enter' }
        )
        expect(onProcess.mock.calls[0][2][0].name).toMatch(
          /^annotated-viewport-screenshot-/
        )
      } finally {
        target.remove()
        vi.unstubAllGlobals()
      }
    })

    test('stages multiple Zoodles with Attach to chat', async () => {
      const handleProcess = vi.fn()
      mockZoodleImage()
      try {
        renderConversation(handleProcess)

        fireEvent.click(
          screen.getByTestId('ml-ephant-annotate-screenshot-button')
        )

        expect(
          await screen.findByTestId('viewport-annotation-overlay')
        ).toBeInTheDocument()
        expect(
          screen.getByTestId('viewport-annotation-tool-drawOrange')
        ).toHaveAttribute('aria-pressed', 'true')
        expect(
          screen.getByTestId('viewport-annotation-brush-size-slider')
        ).toHaveValue(String(ZOODLE_BRUSH_SIZE_DEFAULT_PX))
        expect(
          screen.getByTestId('viewport-annotation-brush-size-dot')
        ).toHaveStyle({
          width: `${ZOODLE_BRUSH_SIZE_DEFAULT_PX}px`,
          height: `${ZOODLE_BRUSH_SIZE_DEFAULT_PX}px`,
        })

        fireEvent.change(
          screen.getByTestId('viewport-annotation-brush-size-slider'),
          {
            target: { value: '6' },
          }
        )

        expect(
          screen.getByTestId('viewport-annotation-brush-size-slider')
        ).toHaveValue('6')
        expect(
          screen.getByTestId('viewport-annotation-brush-size-dot')
        ).toHaveStyle({ width: '6px', height: '6px' })

        fireEvent.click(screen.getByTestId('viewport-annotation-tool-erase'))

        expect(
          screen.getByTestId('viewport-annotation-tool-erase')
        ).toHaveAttribute('aria-pressed', 'true')

        const attachButton = screen.getByRole('button', {
          name: 'Attach to chat',
        })
        await waitFor(() => expect(attachButton).toBeEnabled())
        fireEvent.click(attachButton)

        expect(
          await screen.findByRole('img', { name: 'Attachment preview' })
        ).toBeInTheDocument()
        await waitFor(() => expect(attachButton).not.toBeInTheDocument())
        fireEvent.click(screen.getByRole('button', { name: 'Zoodle' }))
        const secondAttachButton = await screen.findByRole('button', {
          name: 'Attach to chat',
        })
        await waitFor(() => expect(secondAttachButton).toBeEnabled())
        fireEvent.click(secondAttachButton)
        expect(handleProcess).not.toHaveBeenCalled()
        expect(
          screen.getAllByRole('img', { name: 'Attachment preview' })
        ).toHaveLength(2)

        fireEvent.click(
          screen.getByTestId('ml-ephant-conversation-input-button')
        )
        const files: File[] = handleProcess.mock.calls[0][2]
        expect(files).toHaveLength(2)
        for (const file of files) {
          expect(file.name).toMatch(
            /^annotated-viewport-screenshot-[0-9a-f-]{36}\.png$/
          )
        }
        expect(files[0].name).not.toBe(files[1].name)
      } finally {
        vi.unstubAllGlobals()
      }
    })

    test.each(['marked', 'empty', 'cleared', 'erased'] as const)(
      'submits chat with an open Zoodle that is %s',
      async (drawing) => {
        const handleProcess = vi.fn()
        mockZoodleImage()
        try {
          renderConversation(handleProcess)
          const zoodleButton = screen.getByRole('button', { name: 'Zoodle' })
          fireEvent.click(zoodleButton)
          const attachButton = await screen.findByRole('button', {
            name: 'Attach to chat',
          })
          await waitFor(() => expect(attachButton).toBeEnabled())

          if (drawing !== 'empty') {
            const canvas = screen.getByTestId<HTMLCanvasElement>(
              'viewport-annotation-canvas'
            )
            const context = canvas.getContext('2d')
            if (!context) throw new Error('Expected Zoodle canvas context')
            fireEvent.pointerDown(canvas, { button: 0, pointerId: 1 })
            fireEvent.pointerMove(canvas, { clientX: 3, clientY: 3 })

            const pixels = new ImageData(16, 16)
            if (drawing !== 'erased') pixels.data[3] = 1
            vi.spyOn(context, 'getImageData').mockReturnValue(pixels)

            if (drawing === 'cleared') {
              fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
            } else if (drawing === 'erased') {
              fireEvent.click(screen.getByRole('button', { name: 'Erase' }))
              fireEvent.pointerMove(canvas, { clientX: 0, clientY: 0 })
            }
          }

          const input = screen.getByTestId('ml-ephant-conversation-input')
          fireEvent.change(input, { target: { value: 'Make this part' } })
          if (drawing === 'marked') {
            fireEvent.click(
              screen.getByRole('button', {
                name: 'Capture viewport screenshot',
              })
            )
            fireEvent.click(
              screen.getByTestId('ml-ephant-conversation-input-button')
            )
          } else {
            fireEvent.keyDown(input, { key: 'Enter' })
          }

          expect(handleProcess).toHaveBeenCalledExactlyOnceWith(
            'Make this part',
            undefined,
            drawing === 'marked'
              ? [
                  expect.objectContaining({
                    name: expect.stringMatching(/^viewport-screenshot-/),
                  }),
                  expect.objectContaining({
                    name: expect.stringMatching(
                      /^annotated-viewport-screenshot-[0-9a-f-]{36}\.png$/
                    ),
                    type: 'image/png',
                  }),
                ]
              : []
          )
          if (drawing === 'marked') {
            await waitFor(() => expect(attachButton).not.toBeInTheDocument())
          } else {
            expect(zoodleButton).toHaveAttribute('aria-pressed', 'true')
            expect(attachButton).toBeEnabled()
          }
        } finally {
          vi.unstubAllGlobals()
        }
      }
    )

    test('shows attached files when files are added via drag and drop', async () => {
      renderConversation()

      // The drop container is the div that wraps the textarea
      const dropContainer = screen
        .getByTestId('ml-ephant-conversation-input')
        .closest('div')!

      const pngFile = createMockFile('test-image.png', 'image/png')

      fireEvent.dragEnter(dropContainer, {
        dataTransfer: { types: ['Files'] },
      })
      fireEvent.drop(dropContainer, {
        dataTransfer: {
          files: [pngFile],
          types: ['Files'],
        },
      })

      expect(
        await screen.findByRole('img', { name: 'Attachment preview' })
      ).toBeInTheDocument()
    })

    test('shows attached files when files are pasted', async () => {
      renderConversation()

      const textarea = screen.getByTestId('ml-ephant-conversation-input')
      const pdfFile = createMockFile('document.pdf', 'application/pdf')

      const pasteEvent = {
        preventDefault: vi.fn(),
        clipboardData: {
          files: [pdfFile],
        },
      }

      fireEvent.paste(textarea, pasteEvent)

      expect(await screen.findByText('document.pdf')).toBeInTheDocument()
    })

    test('gives pasted images unique names across prompts without changing their contents', async () => {
      const handleProcess = vi.fn()
      renderConversation(handleProcess)
      const textarea = screen.getByTestId('ml-ephant-conversation-input')
      const file = createMockFile('reference.png', 'image/png', 100)

      for (let i = 0; i < 2; i++) {
        fireEvent.paste(textarea, { clipboardData: { files: [file] } })
        fireEvent.click(
          screen.getByTestId('ml-ephant-conversation-input-button')
        )
      }

      const first: File = handleProcess.mock.calls[0][2][0]
      const second: File = handleProcess.mock.calls[1][2][0]
      expect(first.name).toMatch(/^image-[0-9a-f-]{36}\.png$/)
      expect(first.name).not.toBe(second.name)
      expect(first.type).toBe(file.type)
      expect(await first.text()).toBe(await file.text())
    })

    test('gives viewport screenshots unique names across prompts', () => {
      const handleProcess = vi.fn()
      renderConversation(handleProcess)

      for (let i = 0; i < 2; i++) {
        fireEvent.click(
          screen.getByRole('button', { name: 'Capture viewport screenshot' })
        )
        fireEvent.click(
          screen.getByTestId('ml-ephant-conversation-input-button')
        )
      }

      const first: File = handleProcess.mock.calls[0][2][0]
      const second: File = handleProcess.mock.calls[1][2][0]
      expect(first.name).toMatch(/^viewport-screenshot-[0-9a-f-]{36}\.png$/)
      expect(first.name).not.toBe(second.name)
    })

    test('allows native text paste at the 5,000-character limit', () => {
      renderConversation()

      const defaultAllowed = fireEvent.paste(
        screen.getByTestId('ml-ephant-conversation-input'),
        {
          clipboardData: {
            files: [],
            getData: () => 'a'.repeat(5000),
          },
        }
      )

      expect(defaultAllowed).toBe(true)
      expect(
        screen.queryByRole('button', { name: /^Remove pasted-text-/ })
      ).not.toBeInTheDocument()
    })

    test('sends a paste over the limit as an attachment alongside the existing prompt', async () => {
      const handleProcess = vi.fn()
      renderConversation(handleProcess)
      const textarea = screen.getByTestId('ml-ephant-conversation-input')
      const prompt = 'Use these requirements.'
      const text = 'first line\r\nsecond line\n'.padEnd(5001, 'a')
      fireEvent.change(textarea, { target: { value: prompt } })

      const defaultAllowed = fireEvent.paste(textarea, {
        clipboardData: { files: [], getData: () => text },
      })

      expect(defaultAllowed).toBe(false)
      expect(textarea).toHaveValue(prompt)
      const preview = await screen.findByText(/^first line second line /)
      expect(preview.textContent.length).toBeLessThan(256)

      fireEvent.click(screen.getByTestId('ml-ephant-conversation-input-button'))

      expect(handleProcess).toHaveBeenCalledWith(prompt, undefined, [
        expect.any(File),
      ])
      const file: File = handleProcess.mock.calls[0][2][0]
      expect(file.name).toMatch(/^pasted-text-[0-9a-f-]{36}\.txt$/)
      expect(file.type).toBe('text/plain')
      expect(await file.text()).toBe(text)
    })

    test('gives large pastes unique filenames across submissions and allows an empty prompt', () => {
      const handleProcess = vi.fn()
      renderConversation(handleProcess)
      const textarea = screen.getByTestId('ml-ephant-conversation-input')
      for (const text of ['a'.repeat(5001), 'b'.repeat(5001)]) {
        fireEvent.paste(textarea, {
          clipboardData: { files: [], getData: () => text },
        })
        fireEvent.click(
          screen.getByTestId('ml-ephant-conversation-input-button')
        )
      }

      expect(handleProcess).toHaveBeenCalledTimes(2)
      const firstFile: File = handleProcess.mock.calls[0][2][0]
      const secondFile: File = handleProcess.mock.calls[1][2][0]
      expect(firstFile.name).not.toBe(secondFile.name)
    })

    test('previews a composer attachment without sending it', async () => {
      const handleProcess = vi.fn()
      renderConversation(handleProcess)
      const textarea = screen.getByTestId('ml-ephant-conversation-input')
      const text = 'Reference '.padEnd(10_001, 'a')
      fireEvent.paste(textarea, {
        clipboardData: { files: [], getData: () => text },
      })

      fireEvent.click(await screen.findByText(/^Reference /))
      const dialog = screen.getByRole('dialog', { name: 'Text preview' })
      await within(dialog).findByText(text)
      expect(handleProcess).not.toHaveBeenCalled()
      fireEvent.click(
        within(dialog).getByRole('button', { name: 'Close preview' })
      )
      expect(screen.getByText(/^Reference /)).toBeInTheDocument()
    })

    test('allows removing attached files', async () => {
      renderConversation()

      const dropContainer = screen
        .getByTestId('ml-ephant-conversation-input')
        .closest('div')!

      const pngFile = createMockFile('removable.png', 'image/png')

      fireEvent.drop(dropContainer, {
        dataTransfer: {
          files: [pngFile],
          types: ['Files'],
        },
      })

      expect(
        await screen.findByRole('img', { name: 'Attachment preview' })
      ).toBeInTheDocument()

      const removeButton = screen.getByRole('button', {
        name: 'Remove image 1',
      })
      fireEvent.click(removeButton)

      expect(
        screen.queryByRole('img', { name: 'Attachment preview' })
      ).not.toBeInTheDocument()
    })

    test.each([
      { activation: 'keyboard', detail: 0 },
      { activation: 'pointer', detail: 1 },
    ])(
      'restores prompt focus only for keyboard removal ($activation)',
      async ({ detail }) => {
        const onProcess = vi.fn()
        renderConversation(onProcess)
        const prompt = screen.getByTestId<HTMLTextAreaElement>(
          'ml-ephant-conversation-input'
        )
        fireEvent.change(prompt, { target: { value: 'Set the width here' } })
        prompt.setSelectionRange(14, 18)
        fireEvent.paste(prompt, {
          clipboardData: { files: [createMockFile('width.txt', 'text/plain')] },
        })

        const remove = await screen.findByRole('button', {
          name: 'Remove width.txt',
        })
        remove.focus()
        fireEvent.click(remove, { detail })

        expect(remove).not.toBeInTheDocument()
        if (detail === 0) expect(prompt).toHaveFocus()
        else expect(prompt).not.toHaveFocus()
        expect(prompt).toHaveValue('Set the width here')
        expect([prompt.selectionStart, prompt.selectionEnd]).toEqual([14, 18])
        expect(onProcess).not.toHaveBeenCalled()
      }
    )

    test('sends dropped and picked attachments with their original filenames', async () => {
      const handleProcess = vi.fn()
      const { container } = renderConversation(handleProcess)

      const dropContainer = screen
        .getByTestId('ml-ephant-conversation-input')
        .closest('div')!
      const textarea = screen.getByTestId('ml-ephant-conversation-input')

      const imageFile = createMockFile('attachment.png', 'image/png')
      const pickedFile = createMockFile('picked.png', 'image/png')

      fireEvent.drop(dropContainer, {
        dataTransfer: {
          files: [imageFile],
          types: ['Files'],
        },
      })
      fireEvent.change(container.querySelector('input[type="file"]')!, {
        target: { files: [pickedFile] },
      })

      expect(
        await screen.findAllByRole('img', { name: 'Attachment preview' })
      ).toHaveLength(2)

      fireEvent.input(textarea, { target: { textContent: 'Test prompt' } })
      fireEvent.click(screen.getByTestId('ml-ephant-conversation-input-button'))

      expect(handleProcess).toHaveBeenCalledWith('Test prompt', undefined, [
        expect.objectContaining({ name: imageFile.name }),
        expect.objectContaining({ name: pickedFile.name }),
      ])
    })

    test('clears attachments after submit', async () => {
      const handleProcess = vi.fn()
      renderConversation(handleProcess)

      const dropContainer = screen
        .getByTestId('ml-ephant-conversation-input')
        .closest('div')!
      const textarea = screen.getByTestId('ml-ephant-conversation-input')

      const imageFile = createMockFile('will-clear.png', 'image/png')

      fireEvent.drop(dropContainer, {
        dataTransfer: {
          files: [imageFile],
          types: ['Files'],
        },
      })

      expect(
        await screen.findByRole('img', { name: 'Attachment preview' })
      ).toBeInTheDocument()

      fireEvent.input(textarea, { target: { textContent: 'Test prompt' } })
      fireEvent.click(screen.getByTestId('ml-ephant-conversation-input-button'))

      expect(
        screen.queryByRole('img', { name: 'Attachment preview' })
      ).not.toBeInTheDocument()
    })

    test('does not accept files when disabled', () => {
      renderConversation(vi.fn(), true)

      const dropContainer = screen
        .getByTestId('ml-ephant-conversation-input')
        .closest('div')!

      const pngFile = createMockFile('disabled-test.png', 'image/png')

      fireEvent.drop(dropContainer, {
        dataTransfer: {
          files: [pngFile],
          types: ['Files'],
        },
      })

      expect(
        screen.queryByRole('img', { name: 'Attachment preview' })
      ).not.toBeInTheDocument()
    })

    test('does not accept paste when disabled', () => {
      renderConversation(vi.fn(), true)

      const textarea = screen.getByTestId('ml-ephant-conversation-input')
      const pngFile = createMockFile('disabled-paste.png', 'image/png')

      fireEvent.paste(textarea, {
        preventDefault: vi.fn(),
        clipboardData: {
          files: [pngFile],
        },
      })

      expect(
        screen.queryByRole('img', { name: 'Attachment preview' })
      ).not.toBeInTheDocument()
    })

    test('deduplicates files with same name and size', async () => {
      renderConversation()

      const dropContainer = screen
        .getByTestId('ml-ephant-conversation-input')
        .closest('div')!

      const file1 = createMockFile('duplicate.pdf', 'application/pdf', 100)
      const file2 = createMockFile('duplicate.pdf', 'application/pdf', 100)

      fireEvent.drop(dropContainer, {
        dataTransfer: {
          files: [file1],
          types: ['Files'],
        },
      })

      expect(await screen.findByText('duplicate.pdf')).toBeInTheDocument()

      fireEvent.drop(dropContainer, {
        dataTransfer: {
          files: [file2],
          types: ['Files'],
        },
      })

      // Should still only have one instance
      const attachments = screen.getAllByText('duplicate.pdf')
      expect(attachments).toHaveLength(1)
    })

    test('numbers duplicate dotfiles after the full name', async () => {
      renderConversation()
      const files = [1, 2].map((size) =>
        createMockFile('.notes', 'text/plain', size)
      )
      fireEvent.drop(screen.getByTestId('ml-ephant-conversation-input'), {
        dataTransfer: { files, types: ['Files'] },
      })

      expect(await screen.findByText('.notes-1')).toBeInTheDocument()
    })

    test('accepts multiple files at once', async () => {
      renderConversation()

      const dropContainer = screen
        .getByTestId('ml-ephant-conversation-input')
        .closest('div')!

      const pngFile = createMockFile('image.png', 'image/png')
      const pdfFile = createMockFile('doc.pdf', 'application/pdf')
      const dxfFile = createMockFile('drawing.dxf', 'application/dxf')
      const jsFile = createMockFile('script.js', 'text/javascript')

      fireEvent.drop(dropContainer, {
        dataTransfer: {
          files: [pngFile, pdfFile, dxfFile, jsFile],
          types: ['Files'],
        },
      })

      expect(
        await screen.findByRole('img', { name: 'Attachment preview' })
      ).toBeInTheDocument()
      expect(screen.getByText('doc.pdf')).toBeInTheDocument()
      expect(screen.getByText('drawing.dxf')).toBeInTheDocument()
      expect(screen.getByText('script.js')).toBeInTheDocument()
    })
  })
})
