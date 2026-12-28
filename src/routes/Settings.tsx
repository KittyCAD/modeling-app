import { SettingsSearchBar } from '@src/lib/settings/components/SettingsSearchBar'
import { ActionButton } from '@src/components/ActionButton'
import { Dialog } from '@headlessui/react'
import { useSignals } from '@preact/signals-react/runtime'
import { PluginsList } from '@src/lib/settings/components/PluginList'
import { AllKeybindingsFields } from '@src/lib/settings/components/AllKeybindingsFields'
import { AllSettingsFields } from '@src/lib/settings/components/AllSettingsFields'
import { SettingRestartButton } from '@src/lib/settings/components/SettingRestartButton'
import { useApp } from '@src/lib/boot'
import type { SettingsLevel } from '@src/lib/settings/settingsTypes'
import { platform } from '@src/lib/utils'
import {
  SettingsNavigation,
  useSettingsNavigation,
} from '@src/lib/settings/SettingsNavigation'
import {
  findKeymapItemForCommand,
  keymapKeystrokesDisplay,
  keymapScopesFacet,
  keymapService,
} from '@src/registry/contracts/keymap'
import { APP_COMMAND_IDS } from '@src/registry/extensions/commands/appCommands'
import { useCallback, useEffect, type ComponentType } from 'react'
import type { Setting } from '@src/lib/settings/Setting'
export const Settings = () => (
  <SettingsView projectPath={undefined} RestartButton={SettingRestartButton} />
)

/** Shared settings screen; project-level editing is available only for an owned project settings context. */
export const SettingsView = (props: SettingsViewProps) => (
  <SettingsNavigation>
    <SettingsDialog {...props} />
  </SettingsNavigation>
)

type SettingsViewProps = {
  projectPath: string | undefined
  projectReadOnly?: boolean
  RestartButton?: ComponentType<{ setting: Setting<unknown> }>
}

const SettingsDialog = ({
  projectPath,
  projectReadOnly = false,
  RestartButton,
}: SettingsViewProps) => {
  useSignals()
  const app = useApp()
  const keymap = app.registry.optional(keymapService)
  const { section, close } = useSettingsNavigation()
  const hasOpenProject = projectPath !== undefined
  const defaultTab: SettingsLevel = hasOpenProject ? 'project' : 'user'
  const tab =
    section.tab === 'project' && !hasOpenProject
      ? 'user'
      : (section.tab ?? defaultTab)
  const fieldsTab = tab === 'user' || tab === 'project' ? tab : undefined

  // The Dialog portal can mount after this component's first effect. Own hash
  // scrolling at the real fields' ref commit rather than guessing a next tick.
  const setScrollContainer = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element || !section.target) return
      const target = element.ownerDocument.getElementById(section.target)
      if (!target || !element.contains(target)) return
      target.scrollIntoView({ block: 'center', behavior: 'instant' })
      target.querySelector<HTMLElement>('input, select, textarea')?.focus()
    },
    [section.target]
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
        className="studio-dialog relative mx-auto w-[min(94vw,76rem)] h-[min(88vh,48rem)] shadow-lg grid grid-rows-1 grid-cols-[clamp(10rem,24vw,15rem)_minmax(0,1fr)] overflow-hidden"
      >
        <AllSettingsFields
          level={fieldsTab}
          projectPath={projectPath}
          projectReadOnly={projectReadOnly}
          RestartButton={RestartButton}
          search={
            <SettingsSearchBar
              keybinding={settingsSearchKeybinding}
              hasOpenProject={hasOpenProject}
            />
          }
          ref={fieldsTab ? setScrollContainer : null}
        />
        {tab === 'keybindings' ? (
          <div className="min-w-0 min-h-0 p-4 pr-10">
            <AllKeybindingsFields ref={setScrollContainer} />
          </div>
        ) : tab === 'plugins' || tab === 'community' ? (
          <PluginsList key={tab} page={tab} ref={setScrollContainer} />
        ) : null}
        <div className="absolute top-2 right-2">
          <ActionButton
            Element="button"
            size="sm"
            variant="secondary"
            iconOnly
            iconStart={{ icon: 'close' }}
            type="button"
            onClick={close}
            aria-label="Close settings"
            data-testid="settings-close-button"
          />
        </div>
      </Dialog.Panel>
    </Dialog>
  )
}
