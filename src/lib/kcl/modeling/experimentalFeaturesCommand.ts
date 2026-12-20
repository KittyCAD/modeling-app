import { deferOperation } from '@src/lib/commands/operation'
import type { WarningLevel } from '@rust/kcl-lib/bindings/WarningLevel'
import type { Command } from '@src/lib/commandTypes'
import { DEFAULT_EXPERIMENTAL_FEATURES } from '@src/lib/constants'
import { warningLevels } from '@src/lib/settings/settingsTypes'
import { isErr, reportRejection } from '@src/lib/trap'
import toast from 'react-hot-toast'

export function createExperimentalFeaturesCommand({
  scopes,
  readLevel,
  setLevel,
}: {
  scopes: Command['scopes']
  readLevel: () => WarningLevel | undefined
  setLevel: (level: WarningLevel) => Promise<Error | undefined>
}): Command {
  const currentLevel = () => (readLevel() ?? DEFAULT_EXPERIMENTAL_FEATURES).type
  return {
    scopes,
    name: 'set-file-experimental-features',
    displayName: 'Set experimental features flag',
    description: 'Set the experimental features flag in the current file.',
    needsReview: false,
    groupId: 'code',
    icon: 'code',
    args: {
      level: {
        required: true,
        inputType: 'options',
        defaultValue: currentLevel,
        options: () => {
          const current = currentLevel()
          return warningLevels.map(({ type }) => ({
            name: type,
            value: type,
            isCurrent: type === current,
          }))
        },
      },
    },
    operation: deferOperation((data) => {
      const level =
        typeof data === 'object' && data !== null && 'level' in data
          ? warningLevels.find(({ type }) => type === data.level)
          : undefined
      if (!level) {
        toast.error('Choose an experimental features level.')
        return
      }
      setLevel(level)
        .then((result) => {
          if (isErr(result))
            toast.error(
              `Failed to set file experimental features level: ${result.message}`
            )
          else
            toast.success(
              `Updated file experimental features level to ${level.type}.`
            )
        })
        .catch(reportRejection)
    }),
  }
}
