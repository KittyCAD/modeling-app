import { Combobox } from '@headlessui/react'
import { useSignalEffect } from '@preact/signals-react'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import { getKeybindingRows } from '@src/lib/settings/components/keybindingRows'
import { noAutofillInputProps } from '@src/lib/autofill'
import { useApp } from '@src/lib/boot'
import { settingsSearchFocusRequest } from '@src/lib/searchFocusRequests'
import type { Setting } from '@src/lib/settings/Setting'
import type { SettingsLevel } from '@src/lib/settings/settingsTypes'
import { formatSettingsLabel } from '@src/lib/settings/settingsUtils'
import {
  type CommandScope,
  commandScopesFacet,
} from '@src/registry/contracts/commands'
import {
  getKeymapItemWhen,
  KEYMAP_SCHEMA_VERSION,
  keymapFacet,
  keymapService,
} from '@src/registry/contracts/keymap'
import {
  availableCategories,
  zookeeperPreferences,
} from '@src/lib/settings/preferences'
import {
  usePreferenceInputs,
  useZookeeperAccount,
  usePluginPreferences,
} from '@src/lib/settings/components/usePreferences'
import Fuse from 'fuse.js'
import { useMemo, useRef, useState } from 'react'
import { useSettingsNavigation } from '@src/lib/settings/SettingsNavigation'

import type { SettingsTab } from '@src/lib/settings/navigation'

interface SettingsSearchBarProps {
  keybinding?: string
  hasOpenProject: boolean
}

export type SettingsSearchItem = {
  name: string
  displayName: string
  description: string
  optionNames?: string[]
  category: string
  level: SettingsTab
}

export function SettingsSearchBar({
  keybinding,
  hasOpenProject,
}: SettingsSearchBarProps) {
  useSignals()
  const { registry } = useApp()
  const keymap = registry.optional(keymapService)
  const contributedKeymap = registry.observe(keymapFacet).value
  const persistedKeymap = keymap?.persistedKeymap.value ?? {
    version: KEYMAP_SCHEMA_VERSION,
    bindings: [],
  }
  const keybindingRows = useMemo(
    () => getKeybindingRows(contributedKeymap.items, persistedKeymap.bindings),
    [contributedKeymap.items, persistedKeymap.bindings]
  )
  const commandScopes = registry.observe(commandScopesFacet).value
  const inputRef = useRef<HTMLInputElement>(null)
  const lastHandledFocusRequest = useRef(settingsSearchFocusRequest.value)
  useSignalEffect(() => {
    const request = settingsSearchFocusRequest.value
    if (request === lastHandledFocusRequest.current) {
      return
    }
    lastHandledFocusRequest.current = request
    inputRef.current?.focus()
  })
  const { select } = useSettingsNavigation()
  const [query, setQuery] = useState('')
  const { accountId } = useZookeeperAccount()
  const inputs = usePreferenceInputs()
  const { context: settingsValues, hasFeature } = inputs
  const pluginPreferences = usePluginPreferences(inputs)
  const levels = useMemo<SettingsLevel[]>(
    () => (hasOpenProject ? ['project', 'user'] : ['user']),
    [hasOpenProject]
  )
  const settingsAsSearchable: SettingsSearchItem[] = useMemo(
    () => [
      ...levels.flatMap((level) =>
        availableCategories(settingsValues, level, hasFeature).flatMap(
          ({ name: category, fields }) =>
            fields.map(([name, setting]: [string, Setting]) => {
              const options =
                setting.commandConfig?.inputType === 'options'
                  ? setting.commandConfig.options
                  : undefined
              return {
                category: formatSettingsLabel(category),
                name,
                description: setting.description ?? '',
                displayName: setting.title ?? formatSettingsLabel(name),
                optionNames: (typeof options === 'function'
                  ? options({ argumentsToSubmit: { level } }, settingsValues)
                  : options
                )?.map((option) => option.name),
                level,
              }
            })
        )
      ),
      ...pluginPreferences.map(({ id, plugin: { title, description } }) => ({
        category: 'Plugins',
        name: id,
        description,
        displayName: title,
        level: 'plugins' as const,
      })),
      {
        name: 'settings-about',
        category: 'About Design Studio',
        displayName: 'App version',
        description: '',
        level: 'user' as const,
      },
      ...levels.map((level) => ({
        name: 'settings-resets',
        category: 'Resets',
        displayName: `Reset ${level}-Level Settings`,
        description: 'Reset Layout or reset settings',
        level,
      })),
      ...(accountId ? zookeeperPreferences : []),
      ...keybindingRows.map(
        (keybinding) =>
          ({
            name: keybinding.id,
            displayName: keybinding.title,
            description:
              keybinding.state === 'unbound'
                ? `Unbound - ${keybinding.command}`
                : keybinding.command,
            category: formatKeymapSearchCategory(keybinding, commandScopes),
            level: 'keybindings',
          }) satisfies SettingsSearchItem
      ),
    ],
    [
      settingsValues,
      keybindingRows,
      commandScopes,
      levels,
      hasFeature,
      pluginPreferences,
      accountId,
    ]
  )
  const fuse = useMemo(
    () =>
      new Fuse(settingsAsSearchable, {
        keys: ['category', 'displayName', 'description', 'optionNames'],
        includeScore: true,
      }),
    [settingsAsSearchable]
  )
  const searchResults = useMemo(
    () =>
      query.length > 0
        ? fuse.search(query).map((result) => result.item)
        : settingsAsSearchable,
    [fuse, query, settingsAsSearchable]
  )

  function handleSelection({ level, name }: SettingsSearchItem) {
    select({ tab: level, target: name })
  }

  return (
    <Combobox onChange={handleSelection}>
      <div className="relative">
        <div className="studio-field flex items-center gap-2 py-0.5 pr-1 pl-2 border-solid border">
          <Combobox.Input
            {...noAutofillInputProps}
            ref={inputRef}
            onChange={(event) => setQuery(event.target.value)}
            aria-label="Search settings"
            className="min-w-0 w-full bg-transparent focus:outline-none selection:bg-primary/20 dark:selection:bg-primary/40 dark:focus:outline-none"
            placeholder={
              keybinding ? `Search settings (${keybinding})` : 'Search settings'
            }
            autoFocus
          />
          <CustomIcon name="search" className="w-5 h-5 shrink-0 text-2" />
        </div>
        <Combobox.Options className="studio-menu absolute top-full mt-2 right-0 w-80 overflow-y-auto z-50 max-h-96 cursor-pointer">
          {searchResults?.map((option) => (
            <Combobox.Option
              key={`${option.category}-${option.name}-${option.level}`}
              value={option}
              className="flex flex-col items-start gap-2 px-4 py-2"
            >
              <p className="flex-grow text-base capitalize m-0 leading-none">
                {option.level} ·{' '}
                {option.level !== 'plugins' && `${option.category} · `}
                {option.displayName}
              </p>
              {option.description && (
                <p className="text-xs leading-tight text-2">
                  {option.description}
                </p>
              )}
            </Combobox.Option>
          ))}
        </Combobox.Options>
      </div>
    </Combobox>
  )
}

function formatKeymapSearchCategory(
  keybinding: Parameters<typeof getKeymapItemWhen>[0],
  commandScopes: readonly CommandScope[]
) {
  const commandScopesById = new Map(
    commandScopes.map((scope) => [scope.id, scope.displayName])
  )

  return getKeymapItemWhen(keybinding)
    .map((scope) => commandScopesById.get(scope) ?? formatSettingsLabel(scope))
    .join(', ')
}
