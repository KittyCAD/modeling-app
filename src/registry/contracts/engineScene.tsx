import type { SceneProps } from '@src/Toolbar'
import type {
  ModelingMachineInput,
  Selections,
} from '@src/machines/modelingSharedTypes'
import type { ModelingMachineEvent } from '@src/lib/kcl/modeling/interactionSession'
import { contract, Facet, slot } from 'plankton'
import type { ComponentType, Dispatch, SetStateAction } from 'react'
import { twMerge } from 'tailwind-merge'
import styles from './engineScene.module.css'

export const engineSceneViewExtensionZones = [
  'top',
  'left',
  'center',
  'right',
  'bottom',
  'overlay',
] as const

export type EngineSceneViewExtensionZone =
  (typeof engineSceneViewExtensionZones)[number]
export const engineSceneRuntimeExtensionsSlot = slot([], Symbol())
export type EngineSceneExtensionContext = {
  fields: ModelingMachineInput['fields']
  selectionRanges: Selections
  sketching: boolean
  showNonVisualConstraints: boolean
  toolbar: SceneProps
  modelingSend: (event: ModelingMachineEvent) => void
  sketchSolveDimming: number
  setSketchSolveDimming: Dispatch<SetStateAction<number>>
}

export type EngineSceneViewExtensionProps = EngineSceneExtensionContext
export type EngineSceneStreamLayerProps = EngineSceneExtensionContext

export type EngineSceneViewExtension = {
  id: string
  zone: EngineSceneViewExtensionZone
  order?: number
  Component: ComponentType<EngineSceneViewExtensionProps>
  /** Display this contribution in place of the model while keeping its session mounted. */
  replacesScene?: boolean
  wrapperClassName?: string
  shouldRegister?: (context: EngineSceneExtensionContext) => boolean
}

export type EngineSceneStreamClassName = {
  id: string
  order?: number
  className: string
}

export type EngineSceneStreamLayer = {
  id: string
  order?: number
  Component: ComponentType<EngineSceneStreamLayerProps>
  wrapperClassName?: string
}

const zoneOrder = Object.fromEntries(
  engineSceneViewExtensionZones.map((zone, index) => [zone, index])
) as Record<EngineSceneViewExtensionZone, number>

const sortByZoneAndOrder = (
  inputs: readonly EngineSceneViewExtension[]
): readonly EngineSceneViewExtension[] =>
  inputs.toSorted(
    (a, b) =>
      zoneOrder[a.zone] - zoneOrder[b.zone] || (a.order ?? 0) - (b.order ?? 0)
  )
const sortByOrder = <
  T extends {
    order?: number
  },
>(
  inputs: readonly T[]
): readonly T[] => inputs.toSorted((a, b) => (a.order ?? 0) - (b.order ?? 0))

export const defineEngineSceneViewExtension = <
  T extends EngineSceneViewExtension,
>(
  extension: T
): T => extension

export const defineEngineSceneStreamClassName = <
  T extends EngineSceneStreamClassName,
>(
  className: T
): T => className

export const defineEngineSceneStreamLayer = <T extends EngineSceneStreamLayer>(
  layer: T
): T => layer
export const engineSceneContract = contract({
  engineSceneViewExtensionsFacet: new Facet<
    EngineSceneViewExtension,
    readonly EngineSceneViewExtension[]
  >('engine-scene.view-extensions', (inputs) =>
    inputs.length ? sortByZoneAndOrder(inputs) : []
  ),
  engineSceneStreamClassNamesFacet: new Facet<
    EngineSceneStreamClassName,
    readonly EngineSceneStreamClassName[]
  >('engine-scene.stream-class-names', (inputs) =>
    inputs.length ? sortByOrder(inputs) : []
  ),
  engineSceneStreamLayersFacet: new Facet<
    EngineSceneStreamLayer,
    readonly EngineSceneStreamLayer[]
  >('engine-scene.stream-layers', (inputs) =>
    inputs.length ? sortByOrder(inputs) : []
  ),
})

export const {
  engineSceneViewExtensionsFacet,
  engineSceneStreamClassNamesFacet,
  engineSceneStreamLayersFacet,
} = engineSceneContract

export function resolveEngineSceneViewExtensions(
  extensions: readonly EngineSceneViewExtension[],
  context: EngineSceneExtensionContext
) {
  return extensions.filter(
    (extension) => extension.shouldRegister?.(context) ?? true
  )
}

// Edge zones size themselves; side rails fill the grid row between them.
const zoneClassNames: Record<EngineSceneViewExtensionZone, string> = {
  top: `${styles.top} flex items-start justify-center gap-2`,
  left: `${styles.left} my-2 flex flex-col items-start justify-start gap-2`,
  center: 'absolute inset-2 flex flex-col items-center justify-center gap-2',
  right: `${styles.right} my-2 flex flex-col items-end justify-center gap-2`,
  bottom: `${styles.bottom} m-2 flex items-end gap-2`,
  overlay: 'absolute inset-0',
}

type EngineSceneViewExtensionOverlayProps = EngineSceneExtensionContext & {
  extensions: readonly EngineSceneViewExtension[]
}

export function EngineSceneViewExtensionOverlay({
  extensions,
  ...context
}: EngineSceneViewExtensionOverlayProps) {
  const registeredExtensions = resolveEngineSceneViewExtensions(
    extensions,
    context
  )

  return (
    <div
      className={`${styles.zones} absolute inset-0 z-10 pointer-events-none`}
      aria-hidden={registeredExtensions.length === 0}
    >
      {engineSceneViewExtensionZones.map((zone) => {
        const zoneExtensions = registeredExtensions.filter(
          (extension) => extension.zone === zone
        )

        if (zoneExtensions.length === 0) {
          return null
        }

        return (
          <div
            key={zone}
            className={zoneClassNames[zone]}
            data-engine-scene-view-extension-zone={zone}
          >
            {zoneExtensions.map((extension) => {
              const Component = extension.Component
              const wrapperClassName = `max-w-full pointer-events-auto ${extension.wrapperClassName ?? ''}`

              return (
                <div
                  key={extension.id}
                  className={wrapperClassName}
                  data-engine-scene-view-extension-id={extension.id}
                >
                  <Component {...context} />
                </div>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}

export function mergeEngineSceneClassNames(
  contributions: readonly EngineSceneStreamClassName[]
): string {
  return twMerge(...contributions.map((contribution) => contribution.className))
}
