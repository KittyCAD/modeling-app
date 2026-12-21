import { deferOperation } from '@src/lib/commands/operation'
import {
  panelCommandIds,
  panelCommands,
} from '@src/lib/kcl/registry/panelCommands'
import { computed } from '@preact/signals-core'
import type { Command } from '@src/lib/commandTypes'
import {
  FILE_COMMAND_SCOPES,
  provideCommand,
} from '@src/registry/contracts/commands'
import {
  defineEngineSceneStreamClassName,
  defineEngineSceneViewExtension,
  type EngineSceneExtensionContext,
  engineSceneStreamClassNamesFacet,
  engineSceneViewExtensionsFacet,
} from '@src/registry/contracts/engineScene'
import { observations as fileOperationsObservations } from '@src/registry/contracts/fileOperations'
import { observations as projectSessionObservations } from '@src/registry/contracts/projectSession'
import {
  nullableStatusBarItem,
  statusBarGlobalItemsFacet,
} from '@src/lib/statusBar/registry/contract'
import { observations as viewportScreenshotObservations } from '@src/registry/contracts/viewportScreenshot'
import { factory as defineFactory, contribute, type Factory } from 'plankton'
import { createElement, lazy, Suspense } from 'react'
import executionIndicator from './executionIndicator'
import { saveViewportScreenshot } from './saveViewportScreenshot'
import {
  EngineSceneGizmoViewExtension,
  EngineSceneModelingDialogViewExtension,
  EngineSceneToolbarViewExtension,
  SketchBackgroundOpacityViewExtension,
  SketchConstraintsToggleViewExtension,
} from './viewExtensionControls'

const ENGINE_SCENE_COMMAND_GROUP_ID = 'engineScene'

export const ENGINE_SCENE_COMMAND_IDS = Object.freeze({
  captureScreenshot: 'zds.engineScene.captureScreenshot',
  ...panelCommandIds,
} as const)

const captureScreenshotCommand = (capture: () => unknown): Command => ({
  scopes: FILE_COMMAND_SCOPES,
  id: ENGINE_SCENE_COMMAND_IDS.captureScreenshot,
  name: ENGINE_SCENE_COMMAND_IDS.captureScreenshot,
  groupId: ENGINE_SCENE_COMMAND_GROUP_ID,
  displayName: 'Capture screenshot',
  description: 'Save the current modeling viewport as a PNG image.',
  icon: 'camera',
  needsReview: false,
  operation: deferOperation(capture),
})

const ScreenshotStatusBarItem = lazy(async () => {
  const { ScreenshotStatusBarItem } = await import('./ScreenshotStatusBarItem')
  return { default: ScreenshotStatusBarItem }
})

const isSketchSolveMode = (context: EngineSceneExtensionContext) =>
  context.sketching

const defaultStreamClassName = defineEngineSceneStreamClassName({
  id: 'engine-scene.stream-default',
  order: 0,
  className: 'absolute inset-x-[-4px] inset-y-[-4px] z-0',
})

const toolbarViewExtension = defineEngineSceneViewExtension({
  id: 'engine-scene.toolbar',
  zone: 'top',
  order: 0,
  Component: EngineSceneToolbarViewExtension,
  wrapperClassName: 'w-full min-w-0 flex justify-center !pointer-events-none',
})

const sketchBackgroundOpacityViewExtension = defineEngineSceneViewExtension({
  id: 'engine-scene.sketch-background-opacity',
  zone: 'bottom',
  order: 0,
  Component: SketchBackgroundOpacityViewExtension,
  shouldRegister: isSketchSolveMode,
})

const sketchConstraintsToggleViewExtension = defineEngineSceneViewExtension({
  id: 'engine-scene.sketch-constraints-toggle',
  zone: 'bottom',
  order: 10,
  Component: SketchConstraintsToggleViewExtension,
  shouldRegister: isSketchSolveMode,
})

const modelingDialogViewExtension = defineEngineSceneViewExtension({
  id: 'engine-scene.modeling-dialog',
  zone: 'overlay',
  order: 0,
  Component: EngineSceneModelingDialogViewExtension,
  wrapperClassName: '!pointer-events-none',
})

const gizmoViewExtension = defineEngineSceneViewExtension({
  id: 'engine-scene.gizmo',
  zone: 'bottom',
  order: 20,
  Component: EngineSceneGizmoViewExtension,
  wrapperClassName: 'ml-auto',
})

const EngineSceneScreenshotStatusBarItem = () =>
  createElement(
    Suspense,
    { fallback: null },
    createElement(ScreenshotStatusBarItem)
  )

const engineSceneExtension = defineFactory({
  dependencies: {
    projectSession: projectSessionObservations,
    fileOperations: fileOperationsObservations,
    viewportScreenshot: viewportScreenshotObservations,
  },
  key: 'engine-scene-extension',
  create: ({
    projectSession: projectSessionInputs,
    fileOperations: fileOperationsInputs,
    viewportScreenshot: viewportScreenshotInputs,
  }) => {
    const session = computed(
      () => projectSessionInputs.projectSession.current.value
    )
    const executionService = computed(
      () => session.value?.executingEditor.value
    )
    const screenshotStatusBarItem = computed(() =>
      nullableStatusBarItem(
        executionService.value
          ? {
              id: 'capture-screenshot',
              component: EngineSceneScreenshotStatusBarItem,
              order: 8,
              scopes: ['file'],
            }
          : null
      )
    )
    return {
      items: [
        provideCommand(
          captureScreenshotCommand(() =>
            saveViewportScreenshot(
              fileOperationsInputs.fileOperationsService.required(),
              viewportScreenshotInputs.viewportScreenshotService.required()
            )
          )
        ),
        panelCommands,
        contribute(
          statusBarGlobalItemsFacet,
          () => screenshotStatusBarItem.value
        ),
        contribute(
          engineSceneStreamClassNamesFacet,
          () => defaultStreamClassName,
          {
            key: defaultStreamClassName.id,
          }
        ),
        contribute(engineSceneViewExtensionsFacet, () => toolbarViewExtension, {
          key: toolbarViewExtension.id,
        }),
        contribute(
          engineSceneViewExtensionsFacet,
          () => sketchBackgroundOpacityViewExtension,
          {
            key: sketchBackgroundOpacityViewExtension.id,
          }
        ),
        contribute(
          engineSceneViewExtensionsFacet,
          () => sketchConstraintsToggleViewExtension,
          {
            key: sketchConstraintsToggleViewExtension.id,
          }
        ),
        contribute(engineSceneViewExtensionsFacet, () => gizmoViewExtension, {
          key: gizmoViewExtension.id,
        }),
        contribute(
          engineSceneViewExtensionsFacet,
          () => modelingDialogViewExtension,
          {
            key: modelingDialogViewExtension.id,
          }
        ),
        executionIndicator,
      ],
    }
  },
}) satisfies Factory
export default engineSceneExtension
