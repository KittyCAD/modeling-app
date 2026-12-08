import type { ActionIconProps } from '@src/components/ActionIcon'
import { ActionIcon } from '@src/components/ActionIcon'
import type { StatusBarItemType } from '@src/components/StatusBar/statusBarTypes'
import { useNetworkContext, useNetworkPing } from '@src/hooks/useNetworkContext'
import { NetworkHealthState } from '@src/hooks/useNetworkStatus'
import { reportRejection } from '@src/lib/trap'
import { toSync } from '@src/lib/utils'
import {
  ConnectingTypeGroup,
  EngineConnectionStateType,
} from '@src/lib/engineConnection/utils'

export const NETWORK_HEALTH_TEXT: Record<NetworkHealthState, string> = {
  [NetworkHealthState.Ok]: 'Strong',
  [NetworkHealthState.Weak]: 'Ok',
  [NetworkHealthState.Issue]: 'Problem',
  [NetworkHealthState.Disconnected]: 'Disconnected',
}

type IconColorConfig = {
  icon: string
  bg: string
}

const hasIssueToIcon: Record<
  string | number | symbol,
  ActionIconProps['icon']
> = {
  true: 'close',
  undefined: 'horizontalDash',
  false: 'checkmark',
}

const hasIssueToIconColors: Record<string | number | symbol, IconColorConfig> =
  {
    true: {
      icon: 'text-destroy-80 dark:text-destroy-10',
      bg: 'bg-destroy-10 dark:bg-destroy-80',
    },
    undefined: {
      icon: 'text-chalkboard-70 dark:text-chalkboard-30',
      bg: 'bg-chalkboard-30 dark:bg-chalkboard-70',
    },
    false: {
      icon: '!text-chalkboard-110 dark:!text-chalkboard-10',
      bg: 'bg-transparent dark:bg-transparent',
    },
  }

const overallConnectionStateColor: Record<NetworkHealthState, IconColorConfig> =
  {
    [NetworkHealthState.Ok]: {
      icon: 'text-succeed-80 dark:text-succeed-10',
      bg: 'bg-succeed-10/30 dark:bg-succeed-80/50',
    },
    [NetworkHealthState.Weak]: {
      icon: 'text-succeed-50 dark:text-succeed-30',
      bg: 'bg-lime-300/70 dark:bg-lime-300/30',
    },
    [NetworkHealthState.Issue]: {
      icon: 'text-destroy-80 dark:text-destroy-10',
      bg: 'bg-destroy-10 dark:bg-destroy-80/80',
    },
    [NetworkHealthState.Disconnected]: {
      icon: 'text-destroy-80 dark:text-destroy-10',
      bg: 'bg-destroy-10 dark:bg-destroy-80',
    },
  }

const overallConnectionStateIcon = {
  [NetworkHealthState.Ok]: 'network',
  [NetworkHealthState.Weak]: 'network',
  [NetworkHealthState.Issue]: 'networkCrossedOut',
  [NetworkHealthState.Disconnected]: 'networkCrossedOut',
} as const

export const useNetworkHealthStatus = (): StatusBarItemType => {
  const { browserOnline, engineIdle, overallState } = useNetworkContext()
  const state = browserOnline ? overallState : NetworkHealthState.Disconnected
  const text = !browserOnline
    ? 'Offline'
    : engineIdle
      ? 'Idle'
      : NETWORK_HEALTH_TEXT[state]

  return {
    id: 'network-health',
    'data-testid': `network-toggle-${
      browserOnline && engineIdle
        ? 'idle'
        : state === NetworkHealthState.Ok
          ? 'ok'
          : 'other'
    }`,
    label: `Network health (${text})`,
    hideLabel: true,
    element: 'popover',
    className:
      browserOnline && engineIdle
        ? 'text-chalkboard-80 dark:text-chalkboard-30'
        : overallConnectionStateColor[state].icon,
    icon:
      browserOnline && engineIdle
        ? 'network'
        : overallConnectionStateIcon[state],
    popoverContent: <NetworkHealthPopoverContent />,
  }
}

function NetworkHealthPopoverContent() {
  const {
    overallState,
    immediateState,
    engineOnline,
    browserOnline,
    engineIdle,
    webrtcEnabled,
    issues,
    error,
    setHasCopied,
    hasCopied,
  } = useNetworkContext()
  const ping = useNetworkPing()
  const state = browserOnline ? overallState : NetworkHealthState.Disconnected
  const idleOnline = browserOnline && engineIdle
  const color = idleOnline
    ? hasIssueToIconColors.undefined
    : overallConnectionStateColor[state]
  const engineStatus = engineIdle
    ? 'Idle'
    : !browserOnline || !engineOnline
      ? 'Disconnected'
      : immediateState.type === EngineConnectionStateType.ConnectionEstablished
        ? 'Connected'
        : immediateState.type === EngineConnectionStateType.Connecting
          ? 'Connecting'
          : 'Disconnected'
  const transports =
    webrtcEnabled && !engineIdle
      ? Object.values(ConnectingTypeGroup)
      : [ConnectingTypeGroup.WebSocket]

  return (
    <div
      className="absolute left-2 bottom-full mb-1 w-64 flex flex-col gap-1 align-stretch bg-chalkboard-10 dark:bg-chalkboard-90 rounded shadow-lg border border-solid border-chalkboard-20/50 dark:border-chalkboard-80/50 text-sm"
      data-testid="network-popover"
    >
      <div
        className={`flex items-center justify-between p-2 rounded-t-sm ${color.bg} ${color.icon}`}
      >
        <h2 className="text-sm font-sans font-normal">Network health</h2>
        <p
          data-testid="network"
          className="font-bold text-xs uppercase px-2 py-1 rounded-sm"
        >
          {!browserOnline
            ? 'Offline'
            : engineIdle
              ? 'Idle'
              : NETWORK_HEALTH_TEXT[state]}
        </p>
      </div>
      <dl className="grid grid-cols-2 gap-2 px-2 py-1 text-xs">
        <dt>Browser network</dt>
        <dd className="text-right">{browserOnline ? 'Online' : 'Offline'}</dd>
        <dt>Engine session</dt>
        <dd className="text-right">{engineStatus}</dd>
      </dl>
      <div className="flex items-center justify-between p-2 rounded-t-sm">
        <h2 className={`text-xs font-sans font-normal ${color.icon}`}>Ping</h2>
        <p
          data-testid="network"
          className={`font-bold text-xs uppercase px-2 py-1 rounded-sm ${color.icon}`}
        >
          {ping ?? 'N/A'}
        </p>
      </div>
      <ul className="divide-y divide-chalkboard-20 dark:divide-chalkboard-80">
        {transports.map((name) => {
          const issue = engineIdle
            ? undefined
            : browserOnline && engineOnline
              ? issues[name]
              : true
          const transportColor = hasIssueToIconColors[String(issue)]
          return (
            <li
              key={name}
              className={'flex flex-col px-2 py-4 gap-1 last:mb-0 '}
            >
              <div className="flex items-center text-left gap-1">
                <p className="flex-1">{name}</p>
                {engineIdle && <span className="sr-only">Disconnected</span>}
                <ActionIcon
                  size="lg"
                  icon={hasIssueToIcon[String(issue)]}
                  iconClassName={transportColor.icon}
                  bgClassName={`rounded-sm ${transportColor.bg}`}
                />
              </div>
              {!engineIdle && issues[name] && (
                <button
                  type="button"
                  onClick={toSync(async () => {
                    await navigator.clipboard.writeText(
                      JSON.stringify(error, null, 2) || ''
                    )
                    setHasCopied(true)
                    setTimeout(() => setHasCopied(false), 5000)
                  }, reportRejection)}
                  className="flex w-fit gap-2 items-center bg-transparent text-sm p-1 py-0 my-0 -mx-1 text-destroy-80 dark:text-destroy-10 hover:bg-transparent border-transparent dark:border-transparent hover:border-destroy-80 dark:hover:border-destroy-80 dark:hover:bg-destroy-80"
                >
                  {hasCopied ? 'Copied' : 'Copy Error'}
                  <ActionIcon
                    size="lg"
                    icon={hasCopied ? 'clipboardCheckmark' : 'clipboardPlus'}
                    iconClassName="text-inherit dark:text-inherit"
                    bgClassName="!bg-transparent"
                  />
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
