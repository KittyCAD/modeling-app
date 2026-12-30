import { Dialog, FocusTrap, Popover } from '@headlessui/react'
import CommandBarArgument from '@src/components/CommandBar/CommandBarArgument'
import CommandBarReview from '@src/components/CommandBar/CommandBarReview'
import { isCommandVisibleInSearch } from '@src/components/CommandBar/commandSearchVisibility'
import { evaluateCommandBarArg } from '@src/components/CommandBar/utils'
import { CommandComposer } from '@src/lib/composer/CommandComposer'
import { CustomIcon } from '@src/components/CustomIcon'
import Loading from '@src/components/Loading'
import Tooltip from '@src/components/Tooltip'
import { useApp } from '@src/lib/boot'
import { useCommandPanel } from '@src/lib/commandBar/useCommandPanel'
import type { Command, CommandArgument } from '@src/lib/commandTypes'
import { isModelingDialogCommand } from '@src/lib/commandUtils'
import useHotkeyWrapper from '@src/lib/hotkeyWrapper'
import { interactions } from '@src/lib/interactionPerformance/definitions'
import {
  commandScopeService,
  commandScopesFacet,
  getCommandPaletteScopes,
  getEffectiveCommandScopeSet,
  isCommandSearchable,
} from '@src/registry/contracts/commands'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useSignals } from '@preact/signals-react/runtime'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { useActiveDialog } from '@src/lib/navigation/routeInputs'

export const CommandBar = () => {
  useSignals()
  const dialog = useActiveDialog()
  const { commands: cmd, project, registry } = useApp()
  const tab = registry.optional(workspaceTabsService)?.activeId.value
  const commandScopes = registry.optional(commandScopeService)
  const commandBarState = cmd.useState()
  const isCommandBarOpen = !commandBarState.matches('Closed')
  const [modalCommandBarHost, setModalCommandBarHost] =
    useState<HTMLElement | null>(null)
  const [commandPaletteSession, setCommandPaletteSession] = useState(() => ({
    isOpen: isCommandBarOpen,
    scopes: isCommandBarOpen
      ? getCommandPaletteScopes(commandScopes?.getCurrentScopes() ?? [])
      : [],
  }))
  let commandPaletteScopes = commandPaletteSession.scopes
  if (commandPaletteSession.isOpen !== isCommandBarOpen) {
    // Capture the launch context before the palette input's autofocus changes
    // the active focus scope. React applies this update before committing.
    commandPaletteScopes = isCommandBarOpen
      ? getCommandPaletteScopes(commandScopes?.getCurrentScopes() ?? [])
      : []
    setCommandPaletteSession({
      isOpen: isCommandBarOpen,
      scopes: commandPaletteScopes,
    })
  }
  const effectiveCommandScopes = getEffectiveCommandScopeSet(
    commandPaletteScopes,
    registry.observe(commandScopesFacet).value
  )
  const {
    context: {
      selectedCommand,
      currentArgument,
      commands,
      reviewValidationDetails,
    },
  } = commandBarState
  const isPaletteVisible =
    isCommandBarOpen && !isModelingDialogCommand(selectedCommand)
  const anchor = selectedCommand?.commandBarAnchor
  const [panel, setPanel] = useState<HTMLDivElement | null>(null)
  useCommandPanel(anchor, panel, 'dialog')
  useEffect(() => {
    if (!anchor || !isPaletteVisible) return
    const input = anchor.current?.querySelector<HTMLElement>(
      'textarea, [contenteditable=true]'
    )
    return () => {
      if (document.activeElement === document.body)
        input?.focus({ preventScroll: true })
    }
  }, [anchor, isPaletteVisible])
  const wasPaletteVisible = useRef(isPaletteVisible)
  useEffect(() => {
    const didClose = wasPaletteVisible.current && !isCommandBarOpen
    wasPaletteVisible.current = isPaletteVisible
    if (didClose) {
      selectedCommand?.onCancel?.()
      cmd.send({ type: 'Clear' })
    }
  }, [cmd, isCommandBarOpen, isPaletteVisible, selectedCommand])

  const selectingCommand = commandBarState.matches('Selecting command')
  const showsCodemodReview =
    commandBarState.matches('Review') &&
    reviewValidationDetails?.type === 'codemod'

  // The command palette used to have light dismiss behavior, but we've decided
  // it's not a great fit for workflows where the user may want to review other
  // parts of the system while paused on a step. We'll leave this logic for now, but
  // TODO: consider removing this branching for light dismiss, or making it
  // configurable per-command (or per argument) if there are commands users expect to
  // be light-dismissable.
  const isArgumentThatShouldBeHardToDismiss = true
  const WrapperComponent = isArgumentThatShouldBeHardToDismiss
    ? Popover
    : Dialog

  // Keep the global command bar inside the active route modal's focus boundary.
  // biome-ignore lint/correctness/useExhaustiveDependencies: dialog changes which modal host is mounted.
  useEffect(() => {
    setModalCommandBarHost(
      document.querySelector<HTMLElement>('[data-command-bar-host]')
    )
  }, [dialog])

  // Close the command bar when navigating
  // but importantly not when the query parameters change.
  // Do not close when a command is selected (e.g. edit flow from feature tree)
  // so that programmatic "Find and select command" is not immediately closed.
  useEffect(() => {
    if (commandBarState.matches('Closed')) return
    if (commandBarState.context.selectedCommand) return
    cmd.send({ type: 'Close' })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- TODO: blanket-ignored fix me!
  }, [tab, dialog])

  // Hook up keyboard shortcuts
  useHotkeyWrapper(
    ['esc'],
    () => cmd.send({ type: 'Close' }),
    project?.executingEditor.value ?? undefined,
    {
      enabled: isCommandBarOpen,
      enableOnFormTags: true,
      enableOnContentEditable: true,
    }
  )

  function stepBack() {
    const entries = (
      Object.entries(selectedCommand?.args || {}) as [
        string,
        CommandArgument<unknown>,
      ][]
    ).filter(([argName, arg]) => {
      const { value, isRequired, isHidden } = evaluateCommandBarArg(
        argName,
        arg,
        commandBarState.context
      )
      return !isHidden && (value !== undefined || isRequired)
    })

    if (!currentArgument) {
      if (commandBarState.matches('Review')) {
        const currentArgName = entries[entries.length - 1][0]
        const currentArg = {
          name: currentArgName,
          ...entries[entries.length - 1][1],
        }

        cmd.send({
          type: 'Edit argument',
          data: {
            arg: currentArg,
          },
        })
      } else {
        cmd.send({ type: 'Deselect command' })
      }
    } else {
      const index = entries.findIndex(
        ([key, _]) => key === currentArgument.name
      )

      if (index === 0) {
        // We're on the first entry, just close
        cmd.send({ type: 'Close' })
      } else {
        // Either go to the previous argument if we could locate the current one,
        // or to the last one (likely a case of unconfirmed optional arg)
        const prevIndex = index === -1 ? entries.length - 1 : index - 1
        cmd.send({
          type: 'Change current argument',
          data: {
            arg: { name: entries[prevIndex][0], ...entries[prevIndex][1] },
          },
        })
      }
    }
  }

  if (!isPaletteVisible) return null

  const commandBar = (
    <WrapperComponent
      open={
        !commandBarState.matches('Closed') ||
        isArgumentThatShouldBeHardToDismiss
      }
      onClose={() => {
        cmd.send({ type: 'Close' })
      }}
      className={
        'fixed inset-0 z-50 overflow-y-auto pb-4 ' +
        // Mirror Arrange's 18px inset below the header and canvas gutter.
        (selectingCommand && !modalCommandBarHost
          ? 'pt-[min(52px,15vh)] '
          : 'pt-1 ') +
        (isArgumentThatShouldBeHardToDismiss ? 'pointer-events-none' : '')
      }
      data-capture-exclude=""
      data-testid="command-bar-wrapper"
    >
      <WrapperComponent.Panel
        ref={anchor ? setPanel : undefined}
        // The command actor owns visibility, not Popover's toggle state.
        {...(isArgumentThatShouldBeHardToDismiss ? { static: true } : {})}
        className={`relative z-50 w-full p-3 mx-auto ${
          anchor ? '' : showsCodemodReview ? 'max-w-3xl' : 'max-w-xl'
        } ${selectingCommand ? 'pointer-events-none' : 'pointer-events-auto border rounded-3xl shadow-lg bg-chalkboard-10 dark:bg-chalkboard-100 dark:border-chalkboard-70'}`}
        as="div"
        data-testid="command-bar"
      >
        {selectingCommand ? (
          <FocusTrap features={FocusTrap.features.InitialFocus}>
            <CommandComposer
              hideSend
              controls={[{ id: 'cancel', Component: CancelCommand }]}
              options={commands.filter(
                (command: Command) =>
                  isCommandVisibleInSearch(command) &&
                  isCommandSearchable(command, effectiveCommandScopes)
              )}
            />
          </FocusTrap>
        ) : commandBarState.matches('Gathering arguments') ? (
          <CommandBarArgument stepBack={stepBack} />
        ) : (
          <>
            {commandBarState.matches('Review') && (
              <CommandBarReview stepBack={stepBack} />
            )}
            {commandBarState.matches('Checking Arguments') && (
              <div
                className="py-4"
                data-testid="command-bar-loading-checking-arguments"
              >
                <Loading isDummy={true}>Checking arguments...</Loading>
              </div>
            )}
          </>
        )}
        {!selectingCommand && (
          <div className="absolute right-2 top-2">
            <CancelCommand />
          </div>
        )}
      </WrapperComponent.Panel>
    </WrapperComponent>
  )

  return modalCommandBarHost
    ? createPortal(commandBar, modalCommandBarHost)
    : commandBar
}

function CancelCommand() {
  const { commands: cmd } = useApp()
  return (
    <button
      type="button"
      data-testid={interactions.commandPaletteClose.testId}
      data-interaction-id={interactions.commandPaletteClose.id}
      data-expect-interaction-ms={interactions.commandPaletteClose.budgetMs}
      onClick={() => cmd.send({ type: 'Close' })}
      aria-label="Cancel command"
      className="m-0 flex h-7 w-7 items-center justify-center rounded-md border-none bg-default p-0 text-2 hover:bg-3/60 hover:text-default focus-visible:outline focus-visible:outline-primary"
    >
      <CustomIcon name="close" aria-hidden="true" className="w-5 h-5" />
      <Tooltip position="bottom">
        Cancel <kbd className="hotkey ml-4">esc</kbd>
      </Tooltip>
    </button>
  )
}
