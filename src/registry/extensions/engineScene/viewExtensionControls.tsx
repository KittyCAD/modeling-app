import { SketchBackgroundOpacityControl } from '@src/components/SketchBackgroundOpacityControl'
import { CustomIcon } from '@src/components/CustomIcon'
import type { EngineSceneViewExtensionProps } from '@src/registry/contracts/engineScene'
import { lazy, Suspense } from 'react'

const Toolbar = lazy(async () => {
  const { Toolbar } = await import('@src/Toolbar')
  return { default: Toolbar }
})

const Gizmo = lazy(async () => {
  const { default: Gizmo } = await import('@src/components/gizmo/Gizmo')
  const { useViewControlMenuItems } = await import(
    '@src/components/ViewControlMenu'
  )
  return {
    default: function SceneGizmo(props: EngineSceneViewExtensionProps) {
      const { fields, selectionRanges } = props
      const { menuItems, gizmoType } = useViewControlMenuItems({
        fields,
        selectionRanges,
        sketching: props.sketching,
        modelingSend: props.modelingSend,
      })
      return (
        <Gizmo
          gizmoType={gizmoType}
          sceneInfra={fields.sceneInfra}
          menuItems={menuItems}
        />
      )
    },
  }
})

const ModelingDialogViewExtension = lazy(async () => ({
  default: (await import('./ModelingDialogViewExtension'))
    .ModelingDialogViewExtension,
}))

export function EngineSceneModelingDialogViewExtension(
  props: EngineSceneViewExtensionProps
) {
  return (
    <Suspense fallback={null}>
      <ModelingDialogViewExtension {...props} />
    </Suspense>
  )
}

export function EngineSceneToolbarViewExtension({
  toolbar,
}: Pick<EngineSceneViewExtensionProps, 'toolbar'>) {
  return (
    <div className="toolbar-container">
      <Suspense fallback={null}>
        <Toolbar {...toolbar} />
      </Suspense>
    </div>
  )
}

export function EngineSceneGizmoViewExtension(
  props: EngineSceneViewExtensionProps
) {
  return (
    <Suspense fallback={null}>
      <Gizmo {...props} />
    </Suspense>
  )
}

export function SketchBackgroundOpacityViewExtension({
  sketchSolveDimming,
  setSketchSolveDimming,
}: {
  sketchSolveDimming: number
  setSketchSolveDimming: (dimming: number) => void
}) {
  return (
    <SketchBackgroundOpacityControl
      dimming={sketchSolveDimming}
      onDimmingChange={setSketchSolveDimming}
    />
  )
}

export function SketchConstraintsToggleViewExtension({
  showNonVisualConstraints,
  modelingSend,
}: EngineSceneViewExtensionProps) {
  return (
    <button
      type="button"
      aria-pressed={showNonVisualConstraints}
      aria-label="Toggle non-visual constraints"
      title="Show constraints"
      onClick={() => modelingSend({ type: 'toggle non-visual constraints' })}
      className={`h-8 px-2 rounded border text-xs flex items-center gap-1.5 backdrop-blur-sm ${
        showNonVisualConstraints
          ? 'bg-primary text-chalkboard-10 border-primary'
          : 'bg-chalkboard-10/80 dark:bg-chalkboard-100/80 border-chalkboard-20 dark:border-chalkboard-80'
      }`}
    >
      <CustomIcon
        name={showNonVisualConstraints ? 'eyeOpen' : 'eyeCrossedOut'}
        className="w-4 h-4"
      />
      Constraints
    </button>
  )
}
