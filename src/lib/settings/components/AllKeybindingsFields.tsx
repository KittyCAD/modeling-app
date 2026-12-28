import { Combobox } from '@headlessui/react'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import Tooltip from '@src/components/Tooltip'
import { useApp } from '@src/lib/boot'
import type { Command } from '@src/lib/commandTypes'
import {
  createRowUserBinding,
  findKeybindingConflict,
  formatKeybindingConflict,
  getKeybindingRows,
  type KeybindingRow,
  normalizeVisibleKeymapWhen,
  serializeKeymapWhen,
} from '@src/lib/settings/components/keybindingRows'
import { ModifiedSettingButton } from '@src/lib/settings/components/ModifiedSettingButton'
import { useSettingsNavigation } from '@src/lib/settings/SettingsNavigation'
import { reportRejection } from '@src/lib/trap'
import { platform } from '@src/lib/utils'
import {
  type CommandScope,
  commandKey,
  commandScopesFacet,
  commandsFacet,
} from '@src/registry/contracts/commands'
import {
  BASE_KEYMAP_SCOPE,
  type ClickBinding,
  CODE_EDITOR_FOCUSED_KEYMAP_SCOPE,
  clickEventToKeymapChord,
  createUnbindBinding,
  getKeymapItemWhen,
  KEYMAP_SCHEMA_VERSION,
  type KeymapArguments,
  type KeymapBinding,
  type KeymapItem,
  type KeymapService,
  keymapBindingCanCollideWithTyping,
  keymapFacet,
  keymapService,
  normalizeEventKey,
  USER_KEYMAP_SOURCE,
} from '@src/registry/contracts/keymap'
import Fuse from 'fuse.js'
import {
  type ForwardedRef,
  forwardRef,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

type AllKeybindingsFieldsProps = object

type SearchOption = {
  id: string
  title: string
  description?: string
}

const keymapModifierDisplay: Record<string, string> = {
  alt: 'Alt',
  cmd: 'Command',
  command: 'Command',
  control: 'Control',
  ctrl: 'Control',
  meta: 'Meta',
  mod: platform() === 'macos' ? 'Command' : 'Control',
  option: 'Option',
  shift: 'Shift',
}

const iconButtonClassName =
  'relative inline-flex h-6 w-6 items-center justify-center rounded border border-transparent bg-transparent p-0 text-chalkboard-70 hover:border-chalkboard-30 hover:bg-chalkboard-20 dark:text-chalkboard-30 dark:hover:border-chalkboard-70 dark:hover:bg-chalkboard-80'

export const AllKeybindingsFields = forwardRef(
  (
    _props: AllKeybindingsFieldsProps,
    scrollRef: ForwardedRef<HTMLDivElement>
  ) => {
    useSignals()
    const { registry } = useApp()
    const { section, select } = useSettingsNavigation()
    const keymap = registry.optional(keymapService)
    const contributedKeymap = registry.observe(keymapFacet).value
    const commands = registry.observe(commandsFacet).value
    const commandScopes = registry.observe(commandScopesFacet).value
    const persistedKeymap = keymap?.persistedKeymap.value ?? {
      version: KEYMAP_SCHEMA_VERSION,
      bindings: [],
    }
    const commandOptions = useMemo(
      () => createCommandSearchOptions(commands, contributedKeymap.items),
      [commands, contributedKeymap.items]
    )
    const scopeOptions = useMemo(
      () => createScopeSearchOptions(commandScopes),
      [commandScopes]
    )
    const rows = getKeybindingRows(
      contributedKeymap.items,
      persistedKeymap.bindings
    )
    const { current: keys } = useRef(new WeakMap<readonly string[], number>())
    const nextKey = useRef(0)
    function rowKey({ id, state, keystrokes }: KeybindingRow) {
      if (state !== 'user') return id
      if (!keys.has(keystrokes)) keys.set(keystrokes, nextKey.current++)
      return `user:${keys.get(keystrokes)}`
    }
    const [isAdding, setIsAdding] = useState(false)

    const saveBindings = (bindings: readonly KeymapBinding[]) => {
      if (bindings.length < persistedKeymap.bindings.length) {
        const match = rows.find((row) => row.id === section.target)
        if (match?.state === 'user' && match.userBindingIndex !== undefined) {
          const index = bindings.indexOf(
            persistedKeymap.bindings[match.userBindingIndex]
          )
          const row = getKeybindingRows(contributedKeymap.items, bindings).find(
            (item) => item.userBindingIndex === index
          )
          select({ tab: 'keybindings', target: row?.id })
        }
      }
      keymap
        ?.savePersistedKeymap({
          ...persistedKeymap,
          bindings,
        })
        .catch(reportRejection)
    }

    return (
      <div className="relative min-h-0">
        <div ref={scrollRef} className="flex h-full flex-col gap-3 px-2 pr-4">
          <div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="px-2 py-1 text-sm flex gap-1 pl-0.5 pr-2"
                onClick={() => setIsAdding(true)}
              >
                <CustomIcon className="w-5 h-5" name="plus" />
                Add keybinding
              </button>
              <button
                type="button"
                className="px-2 py-1 text-sm flex gap-1 pl-0.5 pr-2 disabled:pointer-events-none disabled:opacity-40"
                disabled={persistedKeymap.bindings.length === 0}
                onClick={() => saveBindings([])}
              >
                <CustomIcon className="w-5 h-5" name="refresh" />
                Reset all
              </button>
            </div>
          </div>
          <div className="overflow-auto pb-16">
            <table className="w-full min-w-[920px] border-collapse text-left">
              <thead className="sticky top-0 z-10 bg-default">
                <tr className="border-0 border-b border-solid b-4 text-xs text-2">
                  <th className="px-2 py-2 font-medium">Title</th>
                  <th className="px-2 py-2 font-medium">Keystrokes</th>
                  <th className="px-2 py-2 font-medium">Arguments</th>
                  <th className="px-2 py-2 font-medium">When</th>
                  <th className="px-2 py-2 font-medium">Source</th>
                </tr>
              </thead>
              <tbody>
                {isAdding && (
                  <NewKeybindingRow
                    keymap={keymap}
                    rows={rows}
                    commandOptions={commandOptions}
                    scopeOptions={scopeOptions}
                    onCancel={() => setIsAdding(false)}
                    onSave={(binding) => {
                      saveBindings([...persistedKeymap.bindings, binding])
                      setIsAdding(false)
                    }}
                  />
                )}
                {rows.map((row) => (
                  <KeybindingTableRow
                    key={rowKey(row)}
                    row={row}
                    rows={rows}
                    keymap={keymap}
                    scopeOptions={scopeOptions}
                    isHighlighted={section.target === row.id}
                    onSaveBinding={(binding, index) => {
                      if (index === undefined) {
                        saveBindings([...persistedKeymap.bindings, binding])
                        return
                      }

                      saveBindings(
                        persistedKeymap.bindings.map((existing, i) =>
                          i === index ? binding : existing
                        )
                      )
                    }}
                    onRemoveBinding={(index) => {
                      saveBindings(
                        persistedKeymap.bindings.filter(
                          (_binding, i) => i !== index
                        )
                      )
                    }}
                    onAppendBinding={(binding) => {
                      saveBindings([...persistedKeymap.bindings, binding])
                    }}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    )
  }
)

function KeybindingTableRow({
  row,
  rows,
  keymap,
  scopeOptions,
  isHighlighted,
  onSaveBinding,
  onRemoveBinding,
  onAppendBinding,
}: {
  row: KeybindingRow
  rows: readonly KeybindingRow[]
  keymap: KeymapService | undefined
  scopeOptions: readonly SearchOption[]
  isHighlighted: boolean
  onSaveBinding: (binding: KeymapBinding, index?: number) => void
  onRemoveBinding: (index: number) => void
  onAppendBinding: (binding: KeymapBinding) => void
}) {
  const [draftKeystrokes, setDraftKeystrokes] = useState<
    readonly string[] | null
  >(null)
  const [isListening, setIsListening] = useState(false)
  const isEditing = draftKeystrokes !== null
  const clickBinding = row.appItem?.pointer
  const visibleKeystrokes = draftKeystrokes ?? row.keystrokes
  const isUnbound = row.state === 'unbound'
  const visibleBinding = {
    command: row.command,
    keystrokes: visibleKeystrokes,
    when: row.when,
  }
  const conflict = findKeybindingConflict(rows, {
    id: row.id,
    keystrokes: visibleKeystrokes,
    when: row.when,
  })
  const showsTypingCollisionWarning =
    !isUnbound && keymapBindingCanCollideWithTyping(visibleBinding)

  const saveDraftKeystrokes = () => {
    if (!draftKeystrokes || draftKeystrokes.length === 0) {
      return
    }

    const binding = createRowUserBinding(row, draftKeystrokes, row.when)
    onSaveBinding(binding, row.userBindingIndex)
    setDraftKeystrokes(null)
  }

  const saveWhen = (when: readonly string[]) => {
    onSaveBinding(
      createRowUserBinding(row, row.keystrokes, when),
      row.userBindingIndex
    )
  }

  const deleteOrUnbind = () => {
    if (row.state === 'user' && row.userBindingIndex !== undefined) {
      onRemoveBinding(row.userBindingIndex)
      return
    }

    if (
      row.state === 'override' &&
      row.appItem &&
      row.userBindingIndex !== undefined
    ) {
      onSaveBinding(createUnbindBinding(row.appItem), row.userBindingIndex)
      return
    }

    if (row.state === 'app' && row.appItem) {
      onAppendBinding(createUnbindBinding(row.appItem))
    }
  }

  const restore = () => {
    if (row.userBindingIndex !== undefined) {
      onRemoveBinding(row.userBindingIndex)
    }
  }

  return (
    <tr
      id={row.id}
      className={
        'group border-0 border-b border-solid border-chalkboard-20 align-top dark:border-chalkboard-90 ' +
        (isHighlighted ? 'bg-primary/5 dark:bg-chalkboard-90' : '')
      }
    >
      <td className="px-2 py-3">
        <div className="flex min-w-48 items-center gap-2">
          <h3 className="m-0 text-sm font-medium capitalize">{row.title}</h3>
          {row.state === 'override' && (
            <ModifiedSettingButton
              title={row.title}
              resetLabel="Restore default keybinding"
              onReset={restore}
            />
          )}
          {isUnbound && <StateChip>Unbound</StateChip>}
        </div>
        <code className="block font-mono text-[11px] leading-4 text-2">
          {row.command}
        </code>
      </td>
      <td className="px-2 py-3">
        {isUnbound ? (
          <span className="text-sm text-chalkboard-50">-</span>
        ) : (
          <div className="flex min-w-44 flex-wrap items-center">
            <KeystrokesField
              clickBinding={clickBinding}
              keymap={keymap}
              value={visibleKeystrokes}
              isListening={isEditing && isListening}
              onStartListening={() => {
                setDraftKeystrokes([])
                setIsListening(true)
              }}
              onStopListening={() => setIsListening(false)}
              onChange={setDraftKeystrokes}
            />
            {isEditing && (
              <>
                <IconButton
                  label="Save keybinding"
                  icon="checkmark"
                  alwaysVisible
                  disabled={!draftKeystrokes || draftKeystrokes.length === 0}
                  onClick={saveDraftKeystrokes}
                />
                <IconButton
                  label="Cancel keybinding edit"
                  icon="close"
                  alwaysVisible
                  onClick={() => setDraftKeystrokes(null)}
                />
              </>
            )}
            {conflict && (
              <WarningChip>{formatKeybindingConflict(conflict)}</WarningChip>
            )}
          </div>
        )}
      </td>
      <td className="max-w-64 break-all px-2 py-3 font-mono text-xs">
        {formatArguments(row.arguments)}
      </td>
      <td className="px-2 py-3">
        <WhenField
          value={getKeymapItemWhen(row)}
          options={scopeOptions}
          readOnly={isUnbound || Boolean(clickBinding)}
          hasTypingCollision={showsTypingCollisionWarning}
          onChange={saveWhen}
        />
      </td>
      <td className="px-2 py-3">
        <div className="flex min-w-36 items-center justify-between gap-2">
          <span className="text-sm">{row.source}</span>
          <div className="flex items-center gap-1">
            {isUnbound && (
              <IconButton
                label="Restore default keybinding"
                icon="refresh"
                onClick={restore}
              />
            )}
            {row.state !== 'unbound' && (
              <IconButton
                label={
                  row.state === 'user'
                    ? 'Delete user keybinding'
                    : 'Unbind keybinding'
                }
                icon="trash"
                onClick={deleteOrUnbind}
              />
            )}
          </div>
        </div>
      </td>
    </tr>
  )
}

function NewKeybindingRow({
  keymap,
  rows,
  commandOptions,
  scopeOptions,
  onCancel,
  onSave,
}: {
  keymap: KeymapService | undefined
  rows: readonly KeybindingRow[]
  commandOptions: readonly SearchOption[]
  scopeOptions: readonly SearchOption[]
  onCancel: () => void
  onSave: (binding: KeymapBinding) => void
}) {
  const [command, setCommand] = useState('')
  const [title, setTitle] = useState('')
  const [keystrokes, setKeystrokes] = useState<readonly string[]>([])
  const [argumentsText, setArgumentsText] = useState('')
  const [when, setWhen] = useState<readonly string[]>([BASE_KEYMAP_SCOPE])
  const [isListening, setIsListening] = useState(false)
  const clickBinding = rows.find((row) => row.command === command)?.appItem
    ?.pointer
  const [error, setError] = useState<{
    field: 'command' | 'keystrokes' | 'arguments'
    message: string
  } | null>(null)
  const conflict = findKeybindingConflict(rows, { keystrokes, when })
  const showsTypingCollisionWarning = keymapBindingCanCollideWithTyping({
    command,
    keystrokes,
    when,
  })

  const save = () => {
    setError(null)
    if (!command.trim()) {
      setError({ field: 'command', message: 'Action is required.' })
      return
    }
    if (keystrokes.length === 0) {
      setError({ field: 'keystrokes', message: 'Keystrokes are required.' })
      return
    }

    const parsedArguments = clickBinding
      ? undefined
      : parseArgumentsInput(argumentsText)
    if (parsedArguments instanceof Error) {
      setError({ field: 'arguments', message: parsedArguments.message })
      return
    }

    onSave({
      command: command.trim(),
      title: title.trim() || undefined,
      keystrokes,
      arguments: parsedArguments,
      when: serializeKeymapWhen(when),
    })
  }

  return (
    <tr className="border-0 border-b border-solid border-primary/40 align-top bg-primary/5 dark:bg-primary/10">
      <td className="px-2 py-3">
        <input
          className="studio-field w-48 text-sm font-medium block"
          value={title}
          placeholder="Title"
          onChange={(event) => setTitle(event.target.value)}
        />
        <SearchableTextField
          className="w-64 font-mono text-[11px] leading-4"
          value={command}
          placeholder="command.id"
          options={commandOptions}
          hasError={error?.field === 'command'}
          onChange={(next) => {
            const nextItem = rows.find((row) => row.command === next)?.appItem
            if (nextItem?.pointer !== clickBinding) {
              setKeystrokes([])
              setWhen(
                nextItem?.pointer
                  ? getKeymapItemWhen(nextItem)
                  : [BASE_KEYMAP_SCOPE]
              )
            }
            setCommand(next)
          }}
        />
        {error?.field === 'command' && (
          <p className="m-0 mt-1 text-xs text-destroy-80">{error.message}</p>
        )}
      </td>
      <td className="px-2 py-3">
        <KeystrokesField
          clickBinding={clickBinding}
          keymap={keymap}
          value={keystrokes}
          isListening={isListening}
          onStartListening={() => {
            setKeystrokes([])
            setIsListening(true)
          }}
          onStopListening={() => setIsListening(false)}
          onChange={setKeystrokes}
        />
        {error?.field === 'keystrokes' && (
          <p className="m-0 mt-1 text-xs text-destroy-80">{error.message}</p>
        )}
        {conflict && (
          <WarningChip>{formatKeybindingConflict(conflict)}</WarningChip>
        )}
      </td>
      <td className="px-2 py-3">
        <textarea
          className="studio-field min-h-8 w-48 resize-y font-mono text-xs"
          value={argumentsText}
          placeholder='{"tab":"project"}'
          disabled={Boolean(clickBinding)}
          onChange={(event) => setArgumentsText(event.target.value)}
        />
        {error?.field === 'arguments' && (
          <p className="m-0 mt-1 text-xs text-destroy-80">{error.message}</p>
        )}
      </td>
      <td className="px-2 py-3">
        <WhenField
          value={when}
          options={scopeOptions}
          readOnly={Boolean(clickBinding)}
          hasTypingCollision={showsTypingCollisionWarning}
          onChange={setWhen}
        />
      </td>
      <td className="px-2 py-3">
        <div className="flex min-w-28 items-center justify-between gap-2">
          <span className="text-sm">{USER_KEYMAP_SOURCE}</span>
          <div className="flex gap-1">
            <IconButton
              label="Save keybinding"
              icon="checkmark"
              alwaysVisible
              onClick={save}
            />
            <IconButton
              label="Cancel new keybinding"
              icon="close"
              alwaysVisible
              onClick={onCancel}
            />
          </div>
        </div>
      </td>
    </tr>
  )
}

function containsNullArgument(value: KeymapArguments): boolean {
  return (
    value === null ||
    (typeof value === 'object' &&
      Object.values(value).some(containsNullArgument))
  )
}

function parseArgumentsInput(
  value: string
): KeymapArguments | undefined | Error {
  if (!value.trim()) {
    return undefined
  }

  try {
    const parsed = JSON.parse(value) as KeymapArguments
    return containsNullArgument(parsed)
      ? new Error('Keybinding arguments cannot contain null.')
      : parsed
  } catch {
    return new Error('Arguments must be valid JSON.')
  }
}

function SearchableTextField({
  value,
  placeholder,
  options,
  className,
  hasError = false,
  onChange,
}: {
  value: string
  placeholder: string
  options: readonly SearchOption[]
  className?: string
  hasError?: boolean
  onChange: (value: string) => void
}) {
  const [query, setQuery] = useState('')
  const fuse = useMemo(
    () =>
      new Fuse(options, {
        keys: ['id', 'title', 'description'],
        includeScore: true,
      }),
    [options]
  )
  const filteredOptions = query.trim()
    ? fuse.search(query).map((result) => result.item)
    : options.slice(0, 8)

  return (
    <Combobox
      value={value}
      onChange={(nextValue: string) => {
        onChange(nextValue)
        setQuery('')
      }}
    >
      <div className="relative">
        <Combobox.Input
          className={`${className ?? ''} studio-field ${
            hasError
              ? 'rounded border border-destroy-50 px-1 dark:border-destroy-60'
              : ''
          }`}
          displayValue={(selectedValue: string) => selectedValue}
          placeholder={placeholder}
          onChange={(event) => {
            setQuery(event.target.value)
            onChange(event.target.value)
          }}
        />
        {filteredOptions.length > 0 && (
          <Combobox.Options className="absolute left-0 top-full z-50 mt-1 max-h-64 min-w-full overflow-y-auto studio-menu">
            {filteredOptions.map((option) => (
              <Combobox.Option
                key={option.id}
                value={option.id}
                className="flex cursor-pointer flex-col gap-1 px-2 py-1.5"
              >
                <span className="text-xs font-medium">{option.title}</span>
                <span className="font-mono text-[11px] text-2">
                  {option.id}
                </span>
                {option.description && (
                  <span className="line-clamp-2 text-[11px] text-2">
                    {option.description}
                  </span>
                )}
              </Combobox.Option>
            ))}
          </Combobox.Options>
        )}
      </div>
    </Combobox>
  )
}

function createCommandSearchOptions(
  commands: readonly Command[],
  keymapItems: readonly KeymapItem[]
): SearchOption[] {
  const commandOptions = commands.map((command) => {
    const id = commandKey(command)
    return {
      id,
      title: command.displayName ?? String(command.name),
      description: command.description ?? command.groupId,
    }
  })
  const keymapCommandOptions = keymapItems
    .filter((item) => !item.hidden)
    .map((item) => ({
      id: item.command,
      title: item.title,
      description: item.command,
    }))

  return dedupeSearchOptions([...commandOptions, ...keymapCommandOptions])
}

function createScopeSearchOptions(scopes: readonly CommandScope[]) {
  return dedupeSearchOptions(
    scopes
      .filter((scope) => scope.id !== BASE_KEYMAP_SCOPE)
      .map((scope) => ({
        id: scope.id,
        title: scope.displayName,
      }))
  )
}

function dedupeSearchOptions(options: readonly SearchOption[]) {
  return [
    ...new Map(options.map((option) => [option.id, option])).values(),
  ].toSorted((a, b) => a.title.localeCompare(b.title))
}

function WhenField({
  value,
  options,
  readOnly = false,
  hasTypingCollision = false,
  onChange,
}: {
  value: readonly string[]
  options: readonly SearchOption[]
  readOnly?: boolean
  hasTypingCollision?: boolean
  onChange: (value: readonly string[]) => void
}) {
  const [query, setQuery] = useState('')
  const fuse = useMemo(
    () =>
      new Fuse(options, {
        keys: ['id', 'title', 'description'],
        includeScore: true,
      }),
    [options]
  )
  const contexts = normalizeVisibleKeymapWhen(value)
  const filteredOptions = (
    query.trim() ? fuse.search(query).map((result) => result.item) : options
  )
    .filter((option) => !contexts.includes(option.id))
    .slice(0, 8)

  const addContext = (context: string) => {
    const nextContext = context.trim()
    if (!nextContext || contexts.includes(nextContext)) {
      setQuery('')
      return
    }

    onChange(
      contexts.length === 1 && contexts[0] === BASE_KEYMAP_SCOPE
        ? [nextContext]
        : [...contexts, nextContext]
    )
    setQuery('')
  }

  return (
    <div className="flex min-w-48 flex-wrap items-center gap-1.5">
      {contexts.map((context) => {
        const isTypingCollision =
          hasTypingCollision &&
          (context === BASE_KEYMAP_SCOPE ||
            context === CODE_EDITOR_FOCUSED_KEYMAP_SCOPE)
        const chipClassName = isTypingCollision
          ? 'inline-flex items-center gap-1 rounded border border-destroy-50 bg-destroy-10 px-1.5 py-0.5 text-xs text-destroy-80 dark:border-destroy-60 dark:bg-destroy-80/20 dark:text-destroy-30'
          : 'inline-flex items-center gap-1 rounded bg-2 px-1.5 py-0.5 text-[11px] leading-[14px] text-2'
        const removeButtonClassName = isTypingCollision
          ? 'm-0 border-0 bg-transparent p-0 text-destroy-80 dark:text-destroy-30'
          : 'm-0 border-0 bg-transparent p-0 text-2 hover:text-default'

        return (
          <span key={context} className={`relative ${chipClassName}`}>
            {formatScopeLabel(context, options)}
            {!readOnly && context !== BASE_KEYMAP_SCOPE && (
              <button
                type="button"
                className={removeButtonClassName}
                aria-label={`Remove ${context} condition`}
                onClick={() =>
                  onChange(contexts.filter((existing) => existing !== context))
                }
              >
                <CustomIcon name="close" className="h-3 w-3" />
              </button>
            )}
            {isTypingCollision && (
              <Tooltip position="top-right">
                Keystrokes will interfere with typing in code editor. Use the
                code-editor-not-focused condition to run this only outside the
                editor.
              </Tooltip>
            )}
          </span>
        )
      })}
      {!readOnly && (
        <Combobox value="" onChange={addContext}>
          <div className="relative">
            <Combobox.Input
              className="studio-field w-28 text-xs"
              displayValue={() => query}
              placeholder="Add context"
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  addContext(query)
                }
              }}
            />
            {filteredOptions.length > 0 && (
              <Combobox.Options className="absolute left-0 top-full z-50 mt-1 max-h-64 min-w-44 overflow-y-auto studio-menu">
                {filteredOptions.map((option) => (
                  <Combobox.Option
                    key={option.id}
                    value={option.id}
                    className="flex cursor-pointer flex-col gap-1 px-2 py-1.5"
                  >
                    <span className="text-xs font-medium">{option.title}</span>
                    <span className="font-mono text-[11px] text-2">
                      {option.id}
                    </span>
                  </Combobox.Option>
                ))}
              </Combobox.Options>
            )}
          </div>
        </Combobox>
      )}
    </div>
  )
}

function KeystrokesField({
  clickBinding,
  keymap,
  value,
  isListening,
  onStartListening,
  onStopListening,
  onChange,
}: {
  clickBinding: ClickBinding | undefined
  keymap: KeymapService | undefined
  value: readonly string[]
  isListening: boolean
  onStartListening: () => void
  onStopListening?: () => void
  onChange: (value: readonly string[]) => void
}) {
  useEffect(() => {
    if (!isListening) {
      return
    }

    const resumeListening = keymap?.suspendListening()
    const handleKeyDown = (event: KeyboardEvent) => {
      const chord = keyboardEventToKeymapChord(event)
      if (!chord) {
        return
      }

      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
      if (!event.repeat) {
        onChange([...value, chord])
      }
    }

    if (!clickBinding) {
      window.addEventListener('keydown', handleKeyDown, { capture: true })
    }

    return () => {
      window.removeEventListener('keydown', handleKeyDown, { capture: true })
      resumeListening?.()
    }
  }, [clickBinding, isListening, keymap, onChange, value])

  return (
    <button
      type="button"
      className={`flex min-h-8 min-w-36 flex-wrap items-center gap-1.5 rounded-md border-none px-1 py-1 text-left focus-visible:ring-2 focus-visible:ring-primary ${isListening ? 'bg-primary/5 ring-1 ring-primary' : 'hover:ring-1 hover:ring-[color-mix(in_srgb,var(--primary)_82%,black)]'}`}
      onClick={() => {
        if (!isListening || !clickBinding) {
          onStartListening()
        }
      }}
      onPointerDown={(event) => {
        if (
          clickBinding &&
          isListening &&
          clickBinding.buttons.includes(event.button)
        ) {
          const chord = clickEventToKeymapChord(event.nativeEvent)
          if (chord) onChange([chord])
        }
      }}
      onContextMenu={(event) => {
        if (clickBinding && isListening) event.preventDefault()
      }}
      onBlur={onStopListening}
    >
      {value.length > 0 ? (
        value.map((chord, index) => (
          <kbd
            key={`${chord}-${index}`}
            className="rounded border b-4 bg-2 px-1.5 py-0.5 font-mono text-xs leading-4 text-default"
          >
            {formatKeymapChord(chord)}
          </kbd>
        ))
      ) : (
        <span className="text-xs text-chalkboard-60 dark:text-chalkboard-50">
          {isListening
            ? clickBinding
              ? 'Click here with any modifiers'
              : 'Press keys...'
            : 'Click to record'}
        </span>
      )}
    </button>
  )
}

function StateChip({ children }: React.PropsWithChildren) {
  return (
    <span className="rounded border border-chalkboard-30 px-1.5 py-0.5 text-xs text-chalkboard-60 dark:border-chalkboard-70 dark:text-chalkboard-40">
      {children}
    </span>
  )
}

function WarningChip({ children }: React.PropsWithChildren) {
  return (
    <span className="mt-1 rounded border border-destroy-50 bg-destroy-10 px-1.5 py-0.5 text-xs text-destroy-80 dark:border-destroy-60 dark:bg-destroy-80/20 dark:text-destroy-30">
      {children}
    </span>
  )
}

function formatScopeLabel(scope: string, options: readonly SearchOption[]) {
  if (scope === BASE_KEYMAP_SCOPE) {
    return 'Base'
  }

  return options.find((option) => option.id === scope)?.title ?? scope
}

function IconButton({
  label,
  icon,
  alwaysVisible = false,
  disabled,
  onClick,
}: {
  label: string
  icon: 'checkmark' | 'close' | 'refresh' | 'trash'
  alwaysVisible?: boolean
  disabled?: boolean
  onClick: () => void
}) {
  const visibilityClassName = alwaysVisible
    ? 'opacity-100'
    : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
  return (
    <button
      type="button"
      aria-label={label}
      className={`${iconButtonClassName} ${visibilityClassName} disabled:pointer-events-none disabled:opacity-30`}
      disabled={disabled}
      onClick={onClick}
    >
      <CustomIcon name={icon} className="h-4 w-4" />
      <Tooltip position="top-right">{label}</Tooltip>
    </button>
  )
}

function formatArguments(args: KeymapArguments | undefined) {
  if (args === undefined) {
    return '-'
  }

  return JSON.stringify(args)
}

function formatKeymapChord(chord: string) {
  return chord
    .split('+')
    .map((part) => formatKeymapChordPart(part.trim()))
    .join('+')
}

function formatKeymapChordPart(part: string) {
  const normalized = part.toLowerCase()
  const modifierDisplay = keymapModifierDisplay[normalized]
  if (modifierDisplay) {
    return modifierDisplay
  }

  if (normalized === 'click') return 'Click'

  if (normalized.length === 1 && /[a-z]/.test(normalized)) {
    return normalized.toUpperCase()
  }

  return part
}

function keyboardEventToKeymapChord(event: KeyboardEvent) {
  if (isModifierKey(event.key)) {
    return null
  }

  const key = normalizeEventKey(event)
  if (!key) {
    return null
  }

  const parts: string[] = []
  const usesMod = isMacPlatform() ? event.metaKey : event.ctrlKey

  if (usesMod) {
    parts.push('mod')
  } else {
    if (event.ctrlKey) {
      parts.push('ctrl')
    }
    if (event.metaKey) {
      parts.push('meta')
    }
  }

  if (event.altKey) {
    parts.push('alt')
  }
  if (event.shiftKey) {
    parts.push('shift')
  }
  parts.push(key)

  return parts.join('+')
}

function isModifierKey(key: string) {
  return key === 'Control' || key === 'Meta' || key === 'Shift' || key === 'Alt'
}

function isMacPlatform() {
  if (typeof navigator === 'undefined') {
    return false
  }

  return /mac|iphone|ipad|ipod/i.test(navigator.platform)
}
