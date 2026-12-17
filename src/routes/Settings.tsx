import { SettingsHeader } from '@src/components/Settings/SettingsHeader'
import { buildDialogReturnUrl } from '@src/lib/routePaths'
import { Dialog } from '@headlessui/react'
import { useSignals } from '@preact/signals-react/runtime'
import { PluginsList } from '@src/components/PluginList'
import { AllKeybindingsFields } from '@src/components/Settings/AllKeybindingsFields'
import { AllSettingsFields } from '@src/components/Settings/AllSettingsFields'
import { SettingRestartButton } from '@src/components/Settings/SettingRestartButton'
import { useApp } from '@src/lib/boot'
import { PATHS } from '@src/lib/paths'
import type { SettingsLevel } from '@src/lib/settings/settingsTypes'
import { platform } from '@src/lib/utils'
import {
  findKeymapItemForCommand,
  keymapKeystrokesDisplay,
  keymapScopesFacet,
  keymapService,
} from '@src/registry/contracts/keymap'
import { APP_COMMAND_IDS } from '@src/registry/extensions/commands/appCommands'
import { plugins } from 'plankton'
import { useCallback, useEffect, type ComponentType } from 'react'
import type { Setting } from '@src/lib/settings/Setting'
// eslint-disable-next-line zds/no-react-router-hooks -- URL-state migration: query-based tabs and hash-based scrolling (useLocation, useNavigate, useSearchParams).
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'

type SettingsTab = SettingsLevel | 'keybindings' | 'plugins'

function isSettingsTab(tab: string | null): tab is SettingsTab {
  return (
    tab === 'user' ||
    tab === 'project' ||
    tab === 'keybindings' ||
    tab === 'plugins'
  )
}

/** Legacy routes supply their project settings and engine-restart behavior. */
export const Settings = () => {
  useSignals()
  const app = useApp()
  const location = useLocation()
  const project = app.project?.projectIORefSignal.value
  return (
    <SettingsView
      projectPath={
        location.pathname.startsWith(`${PATHS.FILE}/`)
          ? project?.path
          : undefined
      }
      projectReadOnly={project?.readWriteAccess === false}
      RestartButton={SettingRestartButton}
    />
  )
}

/** Shared settings screen; project-level editing is available only for an owned project settings context. */
export const SettingsView = ({
  projectPath,
  projectReadOnly = false,
  RestartButton,
}: {
  projectPath: string | undefined
  projectReadOnly?: boolean
  RestartButton?: ComponentType<{ setting: Setting<unknown> }>
}) => {
  useSignals()
  const app = useApp()
  const keymap = app.registry.optional(keymapService)
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const close = () => {
    // This makes sure input texts are saved before closing the dialog (eg. default project name).
    if (document.activeElement instanceof HTMLInputElement) {
      document.activeElement.blur()
    }
    void navigate(
      buildDialogReturnUrl(location.pathname, PATHS.SETTINGS, location.search)
    )
  }
  const location = useLocation()
  const hasOpenProject = projectPath !== undefined
  const defaultTab: SettingsLevel = hasOpenProject ? 'project' : 'user'
  const requestedTab = searchParams.get('tab')
  const requestedSettingsTab =
    requestedTab === 'project' && !hasOpenProject
      ? 'user'
      : isSettingsTab(requestedTab)
        ? requestedTab
        : defaultTab
  const searchParamTab = requestedSettingsTab

  // The Dialog portal can mount after this component's first effect. Own hash
  // scrolling at the real fields' ref commit rather than guessing a next tick.
  const setScrollContainer = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element || !location.hash) return
      const target = element.ownerDocument.getElementById(
        decodeURIComponent(location.hash.slice(1))
      )
      if (!target || !element.contains(target)) return
      target.scrollIntoView({ block: 'center', behavior: 'instant' })
      target.querySelector<HTMLElement>('input, select, textarea')?.focus()
    },
    [location.hash]
  )
  const settingsSearchKeybinding = keymapKeystrokesDisplay(
    keymap
      ? findKeymapItemForCommand(
          keymap.keymap.value,
          APP_COMMAND_IDS.search.focusSettings,
          ['settings-open'],
          app.registry.observe(keymapScopesFacet).value
        )?.keystrokes
      : undefined,
    platform()
  )

  useEffect(() => {
    if (!keymap) {
      return
    }

    keymap.applyScope('settings-open')

    return () => {
      keymap.removeScope('settings-open')
    }
  }, [keymap])

  return (
    <Dialog
      as="div"
      open={true}
      onClose={close}
      className="fixed inset-0 z-40 overflow-y-auto p-4 grid place-items-center"
    >
      <Dialog.Overlay className="fixed inset-0 bg-chalkboard-110/30 dark:bg-chalkboard-110/50" />
      <Dialog.Panel
        data-testid="settings-dialog-panel"
        data-command-bar-host
        className="rounded relative mx-auto bg-default border b-4 w-[min(90vw,129.44vh)] aspect-[1.618] shadow-lg flex flex-col"
      >
        <SettingsHeader
          close={close}
          value={searchParamTab}
          hasOpenProject={hasOpenProject}
          keybinding={settingsSearchKeybinding}
          onChange={(tab) =>
            setSearchParams((params) => {
              const next = new URLSearchParams(params)
              next.set('tab', tab)
              return next
            })
          }
        />
        <div
          className={`flex-1 grid grid-rows-1 overflow-hidden rounded-b ${
            searchParamTab === 'user' || searchParamTab === 'project'
              ? 'grid-cols-[auto_minmax(0,1fr)] bg-2/50 dark:bg-default'
              : searchParamTab === 'keybindings'
                ? 'grid-cols-1 p-5'
                : 'grid-cols-1'
          }`}
        >
          {searchParamTab === 'user' || searchParamTab === 'project' ? (
            <AllSettingsFields
              searchParamTab={searchParamTab}
              projectPath={projectPath}
              projectReadOnly={projectReadOnly}
              RestartButton={RestartButton}
              ref={setScrollContainer}
            />
          ) : searchParamTab === 'keybindings' ? (
            <AllKeybindingsFields ref={setScrollContainer} />
          ) : searchParamTab === 'plugins' ? (
            <PluginsList
              ref={setScrollContainer}
              registry={app.registry}
              plugins={app.registry.observe(plugins).value}
            />
          ) : null}
        </div>
      </Dialog.Panel>
    </Dialog>
  )
}
