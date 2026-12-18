import {
  useCallback,
  useId,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import { useCommandPanel } from '@src/lib/commandBar/useCommandPanel'
import { useSignals } from '@preact/signals-react/runtime'
import type { Registry } from 'plankton'
import { CustomIcon } from '@src/components/CustomIcon'
import { isCommandVisibleInSearch } from '@src/components/CommandBar/commandSearchVisibility'
import type { ContextualCommandSource } from '@src/lib/commands/contextual'
import type { Command } from '@src/lib/commandTypes'
import { isCommandSubmitPromise } from '@src/lib/commandUtils'
import { matchComposerCommands } from '@src/lib/zookeeper/components/composerCommands'
import {
  commandKey,
  commandScopesFacet,
  commandScopeService,
  contextualCommandsService,
  getCommandPaletteScopes,
  getEffectiveCommandScopeSet,
  isCommandSearchable,
  type CommandSystemService,
} from '@src/registry/contracts/commands'

function available(command: Command) {
  return (
    !command.disabled &&
    (command.machineActor?.getSnapshot().can({ type: command.name }) ?? true)
  )
}

export function useComposerCompletions(
  registry: Registry,
  commandSystem: CommandSystemService | undefined,
  enabled: boolean,
  prompt: string,
  anchor: RefObject<HTMLElement | null>,
  onCommand?: () => void,
  onSubmit?: () => void
) {
  useSignals()
  const listId = useId()
  const [selected, select] = useState(-1)
  const [dismissed, dismiss] = useState(false)
  const [commandPrompt, setCommandPrompt] = useState<string>()
  const [executing, setExecuting] = useState(false)
  const [scope, setScope] = useState<{
    ids: readonly string[]
    source: ContextualCommandSource | undefined
  }>()
  const actor = commandSystem?.actor
  const subscribe = useCallback(
    (notify: () => void) => {
      const subscription = actor?.subscribe(notify)
      return () => subscription?.unsubscribe()
    },
    [actor]
  )
  const snapshot = useCallback(() => actor?.getSnapshot(), [actor])
  const commandState = useSyncExternalStore(subscribe, snapshot, snapshot)
  const commandOpen =
    commandState?.context.selectedCommand?.commandBarAnchor === anchor
  const scopes = enabled
    ? getEffectiveCommandScopeSet(
        scope?.ids ?? [],
        registry.observe(commandScopesFacet).value
      )
    : new Set<string>()
  const source = scope?.source
  const commands = [
    ...new Map(
      [
        ...(commandState?.context.commands ?? []),
        ...(source?.commands.value ?? []),
      ].map((command) => [commandKey(command), command])
    ).values(),
  ]
  const options =
    enabled &&
    !executing &&
    scope &&
    commandState?.matches('Closed') &&
    !dismissed
      ? matchComposerCommands(
          commands.filter(
            (command) =>
              isCommandVisibleInSearch(command) &&
              isCommandSearchable(command, scopes) &&
              available(command)
          ),
          prompt
        )
      : []
  const active = options[selected]

  return {
    anchor,
    listId,
    options,
    active,
    activeId: active ? listId + '-' + selected : undefined,
    commandOpen,
    executing,
    visiblePrompt: commandOpen && commandPrompt === prompt ? '' : prompt,
    focus() {
      if (!enabled) return
      setScope({
        ids: getCommandPaletteScopes(
          registry.optional(commandScopeService)?.getCurrentScopes() ?? []
        ),
        source: registry.optional(contextualCommandsService)?.active.peek(),
      })
    },
    blur(this: void) {
      setScope(undefined)
      select(-1)
    },
    changed() {
      select(-1)
      dismiss(false)
      setCommandPrompt(undefined)
    },
    run(command: Command) {
      if (
        !commandSystem ||
        executing ||
        !actor?.getSnapshot().matches('Closed') ||
        !available(command)
      )
        return
      const selected = command.prepare ? command.prepare() : command
      if (!selected) return
      const invocation: Command = {
        ...selected,
        prepare: undefined,
        commandBarAnchor: anchor,
        onSubmit(...args) {
          const result = selected.onSubmit(...args)
          onSubmit?.()
          // The palette closes at submission, before asynchronous work finishes.
          if (isCommandSubmitPromise(result)) {
            setExecuting(true)
            return Promise.resolve(result).finally(() => setExecuting(false))
          }
          return result
        },
      }
      setCommandPrompt(prompt)
      onCommand?.()
      commandSystem.send({ type: 'Open' })
      commandSystem.send({
        type: 'Select command',
        data: { command: invocation },
      })
      select(-1)
      dismiss(true)
    },
    keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
      if (!options.length || event.nativeEvent.isComposing) return false
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        dismiss(true)
        return true
      }
      if (event.key === 'Tab' && !event.shiftKey) {
        if (selected >= options.length - 1) {
          select(-1)
          dismiss(true)
          return false
        }
        event.preventDefault()
        select(selected + 1)
        return true
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        const direction = event.key === 'ArrowDown' ? 1 : -1
        select((index) =>
          index < 0
            ? direction === 1
              ? 0
              : options.length - 1
            : (index + direction + options.length) % options.length
        )
        return true
      }
      return false
    },
  }
}

export function ComposerCompletions({
  completions,
}: {
  completions: ReturnType<typeof useComposerCompletions>
}) {
  const [list, setList] = useState<HTMLUListElement | null>(null)
  useCommandPanel(completions.anchor, list, 'completions')

  const firstOption = completions.options[0]
  useLayoutEffect(() => {
    if (completions.activeId) {
      document
        .getElementById(completions.activeId)
        ?.scrollIntoView({ block: 'nearest' })
    } else if (list) {
      list.scrollTop = 0
    }
  }, [completions.activeId, firstOption, list])

  return createPortal(
    <ul
      ref={setList}
      id={completions.listId}
      aria-label="Command completions"
      role="listbox"
      className="fixed z-50 m-0 overflow-y-auto overscroll-contain rounded border b-4 bg-2 p-1 shadow-lg"
    >
      {completions.options.map((command, index) => (
        <li key={commandKey(command)} role="presentation">
          <button
            type="button"
            role="option"
            aria-selected={command === completions.active}
            id={completions.listId + '-' + index}
            className={`flex w-full items-center gap-2 rounded border-0 p-1 text-left text-xs hover:bg-3 ${command === completions.active ? 'bg-3' : 'bg-transparent'}`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => completions.run(command)}
          >
            <span aria-hidden="true" className="shrink-0">
              <CustomIcon name={command.icon ?? 'search'} className="h-4 w-4" />
            </span>
            <span className="min-w-0">
              <span className="block truncate">
                {command.displayName || command.name}
              </span>
              {command.description &&
                command.description !==
                  (command.displayName || command.name) && (
                  <span className="block truncate text-2">
                    {command.description}
                  </span>
                )}
            </span>
          </button>
        </li>
      ))}
    </ul>,
    document.body
  )
}
