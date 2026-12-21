import { useApp } from '@src/lib/boot'
import { EngineDebugger } from '@src/lib/debugger'
import { zookeeperPromptRunningSignal } from '@src/lib/zookeeper/zookeeperPromptState'
import { useEffect, useRef } from 'react'

import type { SceneInfra } from '@src/clientSideScene/sceneInfra'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
export const useOnPageIdle = ({
  session,
  startCallback,
  idleCallback,
  enabled = true,
}: {
  session: {
    readonly idle: boolean
    readonly isExecuting: boolean
    sceneInfra: {
      camControls: Pick<
        SceneInfra['camControls'],
        'saveRemoteCameraState' | 'clearOldCameraState' | 'oldCameraState'
      >
    }
    engineCommandManager: Pick<ConnectionManager, 'tearDown'>
  }
  startCallback: () => void
  idleCallback: () => void
  enabled?: boolean
}) => {
  const { settings } = useApp()
  const settingsValues = settings.useSettings()
  const streamIdleMode = settingsValues.app.streamIdleMode.current
  const startCallbackRef = useRef(startCallback)
  const idleCallbackRef = useRef(idleCallback)
  const idleTimeMsRef = useRef(Number(streamIdleMode))
  const wasBusyRef = useRef(false)
  const timeoutStart = useRef<number | null>(null)
  const idleCheckVersion = useRef(0)

  useEffect(() => {
    startCallbackRef.current = startCallback
  }, [startCallback])

  useEffect(() => {
    idleCallbackRef.current = idleCallback
  }, [idleCallback])

  useEffect(() => {
    idleCheckVersion.current += 1
    idleTimeMsRef.current = Number(streamIdleMode)
    timeoutStart.current = idleTimeMsRef.current ? Date.now() : null
  }, [streamIdleMode])

  useEffect(() => {
    if (!enabled) {
      return
    }

    // Check every 1 second to see if you are idle.
    const interval = setInterval(() => {
      void (async () => {
        const idleTimeMs = idleTimeMsRef.current
        if (!idleTimeMs) {
          timeoutStart.current = null
          wasBusyRef.current = false
          return
        }

        const isBusy =
          session.isExecuting ||
          !session.idle ||
          zookeeperPromptRunningSignal.value

        // Only start the idle timer once KCL execution and other modeling
        // interactions have fully finished.
        if (isBusy) {
          idleCheckVersion.current += 1
          timeoutStart.current = null
          wasBusyRef.current = true
          return
        }

        if (wasBusyRef.current) {
          timeoutStart.current = Date.now()
          wasBusyRef.current = false
          return
        }

        if (timeoutStart.current) {
          const elapsed = Date.now() - timeoutStart.current
          if (elapsed >= idleTimeMs) {
            const version = idleCheckVersion.current
            timeoutStart.current = null
            try {
              await session.sceneInfra.camControls.saveRemoteCameraState()
            } catch (e) {
              console.warn('unable to save old camera state on idle', e)
              session.sceneInfra.camControls.clearOldCameraState()
            }
            // Input, settings changes, or cleanup can invalidate the pending save.
            if (version !== idleCheckVersion.current) return
            if (
              session.isExecuting ||
              !session.idle ||
              zookeeperPromptRunningSignal.value
            ) {
              wasBusyRef.current = true
              return
            }
            console.log(session.sceneInfra.camControls.oldCameraState)
            console.warn('detected idle, tearing down connection.')
            EngineDebugger.addLog({
              label: 'useOnPageIdle',
              message: 'Calling tearDown()',
            })
            // We do a full tear down at the moment.
            session.engineCommandManager.tearDown({
              route: 'idle-timeout',
              initiatedBy: 'client',
            })
            idleCallbackRef.current()
          }
        }
      })()
    }, 1_000)
    return () => {
      idleCheckVersion.current += 1
      clearInterval(interval)
    }
  }, [enabled, session])

  useEffect(() => {
    if (!enabled || !idleTimeMsRef.current) {
      return
    }

    const onAnyInput = () => {
      idleCheckVersion.current += 1
      // Just in case it happens in the middle of the user turning off
      // idle mode.
      if (!idleTimeMsRef.current) {
        timeoutStart.current = null
        return
      }
      startCallbackRef.current()
      wasBusyRef.current =
        session.isExecuting ||
        !session.idle ||
        zookeeperPromptRunningSignal.value
      timeoutStart.current = wasBusyRef.current ? null : Date.now()
    }

    // It's possible after a reconnect, the user doesn't move their mouse at
    // all, meaning the timer is not reset to run. We need to set it every
    // time our effect dependencies change then.
    timeoutStart.current =
      session.isExecuting || !session.idle || zookeeperPromptRunningSignal.value
        ? null
        : Date.now()

    window.document.addEventListener('keydown', onAnyInput)
    window.document.addEventListener('keyup', onAnyInput)
    window.document.addEventListener('mousemove', onAnyInput)
    window.document.addEventListener('mousedown', onAnyInput)
    window.document.addEventListener('mouseup', onAnyInput)
    window.document.addEventListener('scroll', onAnyInput)
    window.document.addEventListener('touchstart', onAnyInput)
    window.document.addEventListener('touchend', onAnyInput)

    return () => {
      timeoutStart.current = null
      window.document.removeEventListener('keydown', onAnyInput)
      window.document.removeEventListener('keyup', onAnyInput)
      window.document.removeEventListener('mousemove', onAnyInput)
      window.document.removeEventListener('mousedown', onAnyInput)
      window.document.removeEventListener('mouseup', onAnyInput)
      window.document.removeEventListener('scroll', onAnyInput)
      window.document.removeEventListener('touchstart', onAnyInput)
      window.document.removeEventListener('touchend', onAnyInput)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- TODO: blanket-ignored fix me!
  }, [enabled, session, streamIdleMode])
}
