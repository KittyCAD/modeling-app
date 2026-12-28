import { defineSetting, stored } from '@src/lib/settings/extensionSettings'
import type { CameraOrbitType } from '@rust/kcl-lib/bindings/CameraOrbitType'
import type { CameraProjectionType } from '@rust/kcl-lib/bindings/CameraProjectionType'
import type { NamedView } from '@rust/kcl-lib/bindings/NamedView'
import type { CameraSystem } from '@src/lib/cameraControls'
import { cameraMouseDragGuards, cameraSystems } from '@src/lib/cameraControls'
import {
  DEFAULT_BACKFACE_COLOR,
  DEFAULT_DEFAULT_LENGTH_UNIT,
} from '@src/lib/constants'
import type {
  BaseUnit,
  SettingComponentProps,
  SettingsLevel,
} from '@src/lib/settings/settingsTypes'
import { baseUnitsUnion } from '@src/lib/settings/settingsTypes'
import { capitaliseFC } from '@src/lib/utils'
import { hexToRgba } from '@src/lib/utils'
import {
  isViewportRendering,
  viewportRenderingOptions,
  type ViewportRendering,
} from '@src/lib/settings/viewportRendering'
import {
  cameraSystemToMouseControl,
  mouseControlsToCameraSystem,
} from '@src/lib/cameraControls'
import { viewportRenderingFromStoredValue } from '@src/lib/settings/viewportRendering'
// Settings reloads must reuse this component so the native picker stays open.
function BackfaceColorInput({
  value,
  updateValue,
}: SettingComponentProps<string>) {
  return (
    <div className="flex items-center gap-3">
      <input
        type="color"
        value={value.toLowerCase()}
        onChange={(event) => {
          const nextValue = event.target.value.toUpperCase()
          updateValue(nextValue)
        }}
        className="h-9 w-14 cursor-pointer rounded-sm border b-4 bg-transparent p-0"
      />
      <span className="text-xs font-mono text-2">{value.toUpperCase()}</span>
    </div>
  )
}

export const kclPreferences = {
  app: {
    allowOrbitInSketchMode: defineSetting<boolean>(
      {
        /** Unhide this once we make sketch mode unbreakable */
        hideOnPlatform: 'both',
        defaultValue: false,
        description: 'Toggle free camera while in sketch mode.',
        validate: (v) => typeof v === 'boolean',
      },
      stored('app', 'allow_orbit_in_sketch_mode', 'boolean', true)
    ),
    namedViews: defineSetting<{ [key in string]: NamedView }>({
      feedback: false,
      defaultValue: {},
      validate: (_v) => true,
      hideOnLevel: 'user',
    }),
  },
  modeling: {
    defaultUnit: defineSetting<BaseUnit>({
      defaultValue: DEFAULT_DEFAULT_LENGTH_UNIT,
      description:
        'Set the default length unit setting value to give any new files.',
      validate: (v) => baseUnitsUnion.includes(v),
      commandConfig: {
        inputType: 'options',
        defaultValueFromContext: (context) =>
          context.modeling.defaultUnit.current,
        options: (cmdContext, settingsContext) =>
          Object.values(baseUnitsUnion).map((v) => ({
            name: v,
            value: v,
            isCurrent:
              v ===
              settingsContext.modeling.defaultUnit[
                cmdContext.argumentsToSubmit.level as SettingsLevel
              ],
          })),
      },
    }),
    enableSSAO: defineSetting<boolean>({
      defaultValue: true,
      hideOnLevel: 'project',
      description:
        'Add ambient occlusion. Unavailable with Retro CAD and Phosphor.',
      validate: (v) => typeof v === 'boolean',
      isEnabled: (context) =>
        context.modeling.viewportRendering.current === 'default',
    }),
    useLocalRenderer: defineSetting<boolean>(
      {
        defaultValue: true,
        hideOnLevel: 'project',
        description:
          'Render the 3D scene on this device instead of streaming it as video from the engine.',
        validate: (v) => typeof v === 'boolean',
        commandConfig: {
          inputType: 'boolean',
        },
        // geometryOnly reads as false without a session, so check for one first.
        restartRequired: (value, engineCommandManager) =>
          engineCommandManager.connection !== undefined &&
          engineCommandManager.geometryOnly !== value,
      },
      stored('modeling', 'use_local_renderer', 'boolean')
    ),
    viewportRendering: defineSetting<ViewportRendering>(
      {
        title: 'Rendering style',
        hideOnLevel: 'project',
        defaultValue: 'default',
        description: 'Choose how models look in the viewport.',
        validate: isViewportRendering,
        commandConfig: {
          inputType: 'options',
          defaultValueFromContext: (context) =>
            context.modeling.viewportRendering.current,
          options: (_cmdContext, settingsContext) =>
            viewportRenderingOptions.map((option) => ({
              ...option,
              isCurrent:
                settingsContext.modeling.viewportRendering.shouldShowCurrentLabel(
                  'user',
                  option.value
                ),
            })),
        },
      },
      stored('modeling', 'viewport_rendering', {
        fromToml: viewportRenderingFromStoredValue,
        toToml: (value) => (isViewportRendering(value) ? value : 'default'),
      })
    ),
    backfaceColor: defineSetting<string>({
      preview: true,
      defaultValue: DEFAULT_BACKFACE_COLOR,
      description: 'Default backface color for surfaces.',
      hideOnLevel: 'project',
      validate: (v) => typeof v === 'string' && hexToRgba(v) !== null,
      commandConfig: {
        inputType: 'color',
        defaultValueFromContext: (context) =>
          context.modeling.backfaceColor.current,
      },
      Component: BackfaceColorInput,
    }),
    mouseControls: defineSetting<CameraSystem>(
      {
        defaultValue: 'Zoo',
        description: 'The controls for how to navigate the 3D view.',
        validate: (v) => cameraSystems.includes(v),
        hideOnLevel: 'project',
        commandConfig: {
          inputType: 'options',
          defaultValueFromContext: (context) =>
            context.modeling.mouseControls.current,
          options: (cmdContext, settingsContext) =>
            Object.values(cameraSystems).map((v) => ({
              name: v,
              value: v,
              isCurrent:
                v ===
                settingsContext.modeling.mouseControls.shouldShowCurrentLabel(
                  cmdContext.argumentsToSubmit.level as SettingsLevel
                ),
            })),
        },
        Component: ({ value, updateValue }) => (
          <>
            <select
              id="camera-controls"
              className="block w-full px-3 py-1 bg-transparent border b-4"
              value={value}
              onChange={(e) => updateValue(e.target.value as CameraSystem)}
            >
              {cameraSystems.map((program) => (
                <option key={program} value={program}>
                  {program}
                </option>
              ))}
            </select>
            <ul className="mx-0 my-2 flex flex-col gap-2 text-sm">
              <li className="grid grid-cols-4 gap-1">
                <strong>Pan</strong>
                <p className="col-span-3 leading-tight">
                  {cameraMouseDragGuards[value].pan.description}
                </p>
              </li>
              <li className="grid grid-cols-4 gap-1">
                <strong>Zoom</strong>
                <p className="col-span-3 leading-tight">
                  {cameraMouseDragGuards[value].zoom.description}
                </p>
              </li>
              <li className="grid grid-cols-4 gap-1">
                <strong>Rotate</strong>
                <p className="col-span-3 leading-tight">
                  {cameraMouseDragGuards[value].rotate.description}
                </p>
              </li>
            </ul>
          </>
        ),
      },
      stored('modeling', 'mouse_controls', {
        fromToml: (value) =>
          typeof value === 'string'
            ? mouseControlsToCameraSystem(value as never)
            : undefined,
        toToml: (value) =>
          typeof value === 'string'
            ? cameraSystemToMouseControl(value as never)
            : undefined,
      })
    ),
    enableTouchControls: defineSetting<boolean>(
      {
        defaultValue: true,
        hideOnLevel: 'project',
        description:
          'Enable touch events to navigate the 3D scene. When enabled, orbit with one-finger drag, pan with two-finger drag, and zoom with pinch.',
        validate: (v) => typeof v === 'boolean',
        commandConfig: {
          inputType: 'boolean',
        },
      },
      stored('modeling', 'enable_touch_controls', 'boolean')
    ),
    cameraProjection: defineSetting<CameraProjectionType>({
      defaultValue: 'orthographic',
      hideOnLevel: 'project',
      description:
        'Projection method applied to the 3D view, perspective or orthographic.',
      validate: (v) => ['perspective', 'orthographic'].includes(v),
      commandConfig: {
        inputType: 'options',
        // This is how we could have toggling behavior for a non-boolean argument:
        // Set it to "skippable", and make the default value the opposite of the current value
        // skip: true,
        defaultValueFromContext: (context) =>
          context.modeling.cameraProjection.current === 'perspective'
            ? 'orthographic'
            : 'perspective',
        options: (cmdContext, settingsContext) =>
          (['perspective', 'orthographic'] as const).map((v) => ({
            name: capitaliseFC(v),
            value: v,
            isCurrent:
              settingsContext.modeling.cameraProjection.shouldShowCurrentLabel(
                cmdContext.argumentsToSubmit.level as SettingsLevel,
                v
              ),
          })),
      },
    }),
    cameraOrbit: defineSetting<CameraOrbitType>({
      defaultValue: 'spherical',
      hideOnLevel: 'project',
      description: 'What methodology to use for orbiting the camera.',
      validate: (v) => ['spherical', 'trackball'].includes(v),
      commandConfig: {
        inputType: 'options',
        defaultValueFromContext: (context) =>
          context.modeling.cameraOrbit.current,
        options: (cmdContext, settingsContext) =>
          (['spherical', 'trackball'] as const).map((v) => ({
            name: capitaliseFC(v),
            value: v,
            isCurrent:
              settingsContext.modeling.cameraOrbit.shouldShowCurrentLabel(
                cmdContext.argumentsToSubmit.level as SettingsLevel,
                v
              ),
          })),
      },
    }),
    gizmoType: defineSetting<'cube' | 'axis'>(
      {
        defaultValue: 'cube',
        hideOnLevel: 'project',
        description: 'Which type of orientation gizmo to use.',
        validate: (v) => v === 'cube' || v === 'axis',
        commandConfig: {
          inputType: 'options',
          defaultValueFromContext: (context) =>
            context.modeling.gizmoType.current,
          options: (cmdContext, settingsContext) =>
            (['cube', 'axis'] as const).map((v) => ({
              name: capitaliseFC(v),
              value: v,
              isCurrent:
                settingsContext.modeling.gizmoType.shouldShowCurrentLabel(
                  cmdContext.argumentsToSubmit.level as SettingsLevel,
                  v
                ),
            })),
        },
      },
      stored('modeling', 'gizmo_type', 'string')
    ),
    highlightEdges: defineSetting<boolean>({
      defaultValue: true,
      description: 'Whether to highlight edges of 3D objects.',
      validate: (v) => typeof v === 'boolean',
      commandConfig: {
        inputType: 'boolean',
      },
      hideOnLevel: 'project',
    }),
    showScaleGrid: defineSetting<boolean>({
      defaultValue: false,
      description: 'Whether to show a scale grid in the 3D modeling view.',
      validate: (v) => typeof v === 'boolean',
      commandConfig: {
        inputType: 'boolean',
      },
      hideOnLevel: 'project',
    }),
    showSketchGrid: defineSetting<boolean>(
      {
        defaultValue: false,
        description: 'Whether to show a grid while sketching.',
        validate: (v) => typeof v === 'boolean',
        commandConfig: {
          inputType: 'boolean',
        },
      },
      stored('modeling', 'show_sketch_grid', 'boolean', true)
    ),
    fixedSizeGrid: defineSetting<boolean>({
      defaultValue: true,
      description:
        'When enabled, the grid will use a fixed size based on your selected units rather than automatically scaling with zoom level.',
      validate: (v) => typeof v === 'boolean',
      commandConfig: {
        inputType: 'boolean',
      },
    }),
    majorGridSpacing: defineSetting<number>(
      {
        defaultValue: 1,
        description:
          'The space between major grid lines, specified in the current unit.',
        validate: (v) => typeof v === 'number',
        commandConfig: {
          inputType: 'number',
          min: 0,
        },
      },
      stored('modeling', 'major_grid_spacing', 'number', true)
    ),
    minorGridsPerMajor: defineSetting<number>(
      {
        defaultValue: 4,
        description: 'Number of minor grid lines per major grid line.',
        validate: (v) => typeof v === 'number',
        commandConfig: {
          inputType: 'number',
          min: 1,
          integer: true,
        },
      },
      stored('modeling', 'minor_grids_per_major', 'number', true)
    ),
    snapToGrid: defineSetting<boolean>(
      {
        defaultValue: false,
        description:
          'Snap the cursor to the unit grid when drawing lines, arcs, and other segment-based tools.',
        validate: (v) => typeof v === 'boolean',
        commandConfig: {
          inputType: 'boolean',
        },
      },
      stored('modeling', 'snap_to_grid', 'boolean', true)
    ),
    snapsPerMinor: defineSetting<number>(
      {
        defaultValue: 1,
        description:
          'Number of snaps between minor grid lines. 1 means snapping to every minor grid line.',
        validate: (v) => typeof v === 'number',
        isEnabled: (context) => context.modeling.snapToGrid.current,
        commandConfig: {
          inputType: 'number',
          min: 0.001,
        },
      },
      stored('modeling', 'snaps_per_minor', 'number', true)
    ),
  },
}
