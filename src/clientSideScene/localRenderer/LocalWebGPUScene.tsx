import type { LocalRendererProps } from '@src/clientSideScene/localRenderer/LocalRenderer'
import type { LocalSavedModel } from '@src/clientSideScene/localRenderer/host'
import type { CameraViewState } from '@kittycad/lib'
import { LocalWebGPUSceneView } from '@src/clientSideScene/localRenderer/LocalWebGPUSceneView'
import { legacyLocalRendererHost } from '@src/clientSideScene/localRenderer/legacyHost'
import { useModelingContext } from '@src/hooks/useModelingContext'
import { useApp, useSingletons } from '@src/lib/boot'
import { isModelingDialogCommand } from '@src/lib/commandUtils'
import { reportRejection } from '@src/lib/trap'
import { shallowEqual, useSelector } from '@xstate/react'
import { useCallback, useMemo } from 'react'
import { waitFor } from 'xstate'

export const LocalWebGPUScene = ({
  getInitialCamera,
  ...props
}: LocalRendererProps & {
  savedModel?: LocalSavedModel
  savedModelVisible?: boolean
  getInitialCamera?: () => CameraViewState | undefined
}) => {
  const { kclManager } = useSingletons()
  const host = useMemo(
    () => ({
      ...legacyLocalRendererHost(kclManager),
      claimInitialCameraFrame: () => !getInitialCamera?.(),
    }),
    [getInitialCamera, kclManager]
  )
  const { settings } = useApp()
  const { state } = useModelingContext()

  // The engine session is chosen when the scene mounts, so streaming needs a reload.
  const switchToStreaming = useCallback(() => {
    settings.send({
      type: 'set.modeling.useLocalRenderer',
      data: { level: 'user', value: false },
    })
    // Reloading before the change is saved would start with the old value.
    waitFor(settings.actor, (snapshot) => snapshot.matches('idle'))
      .then(() => window.location.reload())
      .catch(reportRejection)
  }, [settings])

  return (
    <LocalWebGPUSceneView
      {...props}
      host={host}
      onSwitchToStreaming={switchToStreaming}
      pickingEnabled={
        !props.savedModelVisible &&
        (state.matches('idle') || state.matches('Sketch no face'))
      }
      defaultPlaneVisibility={useSelector(
        state.context.commandBarActor,
        (command) =>
          !command.matches('Closed') &&
          command.context.selectedCommand?.name === 'Offset plane' &&
          isModelingDialogCommand(command.context.selectedCommand) &&
          !command.context.argumentsToSubmit.nodeToEdit
            ? { xy: true, xz: true, yz: true }
            : state.context.defaultPlaneVisibility,
        shallowEqual
      )}
    />
  )
}
