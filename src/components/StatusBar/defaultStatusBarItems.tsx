import { defaultStatusBarItemClassNames } from '@src/lib/statusBar/statusBarStyles'
import { Popover } from '@headlessui/react'
import { HelpMenu } from '@src/components/HelpMenu'
import { AutoUpdateDownloadStatus } from '@src/components/StatusBar/AutoUpdateDownloadStatus'
import { AutoUpdateReadyStatus } from '@src/components/StatusBar/AutoUpdateReadyStatus'
import type { StatusBarItemType } from '@src/lib/statusBar/statusBarTypes'
import {
  EnvironmentChip,
  EnvironmentDescription,
} from '@src/components/environment/Environment'
import type {
  AutoUpdateDownloadProgress,
  AutoUpdateReady,
} from '@src/lib/autoUpdate'
import { isDesktop } from '@src/lib/isDesktop'
import { APP_VERSION, getReleaseUrl } from '@src/lib/appVersion'

export const defaultGlobalStatusBarItems = ({
  appVersion = APP_VERSION,
  autoUpdateDownloadProgress,
  autoUpdateReady,
  onRestartToUpdate,
}: {
  appVersion?: string
  autoUpdateDownloadProgress?: AutoUpdateDownloadProgress | null
  autoUpdateReady?: AutoUpdateReady | null
  onRestartToUpdate?: () => void
}): StatusBarItemType[] => [
  ...(appVersion && isDesktop()
    ? [
        {
          id: 'version',
          element: 'externalLink' as const,
          label: `v${appVersion}`,
          href: getReleaseUrl(appVersion),
          toolTip: {
            children: 'View this version on GitHub',
          },
        },
      ]
    : []),
  ...(isDesktop() && autoUpdateDownloadProgress && !autoUpdateReady
    ? [
        {
          id: 'auto-update-download-status',
          component: () => (
            <AutoUpdateDownloadStatus progress={autoUpdateDownloadProgress} />
          ),
        },
      ]
    : []),
  ...(isDesktop() && autoUpdateReady && onRestartToUpdate
    ? [
        {
          id: 'auto-update-ready-status',
          component: () => (
            <AutoUpdateReadyStatus
              update={autoUpdateReady}
              onRestart={onRestartToUpdate}
            />
          ),
        },
      ]
    : []),
  {
    id: 'environment',
    component: EnvironmentStatusBarItem,
  },
]

function EnvironmentStatusBarItem() {
  return (
    <Popover className="relative flex items-stretch">
      <Popover.Button
        className={defaultStatusBarItemClassNames}
        data-testid="environment-subdomain-bar"
      >
        <EnvironmentChip />
      </Popover.Button>
      <Popover.Panel
        data-status-popover
        className="absolute left-0 mx-2 bottom-full mb-2 w-max max-w-[calc(100vw-1rem)]"
      >
        <EnvironmentDescription />
      </Popover.Panel>
    </Popover>
  )
}

export const defaultLocalStatusBarItems: StatusBarItemType[] = [
  {
    id: 'help',
    'data-testid': 'help-button',
    component: HelpMenu,
  },
]
