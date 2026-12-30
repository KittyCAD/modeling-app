import { deferOperation } from '@src/lib/commands/operation'
import { useSignals } from '@preact/signals-react/runtime'
import { contribute, factory } from 'plankton'
import { createElement, lazy, Suspense } from 'react'
import { statusBarLocalItemsFacet } from '@src/lib/statusBar/registry/contract'
import { saveViewportScreenshot } from '@src/lib/viewportScreenshot/saveViewportScreenshot'
import {
  FILE_COMMAND_SCOPES,
  provideCommand,
} from '@src/registry/contracts/commands'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { projectSession } from '@src/registry/contracts/projectSession'
import { viewportScreenshotService } from '@src/registry/contracts/viewportScreenshot'
import { observeService } from '@src/registry/inputs'

const Screenshot = lazy(async () => ({
  default: (
    await import('@src/lib/viewportScreenshot/ScreenshotStatusBarItemView')
  ).ScreenshotStatusBarItemView,
}))

const commandId = 'zds.engineScene.captureScreenshot'

/** The command stays registered across file changes. Only an executing
 * editor contributes a camera button to the local status bar. */
export default factory({
  dependencies: {
    session: observeService(projectSession),
    files: observeService(fileOperationsService),
    viewport: observeService(viewportScreenshotService),
  },
  create({ session, files, viewport }) {
    function CaptureScreenshot() {
      useSignals()
      const screenshot = viewport.current.value
      if (!screenshot) return null
      return createElement(
        Suspense,
        { fallback: null },
        createElement(Screenshot, {
          fileOperations: files.current.value,
          screenshot,
        })
      )
    }
    return {
      items: [
        provideCommand({
          scopes: FILE_COMMAND_SCOPES,
          id: commandId,
          name: commandId,
          groupId: 'engineScene',
          displayName: 'Capture screenshot',
          description:
            'Save a snapshot of the current modeling viewport as a PNG image.',
          icon: 'camera',
          needsReview: false,
          operation: deferOperation(() =>
            saveViewportScreenshot(files.required(), viewport.required())
          ),
        }),
        contribute(statusBarLocalItemsFacet, () =>
          session.current.value?.executingEditor.value
            ? {
                id: 'capture-screenshot',
                component: CaptureScreenshot,
                order: 40,
                scopes: ['file'],
              }
            : null
        ),
      ],
    }
  },
})
