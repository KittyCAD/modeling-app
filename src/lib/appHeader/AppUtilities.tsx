import { useState } from 'react'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import {
  EnvironmentChip,
  EnvironmentDescription,
} from '@src/components/environment/Environment'
import { APP_VERSION, getReleaseUrl } from '@src/routes/utils'
import { useSignals } from '@preact/signals-react/runtime'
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
          progress && <AutoUpdateDownloadStatus progress={progress} />
        ))}
    </>
  )
}

export function AppDetails() {
  const [expanded, setExpanded] = useState(false)
  return (
    <div className="flex flex-col gap-1 border-t b-4 px-2 py-1 text-xs text-2">
      {isDesktop() && APP_VERSION && (
        <ActionButton
          Element="externalLink"
          variant="ghost"
          size="sm"
          to={getReleaseUrl(APP_VERSION)}
        >
          Version v{APP_VERSION}
        </ActionButton>
      )}
      <ActionButton
        Element="button"
        variant="ghost"
        size="sm"
        type="button"
        data-testid="account-environment"
        aria-expanded={expanded}
        className="!justify-between !gap-2 !px-1"
        onClick={() => setExpanded(!expanded)}
      >
        Environment <EnvironmentChip />
        <CustomIcon
          name={expanded ? 'caretUp' : 'caretDown'}
          className="h-3 w-3"
          aria-hidden
        />
      </ActionButton>
      {expanded && <EnvironmentDescription />}
    </div>
  )
}
