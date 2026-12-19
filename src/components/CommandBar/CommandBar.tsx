import { useSignals } from '@preact/signals-react/runtime'
import { useIsFollowingZooKeeper } from '@src/lib/zookeeper/useFollowSession'
import { Dialog, Popover } from '@headlessui/react'
import CommandBarArgument from '@src/components/CommandBar/CommandBarArgument'
import CommandBarReview from '@src/components/CommandBar/CommandBarReview'
import { isCommandVisibleInSearch } from '@src/components/CommandBar/commandSearchVisibility'
import { evaluateCommandBarArg } from '@src/components/CommandBar/utils'
import CommandComboBox from '@src/components/CommandComboBox'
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
// eslint-disable-next-line zds/no-react-router-hooks -- URL-state migration: command-bar lifecycle follows pathname (useLocation).
import { useLocation } from 'react-router-dom'

export const CommandBar = () => {
  useSignals()
  const tracking = useIsFollowingZooKeeper()
  const { pathname } = useLocation()
  const { commands: cmd, project, registry } = useApp()
  const commandScopes = registry.optional(commandScopeService)
  const commandBarState = cmd.useState()
  const isCommandBarOpen = !commandBarState.matches('Closed')
  useEffect(() => {
    if (tracking && isCommandBarOpen) cmd.send({ type: 'Close' })
  }, [cmd, isCommandBarOpen, tracking])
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
    isCommandBarOpen && !tracking && !isModelingDialogCommand(selectedCommand)
  const anchor = selectedCommand?.commandBarAnchor
  const [panel, setPanel] = useState<HTMLDivElement | null>(null)
  useCommandPanel(anchor, panel, 'dialog')
  useEffect(() => {
    if (!anchor || !isPaletteVisible) return
    const input = anchor.current?.querySelector('textarea')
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
  // biome-ignore lint/correctness/useExhaustiveDependencies: pathname changes which modal host is mounted.
  useEffect(() => {
    setModalCommandBarHost(
      document.querySelector<HTMLElement>('[data-command-bar-host]')
    )
  }, [pathname])

  // Close the command bar when navigating
  // but importantly not when the query parameters change.
  // Do not close when a command is selected (e.g. edit flow from feature tree)
  // so that programmatic "Find and select command" is not immediately closed.
  useEffect(() => {
    if (commandBarState.matches('Closed')) return
    if (commandBarState.context.selectedCommand) return
    cmd.send({ type: 'Close' })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- TODO: blanket-ignored fix me!
  }, [pathname])

  // Hook up keyboard shortcuts
  useHotkeyWrapper(
    ['esc'],
    () => cmd.send({ type: 'Close' }),
    project?.executingEditor.value ?? undefined,
    {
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
        'fixed inset-0 z-50 overflow-y-auto pb-4 pt-1 ' +
        (isArgumentThatShouldBeHardToDismiss ? 'pointer-events-none' : '')
      }
      data-testid="command-bar-wrapper"
    >
      <WrapperComponent.Panel
        ref={anchor ? setPanel : undefined}
        // The command actor owns visibility, not Popover's toggle state.
        {...(isArgumentThatShouldBeHardToDismiss ? { static: true } : {})}
        className={`relative z-50 pointer-events-auto w-full ${
          anchor ? '' : showsCodemodReview ? 'max-w-3xl' : 'max-w-xl'
        } pt-2 mx-auto border rounded rounded-tl-none shadow-lg bg-chalkboard-10 dark:bg-chalkboard-100 dark:border-chalkboard-70`}
        as="div"
        data-testid="command-bar"
      >
        {commandBarState.matches('Selecting command') ? (
          <CommandComboBox
            options={commands.filter(
              (command: Command) =>
                isCommandVisibleInSearch(command) &&
                isCommandSearchable(command, effectiveCommandScopes)
            )}
          />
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
        <div className="flex flex-col gap-2 !absolute right-2 top-2 m-0 p-0 border-none bg-transparent hover:bg-transparent">
          <button
            type="button"
            data-testid={interactions.commandPaletteClose.testId}
            data-interaction-id={interactions.commandPaletteClose.id}
            data-expect-interaction-ms={
              interactions.commandPaletteClose.budgetMs
            }
            onClick={() => cmd.send({ type: 'Close' })}
            aria-label="Cancel command"
            className="group m-0 flex h-7 w-7 items-center justify-center border-none bg-transparent p-0 hover:bg-transparent"
          >
            <CustomIcon
              name="close"
              aria-hidden="true"
              className="w-5 h-5 rounded-sm bg-destroy-10 text-destroy-80 dark:bg-destroy-80 dark:text-destroy-10 group-hover:bg-destroy-20 dark:group-hover:bg-destroy-70"
            />
            <Tooltip position="bottom">
              Cancel{' '}
              <kbd className="hotkey ml-4 dark:!bg-chalkboard-80">esc</kbd>
            </Tooltip>
          </button>
        </div>
      </WrapperComponent.Panel>
    </WrapperComponent>
  )

  return modalCommandBarHost
    ? createPortal(commandBar, modalCommandBarHost)
    : commandBar
}
