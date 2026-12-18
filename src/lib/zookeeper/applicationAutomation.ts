import { docsCommand, searchDocumentation } from '@src/lib/docs/command'
import { confirmInstructionChange } from '@src/lib/zookeeper/components/ConfirmInstructionChange'
import { isRecord } from '@src/lib/utils'
import { createSketchTurnContext } from '@src/lib/zookeeper/applicationContext'
import {
  armSketchStep,
  guideCommand,
  guideEvent,
  sketchGuidanceCommand,
  validSketchInstruction,
} from '@src/lib/zookeeper/sketchGuidance'
import type { Registry } from 'plankton'
import type { ProjectShellInputs } from '@src/lib/projectSession/next/shellInputs'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import {
  commandScopeService,
  commandSystemService,
  SKETCH_COMMAND_SCOPES,
  MODELING_DIALOG_FOCUSED_COMMAND_SCOPE,
  PROJECT_EXPLORER_RENAMING_COMMAND_SCOPE,
} from '@src/registry/contracts/commands'
import { routerService } from '@src/registry/contracts/router'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { areaChoices, workspaceAreas } from '@src/lib/workspaces/matching'
import { leaves } from '@src/lib/workspaces/layout'
import { editorsService } from '@src/lib/editors/registry/contract'
import { modelingViewContextsService } from '@src/lib/kcl/registry/contract'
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
  proactiveWorkspaceChanges,
  proposePersonalInstructions,
} from '@src/lib/zookeeper/applicationInstructions'
import type {
  createApplicationActivity,
  ActivityTurn,
} from '@src/lib/zookeeper/applicationActivity'

type Provider = NonNullable<
  ProjectShellInputs['projectClientCommands']['value']
>
type Options = Parameters<Provider['connect']>[0] & {
  registry: Registry
  activity: ReturnType<typeof createApplicationActivity>
  files: FileOperationsRegistryService
  conversationId: () => string | undefined
  isResponding: () => boolean
  resume: () => void
  resumeSketch: (description: string, isCurrent: () => boolean) => void
  hasQueuedPrompt: () => boolean
}

const commands: ClientCommandDefinition[] = [
  ...applicationCommands,
  guideCommand,
  sketchGuidanceCommand,
  docsCommand,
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
  { registry, activeGroup }: Options,
  sketchRequest = false
) {
  const palette = registry.optional(commandSystemService)?.actor.getSnapshot()
  if (palette && !palette.matches('Closed')) return 'the command form'
  const scopes =
    registry.optional(commandScopeService)?.getCurrentScopes() ?? []
  if (scopes.includes(PROJECT_EXPLORER_RENAMING_COMMAND_SCOPE))
    return 'file rename'
  if (scopes.includes(MODELING_DIALOG_FOCUSED_COMMAND_SCOPE))
    return 'a modeling dialog'
  const group = activeGroup()
  const view =
    group && registry.optional(modelingViewContextsService)?.peek().get(group)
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
  if (
    registry
      .optional(workspaceTabsService)
      ?.library.active.peek()
      ?.arranging.peek()
  )
    return 'Arrange'
  if (document.activeElement?.closest('.cm-content[contenteditable=true]'))
    return 'the code editor'
}

export function connectApplication(
  provider: Provider,
  deps: Options
): ClientCommandTransport {
  const { registry, activity, files } = deps
  const tabs = registry.optional(workspaceTabsService)
  const prepareSketch = createSketchTurnContext()
  let initialSketch: ReturnType<typeof activeSketch>
  let initialRevision = 0
  let origin: string | undefined
  let conversation = ''
  let turn: ActivityTurn | undefined
  let personal = false
  const current = () =>
    !!turn &&
    deps.isCurrent() &&
    !!conversation &&
    conversation === deps.conversationId() &&
    origin === tabs?.activeId.value
  function areaVisible(id: string) {
    const layout = tabs?.library.active.value?.get()
    return (
      !!layout &&
      leaves(layout).some((leaf) => leaf.areaId === id && !leaf.collapsed)
    )
  }
  function activeModel() {
    const group = deps.activeGroup()
    const tab = tabs?.items.value.find(
      (item) => item.id === tabs.activeId.value
    )
    if (
      !group ||
      !current() ||
      !tab ||
      tab.scope === 'global' ||
      tab.opening !== deps.opening
    )
      return
    if (!areaVisible('kcl.modeling')) return
    const model = registry
      .optional(modelingViewContextsService)
      ?.value.get(group)?.zookeeperModel?.value
    if (model && !model.signal.aborted) return model
  }
  function activeSketch() {
    return activeModel()?.sketchActivity
  }
  async function prepareSketchControl(
    event: 'entered' | 'exited',
    isCurrent: () => boolean
  ) {
    const group = deps.activeGroup()
    if (!areaVisible('kcl.modeling')) {
      if (event === 'exited')
        return new ClientCommandError('There is no visible sketch to exit.')
      if (!transport.openArea || activeInteraction(deps))
        return new ClientCommandError(
          'Cannot show Modeling during this interaction.'
        )
      const opened = await transport.openArea('kcl.modeling', 'proactive')
      if (opened instanceof Error) return opened
    }
    // The Area mounts before the scene and its preview toolbar are ready.
    const deadline = performance.now() + 15_000
    while (
      isCurrent() &&
      group === deps.activeGroup() &&
      areaVisible('kcl.modeling') &&
      performance.now() < deadline
    ) {
      const model = activeModel()
      const sketch = model?.sketchActivity?.peek()
      if (sketch) {
        if (event === 'entered' && sketch.mode !== 'inactive')
          return new ClientCommandError(
            'Sketch entry is already in progress or complete.'
          )
        if (event === 'exited' && sketch.mode !== 'editing')
          return new ClientCommandError('There is no active sketch to exit.')
        const control = model?.sketchControl?.(event)
        if (control instanceof Error)
          return new ClientCommandError(control.message)
        if (control) return control
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 50))
    }
    return new ClientCommandError(
      'The requested button is not visible or is covered. Inspect Modeling before giving a step.'
    )
  }
  function available() {
    const group = deps.activeGroup()
    const tab = tabs?.items.peek().find((t) => t.id === tabs.activeId.peek())
    if (!tab || tab.scope === 'global' || tab.opening !== deps.opening)
      return []
    const choices =
      group &&
      registry.optional(editorsService)?.areaState(group).peek().available
    return areaChoices(
      workspaceAreas(
        tabs?.library.areas.peek() ?? [],
        tabs?.library.active.peek()?.definition.id
      ),
      tab.scope,
      choices ?? []
    ).choices
  }
  function snapshot() {
    if (!current()) return undefined
    const group = deps.activeGroup()
    const layout = tabs?.library.active.peek()?.get()
    const visible = new Set(
      layout &&
        leaves(layout)
          .filter((leaf) => !leaf.collapsed)
          .map((leaf) => leaf.areaId)
    )
    const location = registry.optional(routerService)?.location.peek()
    return {
      interaction: activeInteraction(deps),
      settingsSection: location?.pathname.endsWith('/settings')
        ? location.hash
        : undefined,
      areaContext: available().flatMap(({ id, zookeeper }) => {
        if (!zookeeper) return []
        const state = visible.has(id) ? zookeeper.state?.(group) : undefined
        const actions = zookeeper.actions?.map(({ id, description }) => ({
          id,
          description,
        }))
        return state || actions
          ? [{ areaId: id, visible: visible.has(id), state, actions }]
          : []
      }),
    }
  }
  const automation: ApplicationAutomation = {
    commands,
    conversation: () => conversation,
    proactive: proactiveWorkspaceChanges,
    acceptTab() {
      origin = tabs?.activeId.peek()
    },
    isCurrent: current,
    record(action) {
      turn?.record(action)
    },
    async execute(request, next, connected) {
      const actionTurn = turn
      const isCurrent = () =>
        current() && actionTurn === turn && deps.isResponding() && connected()
      if (!actionTurn || !isCurrent())
        return new ClientCommandError(
          'The originating response or tab is no longer active. Discard this action.'
        )
      const { command_id: id, arguments: args } = request
      if (id === guideCommand.id || id === sketchGuidanceCommand.id) {
        const targeted = id === guideCommand.id
        const event = targeted ? guideEvent(args.target) : args.event
        if (!event || !validSketchInstruction(args.instruction))
          return new ClientCommandError(
            'Choose a supported target and a short instruction.'
          )
        const canGuide = () =>
          isCurrent() &&
          !deps.hasQueuedPrompt() &&
          !actionTurn.pending.peek() &&
          !actionTurn.sketchStep.peek()
        if (!canGuide())
          return new ClientCommandError(
            'Another step or prompt is pending. End this reply.'
          )
        const before = activeSketch()?.peek()
        const after = targeted ? (before?.revision ?? 0) : args.after
        let control: HTMLButtonElement | undefined
        // A fast learner may have already completed an older revision-based request.
        const completed =
          typeof after === 'number' &&
          before?.recent.some(
            (step) => step.event === event && step.revision > after
          )
        if (
          (event === 'entered' || event === 'exited') &&
          !completed &&
          (before || after === 0)
        ) {
          const result = await prepareSketchControl(event, canGuide)
          if (result instanceof Error) return result
          control = result
        }
        const view = activeSketch()
        if (!view || !canGuide())
          return new ClientCommandError(
            'Open Modeling in the active conversation before guiding a sketch.'
          )
        const originalTab = origin
        const originalConversation = conversation
        const ownsView = () =>
          connected() &&
          originalTab === origin &&
          originalConversation === conversation &&
          view === activeSketch()
        return armSketchStep(
          { event, after, instruction: args.instruction },
          view,
          actionTurn,
          {
            control,
            minimumRevision: view === initialSketch ? initialRevision : 0,
            isCurrent: () =>
              actionTurn === turn && !deps.hasQueuedPrompt() && ownsView(),
            resume: (description) => deps.resumeSketch(description, ownsView),
          }
        )
      }
      if (args.intent === 'standing' && !personal)
        return new ClientCommandError(
          'There are no active personal instructions granting permission.'
        )
      const canRunDuringInteraction =
        id === 'application.search' ||
        id === 'workspaces.inspect' ||
        id === docsCommand.id
      const sketchRequest =
        id === 'application.area' &&
        args.area_id === 'kcl.modeling' &&
        args.action === 'sketchToolbar' &&
        args.intent === 'explicit'
      if (!canRunDuringInteraction) {
        if (actionTurn.sketchStep.peek())
          return new ClientCommandError(
            'A sketch step is pending. End this reply.'
          )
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
        const visible = () => areaVisible(area.id)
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
        const deadline = performance.now() + (action.ready ? 15_000 : 2_000)
        while (
          isCurrent() &&
          group === deps.activeGroup() &&
          !ready() &&
          performance.now() < deadline
        ) {
          await new Promise<void>((resolve) => setTimeout(resolve, 50))
        }
        if (
          !isCurrent() ||
          group !== deps.activeGroup() ||
          !visible() ||
          activeInteraction(deps, sketchRequest)
        )
          return new ClientCommandError(
            'The active view changed. Inspect it again.'
          )
        if (action.ready && !ready())
          return new ClientCommandError(
            'The Area is still loading. Inspect it again.'
          )
        const result = await action.run(
          group,
          typeof args.value === 'string' ? args.value : '',
          () => isCurrent() && group === deps.activeGroup() && !!visible()
        )
        if (result) return new ClientCommandError(result.message)
        actionTurn.record({ label: action.label })
        if (sketchRequest && isCurrent() && group === deps.activeGroup())
          return { completed: true, sketch: activeSketch()?.peek() }
        return { completed: true }
      }
      if (id === 'application.area') return runArea(args)
      if (id === docsCommand.id) {
        const result = await searchDocumentation(args)
        if (result instanceof Error) return result
        if (!isCurrent())
          return new ClientCommandError(
            'The originating response or tab is no longer active.'
          )
        // A lookup can still answer the question while the user is editing.
        if (
          activeInteraction(deps) ||
          actionTurn.pending.peek() ||
          !proactiveWorkspaceChanges()
        )
          return { ...result, displayed: false }
        const shown = await runArea({
          area_id: 'docs',
          action: 'search',
          value: result.query,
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
          registry,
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
    endTurn(completedRequestId) {
      const step = turn?.sketchStep.peek()
      if (!step) return
      if (
        completedRequestId &&
        turn === activity.lookup(conversation, completedRequestId)
      )
        step.finish()
      else step.cancel()
    },
    async prepareTurn(requestId, conversationId) {
      turn?.sketchStep.peek()?.cancel()
      origin = tabs?.activeId.peek()
      conversation = conversationId
      turn = activity.turn(conversationId, requestId)
      const requestTurn = turn
      const group = deps.activeGroup()
      transport.beginTurn?.()
      const settings = await getApplicationInstructions(files)
      if (turn !== requestTurn) return settings
      personal = !!settings.personalText
      initialSketch = group === deps.activeGroup() ? activeSketch() : undefined
      initialRevision = initialSketch?.peek().revision ?? 0
      if (
        current() &&
        !areaVisible('kcl.modeling') &&
        available().some((area) => area.id === 'kcl.modeling')
      ) {
        return {
          ...settings,
          instructions:
            settings.instructions +
            '\n\nModeling is closed or collapsed. Its toolbar is not visible. For a hands-on modeling lesson, use application.guide with target "kcl.modeling.startSketch" to present the first step.',
        }
      }
      return initialSketch
        ? { ...settings, ...prepareSketch(initialSketch) }
        : settings
    },
  }
}
