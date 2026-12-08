import { createContext, useContext, type ReactNode } from 'react'

import type { NetworkStatus } from '@src/hooks/useNetworkStatus'
import {
  NetworkHealthState,
  useNetworkStatus,
} from '@src/hooks/useNetworkStatus'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import {
  ConnectingTypeGroup,
  EngineConnectionStateType,
  initialConnectingTypeGroupState,
} from '@src/lib/engineConnection/utils'

export const NetworkContext = createContext<NetworkStatus>({
  immediateState: {
    type: EngineConnectionStateType.Disconnected,
  },
  hasIssues: undefined,
  overallState: NetworkHealthState.Disconnected,
  engineOnline: true,
  browserOnline: true,
  engineIdle: false,
  webrtcEnabled: true,
  steps: structuredClone(initialConnectingTypeGroupState),
  issues: {
    [ConnectingTypeGroup.WebSocket]: undefined,
    [ConnectingTypeGroup.ICE]: undefined,
    [ConnectingTypeGroup.WebRTC]: undefined,
  },
  error: undefined,
  setHasCopied: (b: boolean) => {},
  hasCopied: false,
})
const NetworkPingContext = createContext<number | undefined>(undefined)

export function NetworkStatusProvider({
  engineCommandManager,
  children,
}: {
  engineCommandManager: ConnectionManager
  children: ReactNode
}) {
  const { status, ping } = useNetworkStatus(engineCommandManager)
  return (
    <NetworkContext.Provider value={status}>
      <NetworkPingContext.Provider value={ping}>
        {children}
      </NetworkPingContext.Provider>
    </NetworkContext.Provider>
  )
}

export const useNetworkContext = () => {
  return useContext(NetworkContext)
}

export const useNetworkPing = () => useContext(NetworkPingContext)
