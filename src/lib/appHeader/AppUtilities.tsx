import { useState } from 'react'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import {
  EnvironmentChip,
  EnvironmentDescription,
} from '@src/components/environment/Environment'
import { APP_VERSION, getReleaseUrl } from '@src/routes/utils'
import { useSignals } from '@preact/signals-react/runtime'
import { accountMenuItemClassName } from '@src/lib/appHeader/AccountDetailsContext'
import { AutoUpdateDownloadStatus } from '@src/components/StatusBar/AutoUpdateDownloadStatus'
import { AutoUpdateReadyStatus } from '@src/components/StatusBar/AutoUpdateReadyStatus'
import {
  autoUpdateDownloadProgressSignal,
  autoUpdateReadySignal,
} from '@src/lib/autoUpdate'
import { isDesktop } from '@src/lib/isDesktop'

export function AppUtilities() {
  useSignals()
  const ready = autoUpdateReadySignal.value
  const progress = autoUpdateDownloadProgressSignal.value
  return (
    <>
      {isDesktop() &&
        (ready ? (
          <AutoUpdateReadyStatus
            update={ready}
            tooltipPosition="bottom-right"
            onRestart={() => window.electron?.appRestart()}
          />
        ) : (
          progress && (
            <AutoUpdateDownloadStatus
              progress={progress}
              showProgressBar={false}
            />
          )
        ))}
    </>
  )
}

export function AppDetails() {
  const [expanded, setExpanded] = useState(false)
  return (
    <div className="flex flex-col">
      {isDesktop() && APP_VERSION && (
        <ActionButton
          Element="externalLink"
          className={accountMenuItemClassName}
          to={getReleaseUrl(APP_VERSION)}
        >
          Version v{APP_VERSION}
        </ActionButton>
      )}
      <ActionButton
        Element="button"
        type="button"
        data-testid="account-environment"
        aria-expanded={expanded}
        className={accountMenuItemClassName}
        onClick={() => setExpanded(!expanded)}
      >
        <span className="flex-1">Environment</span>
        <span className="text-2">
          <EnvironmentChip />
        </span>
        <CustomIcon
          name={expanded ? 'caretUp' : 'caretDown'}
          className="h-3 w-3"
          aria-hidden
        />
      </ActionButton>
      {expanded && (
        <div className="p-1">
          <EnvironmentDescription />
        </div>
      )}
    </div>
  )
}
