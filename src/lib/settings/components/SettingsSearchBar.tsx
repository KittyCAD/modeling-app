import { Combobox } from '@headlessui/react'
import { useSignalEffect } from '@preact/signals-react'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import { getKeybindingRows } from '@src/lib/settings/components/keybindingRows'
import { noAutofillInputProps } from '@src/lib/autofill'
import { useApp } from '@src/lib/boot'
import { settingsSearchFocusRequest } from '@src/lib/searchFocusRequests'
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
  pluginPages,
  zookeeperPreferences,
} from '@src/lib/settings/preferences'
import {
  useZookeeperAccount,
  useSettingsPages,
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
  const { accountId } = useZookeeperAccount()
  const { categories, preferences: pluginPreferences } =
    useSettingsPages(hasOpenProject)
  const settingsAsSearchable: SettingsSearchItem[] = [
    ...categories.flatMap(({ name: category, fields, title, group }) =>
      fields.map(
        ([name, setting]): SettingsSearchItem => ({
          category: title ?? formatSettingsLabel(category),
          name: group ? `${category}.${name}` : name,
          description: setting.description ?? '',
          displayName: setting.title ?? formatSettingsLabel(name),
          level:
            hasOpenProject && setting.hideOnLevel !== 'project'
              ? 'project'
              : 'user',
        })
      )
    ),
    ...pluginPreferences.map(
      ({ id, page, plugin: { title, description } }) => ({
        category: pluginPages[page],
        name: id,
        description,
        displayName: title,
        level: page,
      })
    ),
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
  ]
  return (
    <SettingsCombobox
      keybinding={keybinding}
      settingsAsSearchable={settingsAsSearchable}
    />
  )
}

// Keep the Fuse index stable while typing. A new catalog arrives when a
// plugin changes, a preference changes visibility or keybindings are edited.
function SettingsCombobox({
  keybinding,
  settingsAsSearchable,
}: {
  keybinding?: string
  settingsAsSearchable: SettingsSearchItem[]
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const lastHandledFocusRequest = useRef(settingsSearchFocusRequest.peek())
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
  const fuse = useMemo(
    () =>
      new Fuse(settingsAsSearchable, {
        keys: ['category', 'displayName', 'description'],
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
    setQuery('')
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
        <Combobox.Options className="studio-menu absolute top-full mt-2 left-0 w-[min(25rem,85vw)] overflow-y-auto z-50 max-h-[min(24rem,55vh)] cursor-pointer">
          {query && searchResults.length === 0 && (
            <p className="p-3 text-sm text-2" role="status">
              No matching settings
            </p>
          )}
          {searchResults.map((option) => (
            <Combobox.Option
              key={`${option.category}-${option.name}-${option.level}`}
              value={option}
              className="flex flex-col items-start gap-2 px-4 py-2"
            >
              <p className="flex-grow text-sm capitalize m-0 leading-none">
                {option.category} · {option.displayName}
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
