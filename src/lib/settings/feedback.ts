import toast from 'react-hot-toast'
import { lookup } from '@src/lib/settings/values'
import type { SettingsType } from '@src/lib/settings/initialSettings'
import type { SettingsLevel } from '@src/lib/settings/settingsTypes'
import { formatSettingsLabel } from '@src/lib/settings/settingsUtils'
import { capitaliseFC } from '@src/lib/utils'

export function notifyReset(level: SettingsLevel) {
  toast.success(`Your ${level}-level settings were reset.`)
}

export function notifyEdit(
  context: SettingsType,
  path: string,
  level: SettingsLevel,
  value: unknown
) {
  const field = lookup(context, path)
  if (!field || field.setting.feedback === false) return
  const { name, setting } = field
  if (setting.feedback) {
    toast.success(setting.feedback, { id: `set.${path}.success` })
    return
  }
  const truncatedNewValue = value?.toString().slice(0, 28)
  const settingLabel = formatSettingsLabel(name)
    .split(' ')
    .map(capitaliseFC)
    .join(' ')
  let message =
    `Set ${settingLabel}` +
    (truncatedNewValue
      ? ` to "${truncatedNewValue}${
          truncatedNewValue.length === 28 ? '...' : ''
        }"${level === 'project' ? ' for this project' : ' as a user default'}`
      : '')
  let duration = 1_500
  if (setting.restartRequired) {
    message += '. Reload the app to apply this change'
    duration = 5_000
  }
  toast.success(`${message}.`, {
    duration: message.split(' ').length * 100 + duration,
    id: `set.${path}.success`,
  })
}
