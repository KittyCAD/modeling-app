import { usePersonalSettings } from '@src/lib/personalPlugins/settings/usePersonalSettings'
import { SettingsHeader } from '@src/lib/settings/components/SettingsHeader'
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
  const { section, select, close } = useSettingsNavigation()
  const hasOpenProject = projectPath !== undefined
  const defaultTab: SettingsLevel = hasOpenProject ? 'project' : 'user'
  const tab =
    section.tab === 'project' && !hasOpenProject
      ? 'user'
      : (section.tab ?? defaultTab)
  const fieldsTab = tab === 'user' || tab === 'project' ? tab : undefined

  const { content, pages, focusTarget, unavailable } =
    usePersonalSettings(fieldsTab)
  // The Dialog portal can mount after this component's first effect. Own hash
  // scrolling at the real fields' ref commit rather than guessing a next tick.
  const setScrollContainer = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element || !focusTarget) return
      const target = element.ownerDocument.getElementById(focusTarget)
      if (!target || !element.contains(target)) return
      target.scrollIntoView({ block: 'center', behavior: 'instant' })
      target
        .querySelector<HTMLElement>(
          unavailable ? 'button' : 'input, select, textarea'
        )
        ?.focus()
    },
    [focusTarget, unavailable]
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
        className="studio-dialog relative mx-auto w-[min(90vw,129.44vh)] aspect-[1.618] shadow-lg flex flex-col"
      >
        <SettingsHeader
          pluginPages={pages}
          close={close}
          value={tab}
          hasOpenProject={hasOpenProject}
          keybinding={settingsSearchKeybinding}
          onChange={(tab) => select({ tab })}
        />
        <div
          className={`flex-1 grid grid-rows-1 overflow-hidden rounded-b ${
            fieldsTab
              ? 'grid-cols-[auto_minmax(0,1fr)] bg-2/50 dark:bg-default'
              : tab === 'keybindings'
                ? 'grid-cols-1 p-5'
                : 'grid-cols-1'
          }`}
        >
          <div className={fieldsTab ? 'contents' : 'hidden'}>
            <AllSettingsFields
              personalPlugins={content}
              level={fieldsTab}
              projectPath={projectPath}
              projectReadOnly={projectReadOnly}
              RestartButton={RestartButton}
              ref={fieldsTab ? setScrollContainer : null}
            />
          </div>
          {tab === 'keybindings' ? (
            <AllKeybindingsFields ref={setScrollContainer} />
          ) : tab === 'plugins' ? (
            <PluginsList ref={setScrollContainer} />
          ) : null}
        </div>
      </Dialog.Panel>
    </Dialog>
  )
}
