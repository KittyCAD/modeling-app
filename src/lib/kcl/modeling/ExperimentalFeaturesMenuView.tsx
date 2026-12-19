import { Popover } from '@headlessui/react'
import toast from 'react-hot-toast'
import type { WarningLevel } from '@rust/kcl-lib/bindings/WarningLevel'
import { CustomIcon } from '@src/components/CustomIcon'
import { defaultStatusBarItemClassNames } from '@src/lib/statusBar/StatusBar'
import Tooltip from '@src/components/Tooltip'
import { warningLevels } from '@src/lib/settings/settingsTypes'
import { isErr, reportRejection } from '@src/lib/trap'

/** Both project shells supply the file's level and an edit operation for their own document. */
export function ExperimentalFeaturesMenuView({
  currentLevel,
  disabled = false,
  onLevelChange,
}: {
  currentLevel: WarningLevel
  disabled?: boolean
  onLevelChange: (level: WarningLevel) => Promise<undefined | Error>
}) {
  return (
    currentLevel.type !== 'Deny' && (
      <Popover className="relative pointer-events-auto flex">
        {(popover) => (
          <>
            <Popover.Button
              disabled={disabled}
              data-testid="experimental-features-menu"
              aria-label={`Experimental features: ${currentLevel.type}`}
              className={`${defaultStatusBarItemClassNames} gap-2 m-0`}
            >
              <CustomIcon name="beaker" className="w-4 h-4" />
              <Tooltip hoverOnly={true} position="top-right">
                Experimental features:&nbsp; {currentLevel.type}
              </Tooltip>
            </Popover.Button>
            <Popover.Panel
              data-status-popover
              className={`absolute bottom-full right-0 mb-2 w-48 bg-1
          border border-solid b-3 rounded
          shadow-lg`}
            >
              <ul className="relative flex flex-col items-stretch content-stretch p-0.5">
                {warningLevels.map((level) => (
                  <li key={level.type} className="contents">
                    <button
                      className="flex items-center gap-2 m-0 py-1.5 px-2 cursor-pointer hover:bg-3 border-none text-left"
                      disabled={disabled}
                      onClick={() => {
                        onLevelChange(level)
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
                        popover.close()
                      }}
                    >
                      <span className="flex-1">{level.type}</span>
                      {level.type === currentLevel.type && (
                        <span className="text-3">current</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            </Popover.Panel>
          </>
        )}
      </Popover>
    )
  )
}
