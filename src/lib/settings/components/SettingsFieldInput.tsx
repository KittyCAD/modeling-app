import { useSignals } from '@preact/signals-react/runtime'
import { useMemo } from 'react'
import type { EventFrom } from 'xstate'

import { Toggle } from '@src/components/Toggle/Toggle'
import { noAutofillInputProps } from '@src/lib/autofill'
import { useApp } from '@src/lib/boot'
import type { Setting } from '@src/lib/settings/Setting'
import type {
  SetEventTypes,
  SettingsLevel,
  WildcardSetEvent,
} from '@src/lib/settings/settingsTypes'
import {
  formatSettingsLabel,
  getSettingInputType,
} from '@src/lib/settings/settingsUtils'

interface SettingsFieldInputProps {
  // We don't need the fancy types here,
  // it doesn't help us with autocomplete or anything
  category: string
  settingName: string
  settingsLevel: SettingsLevel
  setting: Setting<unknown>
}

export function SettingsFieldInput({
  category,
  settingName,
  settingsLevel,
  setting,
}: SettingsFieldInputProps) {
  useSignals()
  const { settings, registry } = useApp()
  const context = settings.useSettings()
  const send = settings.send
  const options = useMemo(() => {
    return setting.commandConfig &&
      'options' in setting.commandConfig &&
      setting.commandConfig.options
      ? setting.commandConfig.options instanceof Array
        ? setting.commandConfig.options
        : setting.commandConfig.options(
            {
              argumentsToSubmit: {
                level: settingsLevel,
              },
            },
            context
          )
      : []
  }, [setting, settingsLevel, context])
  const inputType = getSettingInputType(setting)

  switch (inputType) {
    case 'component':
      return (
        setting.Component && (
          <setting.Component
            value={setting[settingsLevel] || setting.getFallback(settingsLevel)}
            updateValue={(newValue) => {
              send({
                type: `set.${category}.${settingName}`,
                data: {
                  level: settingsLevel,
                  value: newValue,
                },
              } as unknown as EventFrom<WildcardSetEvent>)
            }}
            category={category}
            settingName={settingName}
            settingsLevel={settingsLevel}
            settingsContext={context}
            registry={registry}
          />
        )
      )
    case 'boolean':
      return (
        <Toggle
          offLabel="Off"
          onLabel="On"
          onChange={(e) =>
            send({
              type: `set.${category}.${settingName}`,
              data: {
                level: settingsLevel,
                value: Boolean(e.target.checked),
              },
            } as SetEventTypes)
          }
          checked={Boolean(
            setting[settingsLevel] !== undefined
              ? setting[settingsLevel]
              : setting.getFallback(settingsLevel)
          )}
          name={`${category}-${settingName}`}
          data-testid={`${category}-${settingName}`}
          disabled={!setting.isEnabled(context)}
        />
      )
    case 'options': {
      const name = `${category}-${settingName}`
      const value = String(
        setting[settingsLevel] || setting.getFallback(settingsLevel)
      )
      const disabled = !setting.isEnabled(context)
      const changeOption = (next: string) =>
        send({
          type: `set.${category}.${settingName}`,
          data: {
            level: settingsLevel,
            value: next === 'undefined' ? undefined : next,
          },
        } as unknown as EventFrom<WildcardSetEvent>)

      if (options.length > 0 && options.length <= 3) {
        return (
          <div
            role="radiogroup"
            aria-label={setting.title ?? formatSettingsLabel(settingName)}
            data-testid={name}
            className="flex flex-wrap gap-x-[18px] gap-y-1"
          >
            {options.map((option) => (
              <label
                key={option.name}
                className="flex min-h-6 cursor-pointer items-center gap-1.5 text-xs capitalize has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50"
              >
                <input
                  type="radio"
                  className="h-3.5 w-3.5 accent-primary dark:[color-scheme:dark]"
                  name={name}
                  disabled={disabled}
                  value={String(option.value)}
                  checked={value === String(option.value)}
                  onChange={(event) => changeOption(event.target.value)}
                />
                {option.name}
              </label>
            ))}
          </div>
        )
      }

      return (
        <select
          disabled={disabled}
          name={name}
          data-testid={name}
          className="h-7 px-2 text-xs bg-transparent border rounded b-4 w-full max-w-[156px]"
          value={value}
          onChange={(event) => changeOption(event.target.value)}
        >
          {options.map((option) => (
            <option key={option.name} value={String(option.value)}>
              {option.name}
            </option>
          ))}
        </select>
      )
    }
    case 'string': {
      const effectiveValue =
        setting[settingsLevel] !== undefined
          ? setting[settingsLevel]
          : setting.getFallback(settingsLevel)
      return (
        <input
          {...noAutofillInputProps}
          // When reverting to default value then the input doesn't update without a key change.
          // Another fix for this would be to make this a controlled component.
          key={`${category}-${settingName}-${settingsLevel}-${String(
            effectiveValue
          )}`}
          name={`${category}-${settingName}`}
          data-testid={`${category}-${settingName}`}
          type="text"
          className="h-7 px-2 text-xs bg-transparent border rounded b-4 w-full max-w-sm"
          defaultValue={String(effectiveValue)}
          onBlur={(e) => {
            if (
              setting[settingsLevel] === undefined
                ? setting.getFallback(settingsLevel) !== e.target.value
                : setting[settingsLevel] !== e.target.value
            ) {
              send({
                type: `set.${category}.${settingName}`,
                data: {
                  level: settingsLevel,
                  value: e.target.value,
                },
              } as unknown as EventFrom<WildcardSetEvent>)
            }
          }}
        />
      )
    }
    case 'number': {
      const effectiveValue =
        setting[settingsLevel] !== undefined
          ? setting[settingsLevel]
          : setting.getFallback(settingsLevel)
      const min =
        setting.commandConfig && 'min' in setting.commandConfig
          ? setting.commandConfig.min
          : undefined
      return (
        <input
          // When reverting to default value then the input doesn't update without a key change.
          // Another fix for this would be to make this a controlled component.
          key={`${category}-${settingName}-${settingsLevel}-${String(
            effectiveValue
          )}`}
          name={`${category}-${settingName}`}
          data-testid={`${category}-${settingName}`}
          type="number"
          step="any"
          className="h-7 px-2 text-xs bg-transparent border rounded b-4 w-full max-w-32 disabled:opacity-50 disabled:pointer-events-none"
          defaultValue={Number(effectiveValue)}
          min={min}
          disabled={!setting.isEnabled(context)}
          onBlur={(e) => {
            const numValue = Number.parseFloat(e.target.value)
            let updatedValue = numValue
            // "integer" option
            if (setting.commandConfig && 'integer' in setting.commandConfig) {
              if (setting.commandConfig.integer) {
                updatedValue = Math.round(numValue)
              }
            }
            // "min" option
            if (min !== undefined) {
              updatedValue = Math.max(updatedValue, min)
            }

            // Update input if the value is changed (might not get updated otherwise if effectiveValue is the same)
            if (updatedValue !== numValue) {
              e.target.value = String(updatedValue)
            }
            if (!Number.isNaN(updatedValue)) {
              if (effectiveValue !== updatedValue) {
                send({
                  type: `set.${category}.${settingName}`,
                  data: {
                    level: settingsLevel,
                    value: updatedValue,
                  },
                } as unknown as EventFrom<WildcardSetEvent>)
              }
            }
          }}
        />
      )
    }
  }
  return (
    <p className="text-destroy-70 dark:text-destroy-20">
      No component or input type found for setting {settingName} in category{' '}
      {category}
    </p>
  )
}
