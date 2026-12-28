import {
  panelCommandIds,
  panelCommands,
} from '@src/lib/kcl/registry/panelCommands'
import {
  defineEngineSceneStreamClassName,
  defineEngineSceneViewExtension,
  type EngineSceneExtensionContext,
  engineSceneStreamClassNamesFacet,
  engineSceneViewExtensionsFacet,
} from '@src/registry/contracts/engineScene'
import { contribute, factory as defineFactory, type Factory } from 'plankton'
import executionIndicator from './executionIndicator'
import {
  EngineSceneGizmoViewExtension,
  EngineSceneModelingDialogViewExtension,
  EngineSceneToolbarViewExtension,
  SketchBackgroundOpacityViewExtension,
  SketchConstraintsToggleViewExtension,
} from './viewExtensionControls'

export const ENGINE_SCENE_COMMAND_IDS = panelCommandIds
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

const engineSceneExtension = defineFactory({
  key: 'engine-scene-extension',
  create: () => {
    return {
      items: [
        panelCommands,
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
