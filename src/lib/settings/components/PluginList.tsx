import { Toggle } from '@src/components/Toggle/Toggle'
import { useApp } from '@src/lib/boot'
import {
  usePreferenceInputs,
  usePluginPreferences,
} from '@src/lib/settings/components/usePreferences'
import type { DynamicBooleanSetEvent } from '@src/lib/settings/settingsTypes'
import { useSignals } from '@preact/signals-react/runtime'
import { forwardRef } from 'react'

export const PluginsList = forwardRef<HTMLDivElement>((_, scrollRef) => {
  const inputs = usePreferenceInputs()
  const preferences = usePluginPreferences(inputs)
  return (
    <div className="relative overflow-y-auto pb-16">
      <div ref={scrollRef} className="flex flex-col gap-12">
        {preferences.map((item) => (
          <PluginItem key={item.id} {...item} />
        ))}
      </div>
    </div>
  )
})

function PluginItem({
  plugin,
  category,
  settingName,
  id,
}: ReturnType<typeof usePluginPreferences>[number]) {
  useSignals()
  const app = useApp()
  const resolvedService = app.registry.required(plugin.service)

  return (
    <div id={id} className="my-2">
      <div className="flex gap-2 mb-2">
        <h2 className="text-lg bold flex-1">{plugin.title}</h2>
        <Toggle
          name={`plugin-toggle-${plugin.id}`}
          checked={resolvedService.active.value || false}
          onChange={() => {
            const nextActive = !resolvedService.active.value
            const event: DynamicBooleanSetEvent = {
              type: `set.${category}.${settingName}`,
              data: {
                level: 'user',
                value: nextActive,
              },
            }

            app.settings.actor.send(event)
          }}
          className="flex-none"
        />
      </div>
      <p className="text-2 text-sm">{plugin.description}</p>
    </div>
  )
}
