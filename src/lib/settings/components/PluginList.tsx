import { pluginPages, type PluginPage } from '@src/lib/settings/preferences'
import { reportRejection } from '@src/lib/trap'
import { CustomIcon } from '@src/components/CustomIcon'
import { Toggle } from '@src/components/Toggle/Toggle'
import { useApp } from '@src/lib/boot'
import {
  usePreferenceInputs,
  usePluginPreferences,
} from '@src/lib/settings/components/usePreferences'
import { useSignals } from '@preact/signals-react/runtime'
import { forwardRef, useId } from 'react'
import { SettingsSection } from '@src/lib/settings/components/SettingsSection'

export const PluginsList = forwardRef<HTMLDivElement, { page?: PluginPage }>(
  ({ page = 'plugins' }, scrollRef) => {
    const inputs = usePreferenceInputs()
    const preferences = usePluginPreferences(inputs).filter(
      (item) => item.page === page
    )
    return (
      <div className="relative overflow-y-auto text-sm text-left">
        <div ref={scrollRef} className="flex min-w-0 flex-col px-6 py-5">
          <h2 className="text-lg font-semibold">{pluginPages[page]}</h2>
          <p className="mt-1 mb-4 text-sm text-2">
            {page === 'plugins'
              ? 'Choose which built-in features to use in Design Studio.'
              : 'Manage plugins installed from local sources.'}
          </p>
          {!preferences.length && (
            <p className="rounded-lg border b-5 px-4 py-6 text-center text-sm text-2">
              {page === 'plugins'
                ? 'No core plugins available.'
                : 'No community plugins installed.'}
            </p>
          )}
          {preferences.map((item) => (
            <PluginItem key={item.id} {...item} />
          ))}
        </div>
      </div>
    )
  }
)

function PluginItem({
  plugin,
  category,
  settingName,
  setting,
  id,
}: ReturnType<typeof usePluginPreferences>[number]) {
  useSignals()
  const headingId = useId()
  const app = useApp()
  // A failed plugin is inactive but its saved preference remains on until reset.
  const checked = setting
    ? Boolean(setting.user ?? setting.getFallback('user'))
    : app.registry.required(plugin.service).active.value

  return (
    <SettingsSection
      className="!grid-cols-[minmax(0,1fr)_auto] border-b b-5 last:border-b-0 !py-4"
      id={id}
      headingId={headingId}
      headingClassName="text-sm font-medium"
      title={plugin.title}
      description={plugin.description}
    >
      <Toggle
        aria-labelledby={headingId}
        name={`plugin-toggle-${plugin.id}`}
        checked={checked}
        onChange={(event) => {
          if (!setting) {
            const controller = app.registry.required(plugin.service)
            void (
              event.target.checked ? controller.enable() : controller.disable()
            ).catch(reportRejection)
            return
          }
          app.settings.edit(
            `${category}.${settingName}`,
            'user',
            event.target.checked
          )
        }}
      />
      {checked && app.failedPluginLoads.value.has(plugin.id) && (
        <p
          role="alert"
          className="mt-2 flex items-start gap-1.5 text-xs text-destroy-70 dark:text-destroy-30"
        >
          <CustomIcon
            name="triangleExclamation"
            aria-hidden="true"
            className="h-4 w-4 shrink-0"
          />
          Failed to load. Turn off and on to retry.
        </p>
      )}
    </SettingsSection>
  )
}
