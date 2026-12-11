import { Combobox } from '@headlessui/react'
import Fuse from 'fuse.js'
import { useEffect, useMemo, useRef, useState } from 'react'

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
import { isDesktop } from '@src/lib/isDesktop'
import type { LocalModelingResult } from '@src/lib/localModelingCommand'
import { getActorNextEvents } from '@src/lib/utils'

function CommandComboBox({
  options,
  placeholder,
}: {
  options: Command[]
  placeholder?: string
}) {
  const [query, setQuery] = useState('')
  const [modelResult, setModelResult] = useState<LocalModelingResult>()
  const [modelPending, setModelPending] = useState(false)
  const [modelDownloadPercent, setModelDownloadPercent] = useState<number>()
  const modelRequest = useRef<AbortController | null>(null)
  const { commands } = useApp()
  const usageHistory = useMemo(() => readCommandPaletteUsage(), [])
  const localModelEnabled =
    import.meta.env.MODE === 'development' && isDesktop()

  useEffect(() => () => modelRequest.current?.abort(), [])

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
    recordCommandPaletteUsage(command)
    commands.send({ type: 'Select command', data: { command } })
  }

  function handleQueryChange(value: string) {
    modelRequest.current?.abort()
    setQuery(value)
    setModelResult(undefined)
    setModelPending(false)
    setModelDownloadPercent(undefined)
  }

  async function suggestModelingCommand() {
    if (import.meta.env.MODE !== 'development' || !localModelEnabled) return
    modelRequest.current?.abort()
    const request = new AbortController()
    modelRequest.current = request
    setModelPending(true)
    setModelResult(undefined)
    setModelDownloadPercent(undefined)
    try {
      const { suggestLocalModelingCommand } = await import(
        '@src/lib/localModelingCommand'
      )
      if (request.signal.aborted) return
      const result = await suggestLocalModelingCommand(
        query,
        request.signal,
        (percent) => {
          if (!request.signal.aborted) setModelDownloadPercent(percent)
        }
      )
      if (request.signal.aborted) return
      if (
        result.status === 'suggested' &&
        !options.some(
          (command) =>
            command.groupId === 'modeling' &&
            command.name === result.suggestion.command &&
            !optionIsDisabled(command)
        )
      ) {
        setModelResult({
          status: 'unsupported',
          reason: 'That command is unavailable in the current context.',
        })
      } else {
        setModelResult(result)
      }
    } catch {
      if (!request.signal.aborted) {
        setModelResult({
          status: 'unavailable',
          reason: 'The local model could not run.',
        })
      }
    } finally {
      if (!request.signal.aborted) {
        setModelPending(false)
        setModelDownloadPercent(undefined)
      }
    }
  }

  function openModelSuggestion() {
    if (modelResult?.status !== 'suggested') return
    const { command: name, argument, expression } = modelResult.suggestion
    const command = options.find(
      (option) =>
        option.groupId === 'modeling' &&
        option.name === name &&
        !optionIsDisabled(option)
    )
    if (!command) {
      setModelResult({
        status: 'unsupported',
        reason: 'That command is unavailable in the current context.',
      })
      return
    }
    recordCommandPaletteUsage(command)
    commands.send({
      type: 'Select command',
      data: { command, argDefaultValues: { [argument]: expression } },
    })
  }

  return (
    <Combobox defaultValue={defaultOption} onChange={handleSelection}>
      <div className="flex items-center gap-2 px-4 pb-2 border-solid border-0 border-b border-b-chalkboard-20 dark:border-b-chalkboard-80">
        <CustomIcon
          name="search"
          className="w-5 h-5 shrink-0 bg-primary/10 dark:bg-primary text-primary dark:text-inherit"
        />
        <Combobox.Input
          {...noAutofillInputProps}
          data-testid="cmd-bar-search"
          onChange={(event) => handleQueryChange(event.target.value)}
          className="w-full bg-transparent focus:outline-none selection:bg-primary/20 dark:selection:bg-primary/40 dark:focus:outline-none"
          onKeyDown={(event) => {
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
      {filteredOptions?.length ? (
        <Combobox.Options
          static
          className="overflow-y-auto max-h-96 cursor-pointer"
        >
          {filteredOptions?.map((option, index) => (
            <Combobox.Option
              key={option.groupId + option.name + (option.displayName || '')}
              // The results already define keyboard order. Avoid Headless UI
              // sorting the DOM again whenever an option mounts or unmounts.
              order={index}
              value={option}
              className="flex items-center gap-4 px-4 py-1.5 first:mt-2 last:mb-2 ui-active:bg-primary/10 dark:ui-active:bg-chalkboard-90 ui-disabled:!text-chalkboard-50"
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
                  <p className="my-0 text-xs text-chalkboard-60 dark:text-chalkboard-50">
                    {option.description}
                  </p>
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
        <p className="px-4 pt-2 text-chalkboard-60 dark:text-chalkboard-50">
          No results found
        </p>
      )}
      {localModelEnabled && query.trim() && (
        <div className="px-4 py-3 border-t b-4 text-sm">
          <button
            type="button"
            disabled={modelPending}
            className="px-3 py-1 rounded bg-2 hover:bg-3"
            onClick={() => void suggestModelingCommand()}
          >
            {modelPending
              ? modelDownloadPercent !== undefined
                ? `Loading model ${modelDownloadPercent}%`
                : 'Suggesting...'
              : 'Suggest modeling command'}
          </button>
          {modelResult?.status === 'suggested' && (
            <div role="status" className="mt-2 flex items-center gap-3">
              <span className="flex-1">
                {modelResult.suggestion.command}:{' '}
                {modelResult.suggestion.argument}{' '}
                {modelResult.suggestion.expression}
              </span>
              <button
                type="button"
                className="px-3 py-1 rounded bg-2 hover:bg-3"
                onClick={openModelSuggestion}
              >
                Open command
              </button>
            </div>
          )}
          {modelResult && modelResult.status !== 'suggested' && (
            <p role="status" className="mt-2">
              {modelResult.reason}
            </p>
          )}
        </div>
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
