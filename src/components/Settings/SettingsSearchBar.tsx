import { Combobox } from '@headlessui/react'
import type { Feature } from '@kittycad/lib'
import { useSignalEffect } from '@preact/signals-react'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import { getKeybindingRows } from '@src/components/Settings/keybindingRows'
import { noAutofillInputProps } from '@src/lib/autofill'
import { useApp } from '@src/lib/boot'
import { settingsSearchFocusRequest } from '@src/lib/searchFocusRequests'
import type { SettingsLevel } from '@src/lib/settings/settingsTypes'
import {
  formatSettingsLabel,
  shouldHideSetting,
} from '@src/lib/settings/settingsUtils'
import { userFeaturesContextHas } from '@src/machines/userFeaturesMachine'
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
import Fuse from 'fuse.js'
import { useCallback, useMemo, useRef, useState } from 'react'
// eslint-disable-next-line zds/no-react-router-hooks -- URL-state migration: settings search publishes tab and hash (useLocation, useNavigate).
import { useLocation, useNavigate } from 'react-router-dom'

type ExtendedSettingsLevel = SettingsLevel | 'keybindings' | 'plugins'

interface SettingsSearchBarProps {
  keybinding?: string
  hasOpenProject: boolean
}

export type SettingsSearchItem = {
  name: string
  displayName: string
  description: string
  category: string
  level: ExtendedSettingsLevel
}

export function SettingsSearchBar({
  keybinding,
  hasOpenProject,
}: SettingsSearchBarProps) {
  useSignals()
  const { settings, registry, userFeatures } = useApp()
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
  const navigate = useNavigate()
  const location = useLocation()
  const [query, setQuery] = useState('')
  const settingsValues = settings.useSettings()
  const userFeaturesContext = userFeatures.useContext()
  const hasFeature = useCallback(
    (feature: Feature) =>
      userFeaturesContextHas(userFeaturesContext, feature, false),
    [userFeaturesContext]
  )
  const settingsAsSearchable: SettingsSearchItem[] = useMemo(
    () => [
      ...Object.entries(settingsValues).flatMap(
        ([category, categorySettings]) =>
          Object.entries(categorySettings).flatMap(([settingName, setting]) => {
            const s = setting
            return (
              hasOpenProject
                ? (['project', 'user'] satisfies SettingsLevel[])
                : (['user'] satisfies SettingsLevel[])
            )
              .filter(
                (l) => !shouldHideSetting(s, l, settingsValues, hasFeature)
              )
              .map((l) => ({
                category: formatSettingsLabel(category),
                name: settingName,
                description: s.description ?? '',
                displayName: s.title ?? formatSettingsLabel(settingName),
                level: category === 'plugins' ? ('plugins' as const) : l,
              }))
          })
      ),
      {
        name: 'zookeeperSimulations',
        displayName: 'Simulation permission',
        description: 'Ask, Always Allow or Never run simulations',
        category: 'Zookeeper',
        level: 'user',
      },
      {
        name: 'zookeeperInstructions',
        displayName: 'System prompt',
        description: 'Personal instructions and the default Zookeeper prompt',
        category: 'Zookeeper',
        level: 'user',
      },
      {
        name: 'zookeeperWorkspaces',
        displayName: 'Allow proactive Workspace changes',
        description: 'Switch Workspaces and arrange Areas',
        category: 'Zookeeper',
        level: 'user',
      },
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
    [settingsValues, keybindingRows, commandScopes, hasOpenProject, hasFeature]
  )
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
    const search = new URLSearchParams(location.search)
    search.set('tab', level)
    void navigate({
      search: `?${search}`,
      hash: `#${encodeURIComponent(name)}`,
    })
  }

  return (
    <Combobox onChange={handleSelection}>
      <div className="relative">
        <div className="flex items-center gap-2 py-0.5 pr-1 pl-2 rounded border-solid border border-primary/10 dark:border-chalkboard-80 focus-within:border-primary dark:focus-within:border-chalkboard-30">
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
          <CustomIcon
            name="search"
            className="w-5 h-5 shrink-0 rounded-sm bg-primary text-white"
          />
        </div>
        <Combobox.Options className="absolute top-full mt-2 right-0 w-80 overflow-y-auto z-50 max-h-96 cursor-pointer bg-chalkboard-10 dark:bg-chalkboard-100 border border-solid border-primary dark:border-chalkboard-30 rounded">
          {searchResults?.map((option) => (
            <Combobox.Option
              key={`${option.category}-${option.name}-${option.level}`}
              value={option}
              className="flex flex-col items-start gap-2 px-4 py-2 ui-active:bg-primary/10 dark:ui-active:bg-chalkboard-90"
            >
              <p className="flex-grow text-base capitalize m-0 leading-none">
                {option.level} ·{' '}
                {option.level !== 'plugins' && `${option.category} · `}
                {option.displayName}
              </p>
              {option.description && (
                <p className="text-xs leading-tight text-chalkboard-70 dark:text-chalkboard-50">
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
