import { trackProjectEdit } from '@src/lib/settings/project'
import type { SettingsActorType } from '@src/machines/settingsMachine'
import { useSignals } from '@preact/signals-react/runtime'
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  type ComponentProps,
} from 'react'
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
  const override = setting[settingsLevel]
  const effectiveValue =
    override === undefined ? setting.getFallback(settingsLevel) : override

  switch (inputType) {
    case 'component':
      return (
        setting.Component && (
          <setting.Component
            value={effectiveValue}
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
          aria-labelledby={`${category}-${settingName}-heading`}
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
          checked={Boolean(effectiveValue)}
          name={`${category}-${settingName}`}
          data-testid={`${category}-${settingName}`}
          disabled={!setting.isEnabled(context)}
        />
      )
    case 'options': {
      const name = `${category}-${settingName}`
      const value = String(effectiveValue)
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
          className="studio-field h-7 px-2 text-xs border w-full max-w-[156px]"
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
      return (
        <CommitInput
          actor={settingsLevel === 'project' ? settings.actor : undefined}
          {...noAutofillInputProps}
          // When reverting to default value then the input doesn't update without a key change.
          // Another fix for this would be to make this a controlled component.
          key={`${category}-${settingName}-${settingsLevel}-${String(
            effectiveValue
          )}`}
          name={`${category}-${settingName}`}
          data-testid={`${category}-${settingName}`}
          type="text"
          className="studio-field h-7 px-2 text-xs border w-full max-w-sm"
          defaultValue={String(effectiveValue)}
          onCommit={(input) => {
            if (effectiveValue !== input.value) {
              send({
                type: `set.${category}.${settingName}`,
                data: {
                  level: settingsLevel,
                  value: input.value,
                },
              } as unknown as EventFrom<WildcardSetEvent>)
            }
          }}
        />
      )
    }
    case 'number': {
      const min =
        setting.commandConfig && 'min' in setting.commandConfig
          ? setting.commandConfig.min
          : undefined
      return (
        <CommitInput
          actor={settingsLevel === 'project' ? settings.actor : undefined}
          // When reverting to default value then the input doesn't update without a key change.
          // Another fix for this would be to make this a controlled component.
          key={`${category}-${settingName}-${settingsLevel}-${String(
            effectiveValue
          )}`}
          name={`${category}-${settingName}`}
          data-testid={`${category}-${settingName}`}
          type="number"
          step="any"
          className="studio-field h-7 px-2 text-xs border w-full max-w-32 disabled:opacity-50 disabled:pointer-events-none"
          defaultValue={Number(effectiveValue)}
          min={min}
          disabled={!setting.isEnabled(context)}
          onCommit={(input) => {
            const numValue = Number.parseFloat(input.value)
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
              input.value = String(updatedValue)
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

/** Back can remove a focused field without dispatching blur. Flush an outstanding edit once. */
function CommitInput({
  actor,
  onCommit,
  ...props
}: ComponentProps<'input'> & {
  actor?: SettingsActorType
  onCommit: (input: HTMLInputElement) => void
}) {
  const pending = useRef<(() => void) | undefined>(undefined)
  const flush = useCallback(() => {
    const commit = pending.current
    pending.current = undefined
    commit?.()
  }, [])
  useLayoutEffect(() => flush, [flush])
  return (
    <input
      {...props}
      onChange={(event) => {
        // Read the final value from the same input when the edit commits.
        if (pending.current) return
        const input = event.currentTarget
        if (!actor) {
          pending.current = () => onCommit(input)
          return
        }
        const project = actor.getSnapshot().context.currentProject
        if (!project) return
        const release = trackProjectEdit(project, flush)
        pending.current = () => {
          release()
          if (actor.getSnapshot().context.currentProject === project)
            onCommit(input)
        }
      }}
      onBlur={flush}
    />
  )
}
