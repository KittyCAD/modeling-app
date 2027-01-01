import { selectionEntry } from '@src/lib/navigation/selection'
import { inSettings, readSettingsSection } from '@src/lib/settings/navigation'
import {
  createProjectResultReceiver,
  saveResultsCommand,
} from '@src/lib/zookeeper/projectResults'
import type { ProjectSessionService } from '@src/lib/projectSession/next/contract'
import { proactiveWorkspaceChanges } from '@src/lib/zookeeper/workspacePreferences'
import {
  computed,
  effect,
  signal,
  type ReadonlySignal,
} from '@preact/signals-core'
import { confirmInstructionChange } from '@src/lib/zookeeper/components/ConfirmInstructionChange'
import { isRecord } from '@src/lib/utils'
import type { ApplicationInputs } from '@src/lib/zookeeper/registry/applicationInputs'
import type { ProjectClientCommands } from '@src/lib/zookeeper/registry/contract'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import {
  SKETCH_COMMAND_SCOPES,
  MODELING_DIALOG_FOCUSED_COMMAND_SCOPE,
  PROJECT_EXPLORER_RENAMING_COMMAND_SCOPE,
} from '@src/registry/contracts/commands'
import { leaves } from '@src/lib/workspaces/layout'
import {
  ClientCommandError,
  type ApplicationAutomation,
  type ClientCommandDefinition,
  type ClientCommandTransport,
} from '@src/lib/zookeeper/clientCommands'
import {
  applicationCommands,
  executeApplicationCommand,
} from '@src/lib/zookeeper/applicationCommands'
import {
  getApplicationInstructions,
  proposePersonalInstructions,
} from '@src/lib/zookeeper/applicationInstructions'
import type {
  createApplicationActivity,
  ActivityTurn,
} from '@src/lib/zookeeper/applicationActivity'

import {
  createSimulationConsent,
  simulationConsentCommand,
} from '@src/lib/zookeeper/simulationConsent'

type Options = Parameters<ProjectClientCommands['connect']>[0] & {
  accountId: ReadonlySignal<string | undefined>
  inputs: ApplicationInputs
  activity: ReturnType<typeof createApplicationActivity>
  projects: ProjectSessionService
  ownsOpening?: () => boolean
  files: FileOperationsRegistryService
  conversationId: () => string | undefined
  isResponding: () => boolean
  resume: () => void
}

const commands: ClientCommandDefinition[] = [
  simulationConsentCommand,
  ...applicationCommands,
  {
    id: 'application.area',
    title: 'Run an Area action',
    description:
      'Use an action listed in the current Area context, even if the compatible Area is closed. Opens the Area if necessary. Pass an optional value as described by the action. Use explicit only for a direct request.',
    input_schema: {
      type: 'object',
      properties: {
        area_id: { type: 'string' },
        action: { type: 'string' },
        value: { type: 'string' },
        intent: { type: 'string', pattern: '^(explicit|proactive)$' },
      },
      required: ['area_id', 'action', 'intent'],
      additionalProperties: false,
    },
  },
  {
    id: 'application.instructions',
    title: 'Propose personal instructions',
    description:
      'Only when asked to change future behavior. Propose the complete new personal Markdown text (not the Zoo default). In default mode provide just the addition. The user must approve the preview.',
    input_schema: {
      type: 'object',
      properties: { text: { type: 'string' } },
      required: ['text'],
      additionalProperties: false,
    },
  },
]

function activeInteraction(
  { inputs, activeGroup }: Options,
  sketchRequest = false
) {
  const palette = inputs.commandSystem()?.actor.getSnapshot()
  if (palette && !palette.matches('Closed')) return 'the command form'
  const scopes = inputs.scopes()
  if (scopes.includes(PROJECT_EXPLORER_RENAMING_COMMAND_SCOPE))
    return 'file rename'
  if (scopes.includes(MODELING_DIALOG_FOCUSED_COMMAND_SCOPE))
    return 'a modeling dialog'
  const group = activeGroup()
  const view = group && inputs.modelingView(group)
  const sketch = view?.interactions.active.peek()?.id === 'kcl.sketch'
  if (
    !(sketchRequest && sketch) &&
    (sketch || SKETCH_COMMAND_SCOPES.some((scope) => scopes.includes(scope)))
  )
    return 'the sketch tool'
  if (
    view?.interactions.busy.peek() ||
    view?.session.resource.peek()?.selection.dialogOpen.peek()
  )
    return 'a modeling tool'
  if (view?.measurement.isOpen.peek()) return 'the measurement tool'
  if (view?.physicalAnalysis.isOpen.peek()) return 'physical analysis'
  if (inputs.arrangement()?.arranging.peek()) return 'Arrange'
  if (document.activeElement?.closest('.cm-content[contenteditable=true]'))
    return 'the code editor'
}

async function waitForArea(
  isCurrent: () => boolean,
  ready: () => boolean,
  timeoutMs: number
) {
  const { promise, resolve } = Promise.withResolvers<
    'changed' | 'ready' | 'timeout'
  >()
  const stop = effect(() => {
    if (!isCurrent()) resolve('changed')
    else if (ready()) resolve('ready')
  })
  const timer = setTimeout(() => resolve('timeout'), timeoutMs)
  try {
    return await promise
  } finally {
    stop()
    clearTimeout(timer)
  }
}

export function connectApplication(
  provider: ProjectClientCommands,
  deps: Options
): ClientCommandTransport {
  const { inputs, activity, files } = deps
  const accountId = deps.accountId.peek()
  const consent = createSimulationConsent(accountId, deps.getApiToken)
  let origin = inputs.tabId()
  let preparing:
    | { request: string; conversation: string; tab: string | undefined }
    | undefined
  let conversation = ''
  const turn = signal<ActivityTurn>()
  let personal = false
  const project = deps.opening.project.peek()
  const local = !project.storage && project.metadata.readWriteAccess
  const results = signal<ReturnType<typeof createProjectResultReceiver>>()
  const sameConversation = () =>
    !!turn.value &&
    accountId === deps.accountId.value &&
    !!conversation &&
    conversation === deps.conversationId()
  const current = () =>
    sameConversation() && deps.isCurrent() && origin === inputs.tabId()
  function available() {
    return inputs.areas(deps.opening, deps.activeGroup())
  }
  function snapshot() {
    if (!current()) return undefined
    const group = deps.activeGroup()
    const layout = inputs.arrangement()?.get()
    const visible = new Set(
      layout &&
        leaves(layout)
          .filter((leaf) => !leaf.collapsed)
          .map((leaf) => leaf.areaId)
    )
    const selected = inputs.router()?.selection.peek()
    const location = selected && selectionEntry(selected)
    return {
      interaction: activeInteraction(deps),
      settingsSection:
        location && inSettings(location)
          ? readSettingsSection(location).target
          : undefined,
      areaContext: available().flatMap(({ id, zookeeper }) => {
        if (!zookeeper) return []
        const state = visible.has(id) ? zookeeper.state?.(group) : undefined
        const actions = zookeeper.actions?.map(({ id, description }) => ({
          id,
          description,
        }))
        return state || actions ? [{ areaId: id, state, actions }] : []
      }),
    }
  }
  const automation: ApplicationAutomation = {
    get commands() {
      return [
        ...commands,
        ...(local ? [saveResultsCommand] : []),
        ...inputs.lookups.value.map((item) => item.command),
      ]
    },
    conversation: () => conversation,
    proactive: () => proactiveWorkspaceChanges(accountId),
    acceptTab() {
      origin = inputs.tabId()
    },
    isCurrent: current,
    // Only the result receiver retains its in-flight request across a
    // same-account refresh. Other commands still require the original token.
    canRefreshToken: (request) =>
      !!accountId &&
      accountId === deps.accountId.peek() &&
      (!request || request.command_id === saveResultsCommand.id),
    record(action) {
      turn.peek()?.record(action)
    },
    async execute(request, next, connected, requestId) {
      const actionTurn = turn.peek()
      const { command_id: id, arguments: args } = request
      if (id === saveResultsCommand.id) {
        // A tab switch within the same project doesn't cancel a save.
        const receiver = results.peek()
        return receiver && requestId
          ? receiver.accept(
              requestId,
              args,
              () =>
                sameConversation() &&
                actionTurn === turn.value &&
                deps.isResponding(),
              connected,
              deps.isCurrent
            )
          : new ClientCommandError('No active local project for results.')
      }
      const lookup = inputs.lookups.value.find((item) => item.command.id === id)
      const isCurrent = () =>
        (!lookup || inputs.lookups.value.includes(lookup)) &&
        current() &&
        actionTurn === turn.value &&
        deps.isResponding() &&
        connected()
      if (!actionTurn || !isCurrent())
        return new ClientCommandError(
          'The originating response or tab is no longer active. Discard this action.'
        )
      if (id === simulationConsentCommand.id) {
        const receiver = results.peek()
        const response = await consent.request(requestId ?? '', args, isCurrent)
        // Most runs deliver attachments. Approval alone is not a file write.
        if (
          !(response instanceof Error) &&
          response.decision !== 'never' &&
          isCurrent() &&
          receiver === results.peek()
        )
          receiver?.approveResult()
        return response
      }
      if (args.intent === 'standing' && !personal)
        return new ClientCommandError(
          'There are no active personal instructions granting permission.'
        )
      const canRunDuringInteraction =
        id === 'application.search' || id === 'workspaces.inspect' || !!lookup
      const sketchRequest =
        id === 'application.area' &&
        args.area_id === 'kcl.modeling' &&
        args.action === 'sketchToolbar' &&
        args.intent === 'explicit'
      if (!canRunDuringInteraction) {
        const tool = activeInteraction(deps, sketchRequest)
        if (tool || actionTurn.pending.peek()) {
          if (tool && !actionTurn.pending.peek()) {
            const pausedConversation = conversation
            const pausedTab = origin
            actionTurn.pause(
              tool,
              () => {
                if (
                  !current() ||
                  actionTurn !== turn.peek() ||
                  conversation !== pausedConversation ||
                  origin !== pausedTab
                )
                  return 'The original request is no longer active.'
                const active = activeInteraction(deps)
                return active
                  ? 'Finish or cancel ' + active + ' first.'
                  : undefined
              },
              deps.resume
            )
          }
          return new ClientCommandError(
            'Paused to avoid interrupting the user. They have a Continue button. Work on independent tasks only and do not retry until they continue.'
          )
        }
      }
      if (id === 'application.instructions') {
        if (typeof args.text !== 'string')
          return new ClientCommandError(
            'Provide personal instructions as Markdown.'
          )
        const result = await proposePersonalInstructions(
          deps.accountId,
          args.text,
          confirmInstructionChange,
          isCurrent,
          files
        )
        if (result) return new ClientCommandError(result.message)
        actionTurn.record({ label: 'Updated personal instructions' })
        return { saved: true, effective: 'next message' }
      }
      const runArea = async (args: Record<string, unknown>) => {
        const area = available().find((choice) => choice.id === args.area_id)
        const action = area?.zookeeper?.actions?.find(
          (candidate) => candidate.id === args.action
        )
        if (
          !area ||
          !action ||
          (action.explicitOnly && args.intent !== 'explicit') ||
          (args.intent !== 'proactive' && args.intent !== 'explicit')
        )
          return new ClientCommandError(
            'Choose a compatible Area action and intent.'
          )
        const permitted = () =>
          args.intent === 'explicit' || automation.proactive()
        if (!permitted())
          return new ClientCommandError(
            'Automatic Workspace changes are disabled.'
          )
        const visible = () => {
          const layout = inputs.arrangement()?.get()
          return (
            layout &&
            leaves(layout).some(
              (item) => item.areaId === area.id && !item.collapsed
            )
          )
        }
        const opening = !visible()
        if (opening) {
          if (!transport.openArea)
            return new ClientCommandError('Cannot open this Area.')
          const opened = await transport.openArea(area.id, args.intent)
          if (opened instanceof Error) return opened
        }
        // A visible Area can still be loading its model and tools.
        const group = deps.activeGroup()
        const ready = () =>
          action.ready?.(group) ??
          (!opening || !area.zookeeper?.state || !!area.zookeeper.state(group))
        const currentView = () =>
          isCurrent() && group === deps.activeGroup() && !!visible()
        const status = await waitForArea(
          currentView,
          ready,
          action.ready ? 15_000 : 2_000
        )
        if (
          status === 'changed' ||
          !currentView() ||
          activeInteraction(deps, sketchRequest)
        )
          return new ClientCommandError(
            'The active view changed. Inspect it again.'
          )
        if (action.ready && (status === 'timeout' || !ready()))
          return new ClientCommandError(
            'The Area is still loading. Inspect it again.'
          )
        // The user may have disabled proactive changes while the Area loaded.
        if (!permitted())
          return new ClientCommandError(
            'Automatic Workspace changes are disabled.'
          )
        const result = await action.run(
          group,
          typeof args.value === 'string' ? args.value : '',
          currentView
        )
        if (result) return new ClientCommandError(result.message)
        actionTurn.record({ label: action.label })
        return { completed: true }
      }
      if (id === 'application.area') return runArea(args)
      if (lookup) {
        const response = await lookup.lookup(args)
        if (response instanceof Error) return response
        const { result, display } = response
        if (!isCurrent())
          return new ClientCommandError(
            'The originating response or tab is no longer active.'
          )
        // A lookup can still answer the question while the user is editing.
        if (
          activeInteraction(deps) ||
          actionTurn.pending.peek() ||
          !automation.proactive()
        )
          return { ...result, displayed: false }
        const shown = await runArea({
          ...display,
          intent: 'proactive',
        })
        if (!isCurrent())
          return new ClientCommandError(
            'The originating response or tab is no longer active.'
          )
        return { ...result, displayed: !(shown instanceof Error) }
      }
      if (id.startsWith('application.')) {
        return executeApplicationCommand(request, {
          inputs,
          canUndo: deps.isCurrent,
          isCurrent,
          activity: (label, undo) => actionTurn.record({ label, undo }),
          cancelled: (title) => {
            actionTurn.notice.value =
              title + ' was cancelled. How would you like to proceed?'
          },
        })
      }
      const result = await next()
      if (
        id === 'workspaces.inspect' &&
        !(result instanceof Error) &&
        isRecord(result)
      ) {
        return { ...result, ...snapshot() }
      }
      return result
    },
  }
  const transport = provider.connect({ ...deps, automation })
  return {
    ...transport,
    accountId: deps.accountId,
    currentTabId: () => (deps.isCurrent() ? inputs.tabId() : undefined),
    capturePromptOrigin(request, conversation, originTabId) {
      if (originTabId || deps.isCurrent())
        preparing = {
          request,
          conversation,
          tab: originTabId ?? inputs.tabId(),
        }
    },
    originTabId() {
      const selected = deps.conversationId()
      if (preparing && preparing.conversation === selected) return preparing.tab
      return conversation && conversation === selected ? origin : undefined
    },
    pendingConsent: consent.pending,
    savingResults: computed(() => results.value?.saving.value ?? false),
    detach: () => consent.detach(),
    endTurn() {
      preparing = undefined
      consent.endTurn()
      results.peek()?.discard()
      results.value = undefined
    },
    async prepareTurn(requestId, conversationId, projectId) {
      // Replaying the same exchange can resume an approved simulation before
      // the first chunk or partway through a file. The socket is replaceable.
      const next = activity.turn(conversationId, requestId)
      const newTurn = turn.peek() !== next
      const receiver = results.peek()
      if (
        newTurn ||
        receiver?.projectId !== projectId ||
        accountId !== deps.accountId.peek()
      ) {
        receiver?.discard()
        results.value =
          local &&
          projectId?.startsWith('local:') &&
          accountId === deps.accountId.peek()
            ? createProjectResultReceiver({
                projectId,
                opening: deps.opening,
                projects: deps.projects,
                ownsOpening: deps.ownsOpening,
                files,
              })
            : undefined
      }
      // The tab may have changed while encoding the prompt. A reconnect
      // of the same exchange keeps its original tab as well.
      if (
        preparing?.request === requestId &&
        preparing.conversation === conversationId
      )
        origin = preparing.tab
      else if (newTurn && deps.isCurrent()) origin = inputs.tabId()
      preparing = undefined
      conversation = conversationId
      turn.value = next
      consent.beginTurn(next, projectId)
      transport.beginTurn?.()
      const settings = await getApplicationInstructions(deps.accountId, files)
      personal = !!settings.personalText
      const guidance = inputs.lookups.value.map((item) => item.instructions)
      return {
        ...settings,
        instructions: [settings.instructions, ...guidance].join('\n\n'),
      }
    },
  }
}
