import { canAutomaticallyRecoverEngine } from '@src/lib/engineConnection/recovery'
import { EngineDebugger } from '@src/lib/debugger'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import type {
  EngineConnectionError,
  EngineDisconnectEventDetail,
} from '@src/lib/engineConnection/utils'
import {
  EngineConnectionManagerEvents,
  WebSocketCloseCode,
} from '@src/lib/engineConnection/utils'
import { zookeeperPromptRunningSignal } from '@src/lib/zookeeper/zookeeperPromptState'
import type { ReadonlySignal } from '@preact/signals-core'
import { useEffect, useRef } from 'react'

export interface IUseOnWebsocketClose {
  callback: (code: string | undefined, reconnectRequested: boolean) => void
  onUnexpectedClose?: (code: string | undefined) => void
  infiniteDetectionLoopCallback: (code: string | undefined) => void
  terminalErrorCallback?: (
    error: EngineConnectionError,
    code: string | undefined
  ) => void
  engineCommandManager: ConnectionManager
  hasPendingEditorExecution: ReadonlySignal<boolean>
  abnormalCloseRetries: React.RefObject<number>
}

/**
 * The one location that the websocket close event will be handled within the /file page.
 * If the websocket closes we want to be able to reconnect or stop forever depending on the disconnection type
 * Look at WebSocketStatusCodes for more details on the code that is sent when the websocket close event happens
 */
export function useOnWebsocketClose({
  callback,
  onUnexpectedClose,
  infiniteDetectionLoopCallback,
  terminalErrorCallback,
  engineCommandManager,
  hasPendingEditorExecution,
  abnormalCloseRetries,
}: IUseOnWebsocketClose) {
  const deferred = useRef<{ code: string | undefined } | null>(null)

  useEffect(
    () => () => {
      deferred.current = null
    },
    [engineCommandManager]
  )

  useEffect(() => {
    const resumeDeferredReconnect = () => {
      if (!deferred.current) return
      if (
        document.visibilityState !== 'visible' &&
        !hasPendingEditorExecution.peek()
      )
        return
      const { code } = deferred.current
      deferred.current = null
      if (
        navigator.onLine &&
        !engineCommandManager.started &&
        !engineCommandManager.lastConnectionError?.terminal
      ) {
        callback(code, false)
      }
    }

    const onWebsocketClose = (
      event: CustomEvent<EngineDisconnectEventDetail>
    ) => {
      deferred.current = null
      if (event.detail?.connectionError?.terminal) {
        EngineDebugger.addLog({
          label: 'useOnWebsocketClose',
          message: 'terminal Engine connection error',
          metadata: {
            code: event.detail.code,
            connectionError: event.detail.connectionError,
          },
        })
        terminalErrorCallback?.(event.detail.connectionError, event.detail.code)
        return
      }

      const code = event.detail?.code
      const reconnectRequested = event.detail?.reconnectRequested ?? false
      if (
        code === WebSocketCloseCode.AbnormalClosure.toString() &&
        !reconnectRequested &&
        !canAutomaticallyRecoverEngine(++abnormalCloseRetries.current)
      ) {
        EngineDebugger.addLog({
          label: 'useOnWebsocketClose',
          message: 'abnormal close recovery budget exhausted',
          metadata: { code },
        })

        infiniteDetectionLoopCallback(code)
        return
      }

      if (!reconnectRequested) {
        onUnexpectedClose?.(code)
        // A hidden tab can throttle heartbeat timers on every replacement socket.
        if (
          document.visibilityState === 'hidden' &&
          engineCommandManager.geometryOnly &&
          engineCommandManager.connection?.connected &&
          !engineCommandManager.hasPendingWork &&
          !hasPendingEditorExecution.peek() &&
          !zookeeperPromptRunningSignal.value
        ) {
          deferred.current = { code }
          return
        }
      }

      callback(code, reconnectRequested)
    }

    const unsubscribe = hasPendingEditorExecution.subscribe(
      resumeDeferredReconnect
    )
    document.addEventListener('visibilitychange', resumeDeferredReconnect)
    engineCommandManager.addEventListener(
      EngineConnectionManagerEvents.WebsocketClosed,
      onWebsocketClose as EventListener
    )

    return () => {
      unsubscribe()
      document.removeEventListener('visibilitychange', resumeDeferredReconnect)
      engineCommandManager.removeEventListener(
        EngineConnectionManagerEvents.WebsocketClosed,
        onWebsocketClose as EventListener
      )
    }
  }, [
    callback,
    onUnexpectedClose,
    infiniteDetectionLoopCallback,
    terminalErrorCallback,
    engineCommandManager,
    hasPendingEditorExecution,
    abnormalCloseRetries,
  ])
}
