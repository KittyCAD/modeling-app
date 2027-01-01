import { computed, type ReadonlySignal } from '@preact/signals-core'
import type { Workspace } from '@src/lib/workspaces/layout'
import type { CameraOrbitType } from '@rust/kcl-lib/bindings/CameraOrbitType'
import type { CameraProjectionType } from '@rust/kcl-lib/bindings/CameraProjectionType'
import type { NamedView } from '@rust/kcl-lib/bindings/NamedView'
import type {
  LayoutsWithMetadata,
  PaneOpenBehavior,
} from '@src/lib/layout/types'
import { NIL as uuidNIL } from 'uuid'

import type { CameraSystem } from '@src/lib/cameraControls'
import { cameraMouseDragGuards, cameraSystems } from '@src/lib/cameraControls'
import {
  DEFAULT_BACKFACE_COLOR,
  DEFAULT_DEFAULT_LENGTH_UNIT,
  DEFAULT_PROJECT_NAME,
  REGEXP_UUIDV4,
} from '@src/lib/constants'
import { isDesktop } from '@src/lib/isDesktop'
import type { ProjectLibrarySetting } from '@src/lib/projectLibraries'
import type {
  DynamicSettingsCategories,
  ResolvedExtensionSettings,
} from '@src/lib/settings/extensionSettings'
import type {
  BaseUnit,
  SettingComponentProps,
  SettingsLevel,
} from '@src/lib/settings/settingsTypes'
import { baseUnitsUnion } from '@src/lib/settings/settingsTypes'
import { type ResolvedTheme, Themes } from '@src/lib/theme'
import { isEnumMember } from '@src/lib/types'
import { capitaliseFC, isArray } from '@src/lib/utils'
import { hexToRgba } from '@src/lib/utils'
import { Setting } from '@src/lib/settings/Setting'
import {
  isViewportRendering,
  viewportRenderingOptions,
  type ViewportRendering,
} from '@src/lib/settings/viewportRendering'

const MS_IN_MINUTE = 1000 * 60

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
        className="h-9 w-14 cursor-pointer rounded-sm border border-chalkboard-30 bg-transparent p-0"
      />
      <span className="text-xs font-mono text-chalkboard-70 dark:text-chalkboard-30">
        {value.toUpperCase()}
      </span>
    </div>
  )
}

function createCoreSettings() {
  const settings = {
    // Gotcha: Only settings that must be understood by Rust/KCL/CLI need a
    // matching schema in rust/kcl-lib. App-owned settings can stay TS-only if
    // settingsUtils serializes them through the opaque TOML passthrough.
    app: {
      /**
       * The overall appearance of the app: light, dark, or system
       */
      theme: new Setting<Themes>({
        hideOnLevel: 'project',
        defaultValue: Themes.System,
        description:
          'Choose light, dark, or system mode. Fixed palettes keep their own mode.',
        validate: (v) => isEnumMember(v, Themes),
        commandConfig: {
          inputType: 'options',
          defaultValueFromContext: ({ app }) =>
            app.theme.user ?? app.theme.default,
          options: (cmdContext, settingsContext) =>
            Object.values(Themes).map((v) => ({
              name: v,
              value: v,
              isCurrent: settingsContext.app.theme.shouldShowCurrentLabel(
                cmdContext.argumentsToSubmit.level as SettingsLevel,
                v
              ),
            })),
        },
      }),
      shininess: new Setting<'flat' | 'subtle' | 'polished'>({
        hideOnLevel: 'project',
        defaultValue: 'subtle',
        description: 'How shiny the appearance of the app is.',
        validate: (value) =>
          value === 'flat' || value === 'subtle' || value === 'polished',
        commandConfig: {
          inputType: 'options',
          defaultValueFromContext: (context) => context.app.shininess.current,
          options: [
            { name: 'Flat', value: 'flat' },
            { name: 'Subtle', value: 'subtle' },
            { name: 'Polished', value: 'polished' },
          ],
        },
      }),
      chatColorScheme: new Setting<'blue' | 'green'>({
        title: 'Chat color scheme',
        hideOnLevel: 'project',
        defaultValue: 'green',
        description:
          'Choose the accent color for Zookeeper messages and controls.',
        validate: (value) => value === 'blue' || value === 'green',
        commandConfig: {
          inputType: 'options',
          defaultValueFromContext: (context) =>
            context.app.chatColorScheme.current,
          options: [
            { name: 'Zoo blue', value: 'blue' },
            { name: 'Zookeeper Green', value: 'green' },
          ],
        },
      }),
      reduceMotion: new Setting<boolean>({
        defaultValue: false,
        hideOnLevel: 'project',
        description:
          'Show the composer and workspace areas immediately, without animation. System reduced motion preferences are always respected.',
        validate: (value) => typeof value === 'boolean',
        commandConfig: { inputType: 'boolean' },
      }),
      machineApi: new Setting<boolean>({
        defaultValue: false,
        hideOnLevel: 'project',
        hideOnPlatform: 'web',
        description:
          'Whether to enable Machine API discovery and printing controls on desktop.',
        validate: (v) => typeof v === 'boolean',
        commandConfig: {
          inputType: 'boolean',
        },
      }),
      /**
       * Zookeeper reasoning mode
       */
      zookeeperMode: new Setting<string | undefined>({
        defaultValue: undefined,
        hideOnPlatform: 'both',
        validate: (v) =>
          v === undefined || (typeof v === 'string' && v.length > 0),
        description: 'The default reasoning mode for Zookeeper.',
      }),
      /**
       * Stream resource saving behavior toggle
       */
      streamIdleMode: new Setting<number | undefined>({
        defaultValue: 1 * MS_IN_MINUTE,
        hideOnLevel: 'project',
        hideOnPlatform: 'both',
        description: 'Save bandwidth & battery.',
        validate: (v) =>
          String(v) == 'undefined' ||
          (Number(v) >= 0 && Number(v) <= 60 * MS_IN_MINUTE),
        commandConfig: {
          inputType: 'options',
          defaultValueFromContext: (context) =>
            context.app.streamIdleMode.current,
          options: (cmdContext, settingsContext) =>
            [
              undefined,
              5 * 1000,
              30 * 1000,
              1 * MS_IN_MINUTE,
              2 * MS_IN_MINUTE,
              5 * MS_IN_MINUTE,
              15 * MS_IN_MINUTE,
              30 * MS_IN_MINUTE,
              60 * MS_IN_MINUTE,
            ].map((v) => ({
              name:
                v === undefined
                  ? 'Off'
                  : v < MS_IN_MINUTE
                    ? `${Math.floor(v / 1000)} seconds`
                    : `${Math.floor(v / MS_IN_MINUTE)} minutes`,
              value: v,
              isCurrent:
                v ===
                settingsContext.app.streamIdleMode[
                  cmdContext.argumentsToSubmit.level as SettingsLevel
                ],
            })),
        },
      }),
      allowOrbitInSketchMode: new Setting<boolean>({
        /** Unhide this once we make sketch mode unbreakable */
        hideOnPlatform: 'both',
        defaultValue: false,
        description: 'Toggle free camera while in sketch mode.',
        validate: (v) => typeof v === 'boolean',
      }),
      projectDirectory: new Setting<string>({
        defaultValue: '', // gets set async in settingsUtils.ts
        description: 'The directory to save and load projects from.',
        hideOnLevel: 'project',
        hideOnPlatform: 'both',
        validate: (v) =>
          typeof v === 'string' && (v.length > 0 || !isDesktop()),
      }),
      namedViews: new Setting<{ [key in string]: NamedView }>({
        defaultValue: {},
        validate: (_v) => true,
        hideOnLevel: 'user',
      }),
      showAllFiles: new Setting<boolean>({
        defaultValue: false,
        hideOnLevel: 'project',
        description:
          'Show all project files in the file pane, including dotfiles and configuration files.',
        validate: (v) => typeof v === 'boolean',
      }),
    },
    /**
     * App-owned debug settings.
     *
     * These stay in TypeScript and round-trip through an opaque `debug`
     * section so we can keep app-only debugging tools out of the Rust schema.
     */
    debug: {
      /**
       * Whether to show the Variables, Logs, and Debug panes, which let you
       * inspect app and execution state while developing.
       */
      showPanel: new Setting<boolean>({
        defaultValue: false,
        description:
          'Whether to show the Variables, Logs, and Debug pane development tools.',
        validate: (v) => typeof v === 'boolean',
        commandConfig: {
          inputType: 'boolean',
        },
      }),
      /**
       * Whether to show the current modeling machine state in the status bar.
       */
      showModelingMachineState: new Setting<boolean>({
        defaultValue: false,
        description:
          'Whether to show the current modeling machine state in the status bar.',
        validate: (v) => typeof v === 'boolean',
        commandConfig: {
          inputType: 'boolean',
        },
      }),
    },
    /**
     * Settings that affect the behavior while modeling.
     */
    modeling: {
      /**
       * The default unit to use in modeling dimensions
       */
      defaultUnit: new Setting<BaseUnit>({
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
      enableSSAO: new Setting<boolean>({
        defaultValue: true,
        hideOnLevel: 'project',
        description:
          'Add ambient occlusion. Unavailable with Retro CAD and Phosphor.',
        validate: (v) => typeof v === 'boolean',
        isEnabled: (context) =>
          context.modeling.viewportRendering.current === 'default',
      }),
      /**
       * Whether the 3D scene is rendered on this device or streamed as video
       * from the engine. Read once when the scene mounts, because each renderer
       * needs its own kind of engine session.
       */
      useLocalRenderer: new Setting<boolean>({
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
      }),
      executeKclOnEngine: new Setting<boolean>({
        title: 'Execute KCL on Engine',
        defaultValue: true,
        hideOnLevel: 'project',
        description:
          'Send KCL source and imported files to Engine for full builds with Local Renderer. Sketch editing stays local.',
        validate: (v) => typeof v === 'boolean',
        isEnabled: (context) => context.modeling.useLocalRenderer.current,
        commandConfig: { inputType: 'boolean' },
      }),
      viewportRendering: new Setting<ViewportRendering>({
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
      }),
      backfaceColor: new Setting<string>({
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
      /**
       * The controls for how to navigate the 3D view
       */
      mouseControls: new Setting<CameraSystem>({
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
              className="block w-full px-3 py-1 bg-transparent border border-chalkboard-30"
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
      }),
      /** Whether to enable the touch listeners for controlling the camera, which run separate from the mouse control listeners
       *
       */
      enableTouchControls: new Setting<boolean>({
        defaultValue: true,
        hideOnLevel: 'project',
        description:
          'Enable touch events to navigate the 3D scene. When enabled, orbit with one-finger drag, pan with two-finger drag, and zoom with pinch.',
        validate: (v) => typeof v === 'boolean',
        commandConfig: {
          inputType: 'boolean',
        },
      }),
      /**
       * Projection method applied to the 3D view, perspective or orthographic
       */
      cameraProjection: new Setting<CameraProjectionType>({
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
      /**
       * What methodology to use for orbiting the camera
       */
      cameraOrbit: new Setting<CameraOrbitType>({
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
      /**
       * Which type of orientation gizmo to use
       */
      gizmoType: new Setting<'cube' | 'axis'>({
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
      }),
      /**
       * Whether to highlight edges of 3D objects
       */
      highlightEdges: new Setting<boolean>({
        defaultValue: true,
        description: 'Whether to highlight edges of 3D objects.',
        validate: (v) => typeof v === 'boolean',
        commandConfig: {
          inputType: 'boolean',
        },
        hideOnLevel: 'project',
      }),
      /**
       * Whether to show a scale grid in the 3D modeling view
       */
      showScaleGrid: new Setting<boolean>({
        defaultValue: false,
        description: 'Whether to show a scale grid in the 3D modeling view.',
        validate: (v) => typeof v === 'boolean',
        commandConfig: {
          inputType: 'boolean',
        },
        hideOnLevel: 'project',
      }),
      showSketchGrid: new Setting<boolean>({
        defaultValue: false,
        description: 'Whether to show a grid while sketching.',
        validate: (v) => typeof v === 'boolean',
        commandConfig: {
          inputType: 'boolean',
        },
      }),
      fixedSizeGrid: new Setting<boolean>({
        defaultValue: true,
        description:
          'When enabled, the grid will use a fixed size based on your selected units rather than automatically scaling with zoom level.',
        validate: (v) => typeof v === 'boolean',
        commandConfig: {
          inputType: 'boolean',
        },
      }),
      majorGridSpacing: new Setting<number>({
        defaultValue: 1,
        description:
          'The space between major grid lines, specified in the current unit.',
        validate: (v) => typeof v === 'number',
        commandConfig: {
          inputType: 'number',
          min: 0,
        },
      }),
      minorGridsPerMajor: new Setting<number>({
        defaultValue: 4,
        description: 'Number of minor grid lines per major grid line.',
        validate: (v) => typeof v === 'number',
        commandConfig: {
          inputType: 'number',
          min: 1,
          integer: true,
        },
      }),
      snapToGrid: new Setting<boolean>({
        defaultValue: false,
        description:
          'Snap the cursor to the unit grid when drawing lines, arcs, and other segment-based tools.',
        validate: (v) => typeof v === 'boolean',
        commandConfig: {
          inputType: 'boolean',
        },
      }),
      snapsPerMinor: new Setting<number>({
        defaultValue: 1,
        description:
          'Number of snaps between minor grid lines. 1 means snapping to every minor grid line.',
        validate: (v) => typeof v === 'number',
        isEnabled: (context) => context.modeling.snapToGrid.current,
        commandConfig: {
          inputType: 'number',
          min: 0.001,
        },
      }),

      /**
       * TODO: This setting is not yet implemented.
       * Whether to turn off animations and other motion effects
       */
      // reduceMotion: new Setting<boolean>({
      //   defaultValue: false,
      //   description: 'Whether to turn off animations and other motion effects.',
      //   validate: (v) => typeof v === 'boolean',
      //   commandConfig: {
      //     inputType: 'boolean',
      //   },
      //   hideOnLevel: 'project',
      // }),
      /**
       * TODO: This setting is not yet implemented.
       * Whether to move to view the sketch plane orthogonally
       * when creating entering or creating a sketch.
       */
      // moveOrthoginalToSketch: new Setting<boolean>({
      //   defaultValue: false,
      //   description: 'Whether to move to view sketch planes orthogonally.',
      //   validate: (v) => typeof v === 'boolean',
      //   commandConfig: {
      //     inputType: 'boolean',
      //   },
      // }),
    },
    /**
     * App-owned editor settings.
     *
     * These are intentionally defined only in TypeScript and round-trip through
     * the settings TOML as an opaque `text_editor` section. That keeps the Rust
     * schema focused on CLI/KCL concerns and makes this group easier to move
     * behind a bundled editor/plugin later.
     */
    textEditor: {
      /**
       * Whether to wrap text in the editor or overflow with scroll
       */
      textWrapping: new Setting<boolean>({
        hideOnLevel: 'project',
        defaultValue: true,
        description:
          'Whether to wrap text in the editor or overflow with scroll.',
        validate: (v) => typeof v === 'boolean',
        commandConfig: {
          inputType: 'boolean',
        },
      }),
      /**
       * Whether to make the cursor blink in the editor
       */
      blinkingCursor: new Setting<boolean>({
        hideOnLevel: 'project',
        defaultValue: true,
        description: 'Whether to make the cursor blink in the editor.',
        validate: (v) => typeof v === 'boolean',
        commandConfig: {
          inputType: 'boolean',
        },
      }),
    },
    /**
     * App-owned project-management settings.
     *
     * These stay in TypeScript and round-trip through opaque TOML sections so
     * they can move into a future project-management extension without
     * expanding the Rust/CLI schema.
     */
    projects: {
      /**
       * The default project name to use when creating a new project
       */
      defaultProjectName: new Setting<string>({
        defaultValue: DEFAULT_PROJECT_NAME,
        description:
          'The default project name to use when creating a new project.',
        validate: (v) => typeof v === 'string' && v.length > 0,
        commandConfig: {
          inputType: 'string',
          defaultValueFromContext: (context) =>
            context.projects.defaultProjectName.current,
        },
        hideOnLevel: 'project',
        hideOnPlatform: 'web',
      }),
      /**
       * TODO: This setting is not yet implemented.
       * It requires more sophisticated fallback logic if the user sets this setting to a
       * non-existent file. This setting is currently hardcoded to PROJECT_ENTRYPOINT.
       * The default file to open when a project is loaded
       */
      // entryPointFileName: new Setting<string>({
      //   defaultValue: PROJECT_ENTRYPOINT,
      //   description: 'The default file to open when a project is loaded.',
      //   validate: (v) => typeof v === 'string' && v.length > 0,
      //   commandConfig: {
      //     inputType: 'string',
      //     defaultValueFromContext: (context) =>
      //       context.projects.entryPointFileName.current,
      //   },
      //   hideOnLevel: 'project',
      // }),
    },
    /**
     * App-owned command bar settings.
     *
     * Keep these TS-only so the command palette can be bundled or extended
     * independently of the Rust settings schema.
     */
    commandBar: {
      /**
       * Whether to include settings in the command bar
       */
      includeSettings: new Setting<boolean>({
        defaultValue: true,
        description: 'Whether to include settings in the command bar.',
        validate: (v) => typeof v === 'boolean',
        commandConfig: {
          inputType: 'boolean',
        },
      }),
    },
    /**
     * App-owned layout settings.
     *
     * Layout preferences and hidden saved arrangements share the user settings
     * file with other TypeScript-only settings.
     */
    layout: {
      paneOpenBehavior: new Setting<PaneOpenBehavior>({
        defaultValue: 'multiple',
        description:
          'Open multiple tabs together or a single tab at a time in each panel group.',
        hideOnLevel: 'project',
        validate: (v) => v === 'multiple' || v === 'single',
        commandConfig: {
          inputType: 'options',
          defaultValueFromContext: (context) =>
            context.layout.paneOpenBehavior.current,
          options: [
            { name: 'Multiple', value: 'multiple' },
            { name: 'Single', value: 'single' },
          ],
        },
      }),
      configs: new Setting<LayoutsWithMetadata>({
        defaultValue: {},
        hideOnLevel: 'project',
        hideOnPlatform: 'both',
        validate: (v) =>
          typeof v === 'object' &&
          v !== null &&
          !isArray(v) &&
          Object.values(v).every(
            (layout) =>
              typeof layout === 'object' &&
              layout !== null &&
              'version' in layout &&
              typeof layout.version === 'string' &&
              'layout' in layout &&
              typeof layout.layout === 'object' &&
              layout.layout !== null
          ),
      }),
    },
    /** Settings that affect the behavior of the entire app,
     *  beyond just modeling or navigating, for example
     *  NOTE: before using the project id for anything, check it isn't the
     *  NIL uuid, which is the default value.
     */
    meta: {
      id: new Setting<string>({
        hideOnLevel: 'user',
        hideOnPlatform: 'both',
        defaultValue: uuidNIL,
        description: 'The unique project identifier.',
        // Never allow the user to change the id, only view it.
        validate: (v) => REGEXP_UUIDV4.test(v),
        Component: ({ value }) => {
          return (
            <div className="flex gap-4 p-1 border rounded-sm border-chalkboard-30">
              <input
                className="flex-grow text-xs px-2 bg-chalkboard-30 dark:bg-chalkboard-80 cursor-not-allowed"
                value={value}
                disabled
                data-testid="project-id"
              />
            </div>
          )
        },
      }),
    },
  }

  return settings
}

function instantiateExtensionSettings(
  resolved: ResolvedExtensionSettings
): DynamicSettingsCategories {
  return Object.fromEntries(
    Object.entries(resolved).map(([category, settings]) => [
      category,
      Object.fromEntries(
        Object.entries(settings).map(([settingName, definition]) => [
          settingName,
          definition.createSetting(),
        ])
      ),
    ])
  )
}

type CoreSettingsType = ReturnType<typeof createCoreSettings>

export type SettingsType = CoreSettingsType & {
  layout: CoreSettingsType['layout'] & {
    startupWorkspace: Setting<string | undefined>
    workspaces: Setting<readonly Workspace[]>
  }
  textEditor: CoreSettingsType['textEditor'] & { autosave: Setting<boolean> }
  app: CoreSettingsType['app'] & {
    colorPalette: Setting<string> & {
      readonly mode?: ReadonlySignal<ResolvedTheme | undefined>
    }
    libraries: Setting<ProjectLibrarySetting[]>
  }
  plugins: Record<string, Setting<boolean>>
}

export function createSettings(
  extensionSettings: ResolvedExtensionSettings = {}
): SettingsType {
  const settings = createCoreSettings() as SettingsType
  settings.plugins = {}

  // For now, core settings remain defined here and extension-provided settings
  // are merged into the same mutable settings object during app bootstrap.
  // A narrower follow-up can invert this so the signal output becomes the
  // canonical registry and core settings are just another contribution.
  Object.entries(instantiateExtensionSettings(extensionSettings)).forEach(
    ([category, categorySettings]) => {
      ;(settings as Record<string, Record<string, Setting<any>>>)[category] = {
        ...((settings as Record<string, Record<string, Setting<any>>>)[
          category
        ] ?? {}),
        ...categorySettings,
      }
    }
  )

  const { theme, colorPalette } = settings.app
  const mode = colorPalette?.mode
  if (mode) {
    // Apply a palette's mode without changing the preference saved to TOML.
    const preference = theme.currentSignal
    theme.currentSignal = computed(() => mode.value ?? preference.value)
  }

  return settings
}
