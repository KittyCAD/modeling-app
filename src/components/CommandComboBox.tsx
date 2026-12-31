import { Combobox } from '@headlessui/react'
import Fuse from 'fuse.js'
import { useEffect, useMemo, useRef, useState } from 'react'

import { commandBarStyles } from '@src/components/CommandBar/commandBarStyles'
import { CustomIcon } from '@src/components/CustomIcon'
import { noAutofillInputProps } from '@src/lib/autofill'
import { useApp } from '@src/lib/boot'
import {
  rankCommandSearchResults,
  readCommandPaletteUsage,
  recordCommandPaletteUsage,
} from '@src/lib/commandPaletteUsage'
import type { Command } from '@src/lib/commandTypes'
import { sortCommands } from '@src/lib/commandUtils'
import { getActorNextEvents } from '@src/lib/utils'

function CommandComboBox({
  options,
  placeholder,
}: {
  options: Command[]
  placeholder?: string
}) {
  const [query, setQuery] = useState('')
  const opener = useRef(document.activeElement)
  useEffect(() => {
    return () => {
      const el = opener.current
      if (document.activeElement === document.body && el instanceof HTMLElement)
        el.focus({ preventScroll: true })
    }
  }, [])
  const { commands } = useApp()
  const usageHistory = useMemo(() => readCommandPaletteUsage(), [])

  const defaultOption =
    options.find((o) => 'isCurrent' in o && o.isCurrent) || null
  // sort disabled commands to the bottom
  const sortedOptions = useMemo(
    () =>
      options
        .map((command) => ({
          command,
          disabled: optionIsDisabled(command),
        }))
        .sort(sortCommands)
        .map(({ command }) => command),
    [options]
  )

  const fuse = useMemo(
    () =>
      new Fuse(sortedOptions, {
        keys: ['displayName', 'name', 'description'],
        threshold: 0.3,
        ignoreLocation: true,
        includeScore: true,
      }),
    [sortedOptions]
  )

  const filteredOptions = useMemo(
    () =>
      query.length > 0
        ? rankCommandSearchResults(
            fuse.search(query),
            usageHistory,
            optionIsDisabled
          )
        : sortedOptions,
    [fuse, query, sortedOptions, usageHistory]
  )

  function handleSelection(command: Command) {
    opener.current = null
    recordCommandPaletteUsage(command)
    commands.send({ type: 'Select command', data: { command } })
  }

  return (
    <Combobox defaultValue={defaultOption} onChange={handleSelection}>
      <div className="border-b b-4/50 pb-2 pl-2 pr-11">
        <div
          className={`${commandBarStyles.field} flex items-center gap-2 pl-2`}
        >
          <CustomIcon name="search" className="w-5 h-5 shrink-0 text-2" />
          <Combobox.Input
            {...noAutofillInputProps}
            data-testid="cmd-bar-search"
            // Headless UI otherwise selects the active command on blur, even on Cancel.
            onBlur={(event) => event.preventDefault()}
            onChange={(event) => setQuery(event.target.value)}
            className="min-h-7 w-full bg-transparent placeholder:text-2 focus:outline-none"
            onKeyDown={(event) => {
              if (
                event.key === 'Enter' &&
                !event.nativeEvent.isComposing &&
                filteredOptions.every(optionIsDisabled)
              ) {
                event.preventDefault()
                return
              }
              if (
                (event.metaKey && event.key === 'k') ||
                event.key === 'Escape'
              ) {
                event.preventDefault()
                commands.send({ type: 'Close' })
              }
            }}
            placeholder={
              (defaultOption && defaultOption.name) ||
              placeholder ||
              'Search commands'
            }
            autoFocus
          />
        </div>
      </div>
      {filteredOptions?.length ? (
        <Combobox.Options
          static
          className="overflow-y-auto max-h-96 cursor-pointer rounded-b-xl"
        >
          {filteredOptions?.map((option, index) => (
            <Combobox.Option
              key={option.groupId + option.name + (option.displayName || '')}
              // The results already define keyboard order. Avoid Headless UI
              // sorting the DOM again whenever an option mounts or unmounts.
              order={index}
              value={option}
              className={`${commandBarStyles.option} gap-4 py-1.5 ui-disabled:text-3`}
              disabled={optionIsDisabled(option)}
              data-testid={`cmd-bar-option`}
            >
              {'icon' in option && option.icon && (
                <CustomIcon name={option.icon} className="w-5 h-5 shrink-0" />
              )}
              <div className="min-w-0 flex-grow flex flex-col">
                <p
                  className={
                    'my-0 leading-tight' +
                    (option.groupId === 'settings' ? ' capitalize' : '')
                  }
                >
                  {option.displayName || option.name}{' '}
                </p>
                {option.description && (
                  <p className="my-0 text-xs text-2">{option.description}</p>
                )}
              </div>
              {option.status === 'experimental' && (
                <div className="shrink-0 text-xs flex items-center justify-center gap-1 text-primary">
                  <CustomIcon name="beaker" className="w-4 h-4 shrink-0" />
                  <span>Experimental</span>
                </div>
              )}
              {option.status === 'deprecated' && (
                <div className="shrink-0 text-xs flex items-center justify-center gap-1 text-warn-80 dark:text-warn-40">
                  <CustomIcon
                    name="triangleExclamation"
                    className="w-4 h-4 shrink-0"
                  />
                  <span>Deprecated</span>
                </div>
              )}
            </Combobox.Option>
          ))}
        </Combobox.Options>
      ) : (
        <p className="px-4 pt-2 text-2">No results found</p>
      )}
    </Combobox>
  )
}

export default CommandComboBox

/**
 * If the command is configured to be disabled,
 * or it is powered by a state machine and the event it is
 * associated with is unavailable, disabled it.
 */
function optionIsDisabled(option: Command): boolean {
  return (
    option.disabled ||
    ('machineActor' in option &&
      option.machineActor !== undefined &&
      (!getActorNextEvents(option.machineActor.getSnapshot()).includes(
        option.name
      ) ||
        !option.machineActor?.getSnapshot().can({ type: option.name })))
  )
}
