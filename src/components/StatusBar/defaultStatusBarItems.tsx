import { Popover } from '@headlessui/react'
import { HelpMenu } from '@src/components/HelpMenu'
import { AutoUpdateDownloadStatus } from '@src/components/StatusBar/AutoUpdateDownloadStatus'
import { AutoUpdateReadyStatus } from '@src/components/StatusBar/AutoUpdateReadyStatus'
import type { StatusBarItemType } from '@src/components/StatusBar/statusBarTypes'
import {
  EnvironmentChip,
  EnvironmentDescription,
} from '@src/components/environment/Environment'
import type {
  AutoUpdateDownloadProgress,
  AutoUpdateReady,
} from '@src/lib/autoUpdate'
import { isDesktop } from '@src/lib/isDesktop'
import { APP_VERSION, getReleaseUrl } from '@src/routes/utils'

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
          arrangement: { label: 'App version', icon: 'kcl' as const },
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
          arrangement: {
            label: 'Downloading update',
            icon: 'download' as const,
          },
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
          arrangement: { label: 'Update ready', icon: 'refresh' as const },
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
    arrangement: { label: 'Environment', icon: 'cloud' as const },
    component: EnvironmentStatusBarItem,
  },
]

function EnvironmentStatusBarItem() {
  return (
    <Popover className="relative flex items-stretch">
      <Popover.Button
        className="m-0 p-0 border-0 flex items-stretch"
        data-testid="environment-subdomain-bar"
      >
        <EnvironmentChip />
      </Popover.Button>
      <Popover.Panel className="absolute left-0 bottom-full mb-1 w-64 flex flex-col gap-1 align-stretch rounded-lg shadow-lg text-sm">
        <EnvironmentDescription />
      </Popover.Panel>
    </Popover>
  )
}

export const defaultLocalStatusBarItems: StatusBarItemType[] = [
  {
    id: 'help',
    arrangement: { label: 'Help', icon: 'questionMark' as const },
    'data-testid': 'help-button',
    component: HelpMenu,
  },
]
