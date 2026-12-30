import type { CameraSystem } from '@src/lib/cameraControls'
import type { PaneOpenBehavior } from '@src/lib/layout/types'
import type { ViewportRendering } from '@src/lib/settings/viewportRendering'
import type {
  Feature,
  PostEffectType,
  UnitAngle,
  UnitLength,
} from '@kittycad/lib'
import type { CameraOrbitType } from '@rust/kcl-lib/bindings/CameraOrbitType'
import type { CameraProjectionType } from '@rust/kcl-lib/bindings/CameraProjectionType'
import type { WarningLevel } from '@rust/kcl-lib/bindings/WarningLevel'
import type { CommandArgumentConfig } from '@src/lib/commandTypes'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import type { SettingsType } from '@src/lib/settings/initialSettings'
import type { Setting } from '@src/lib/settings/Setting'
import type { Themes } from '@src/lib/theme'
import type { AtLeast, Paths, PathValue } from '@src/lib/types'
import type { Registry } from 'plankton'
export type RgbaColor = {
  r: number
  g: number
  b: number
  a: number
}
/** The command definitions are part of SettingsType itself. Keep their
 * read access explicit so inferring a setting never depends on itself. */
type CommandSetting<T> = Pick<
  Setting<T>,
  'current' | 'user' | 'project' | 'shouldShowCurrentLabel'
>
interface SettingsCommandContext {
  app: {
    theme: CommandSetting<Themes>
    shininess: CommandSetting<'flat' | 'subtle' | 'polished'>
    chatColorScheme: CommandSetting<'blue' | 'green'>
    streamIdleMode: CommandSetting<number | undefined>
  }
  modeling: {
    defaultUnit: CommandSetting<BaseUnit>
    viewportRendering: CommandSetting<ViewportRendering>
    backfaceColor: CommandSetting<string>
    mouseControls: CommandSetting<CameraSystem>
    cameraProjection: CommandSetting<CameraProjectionType>
    cameraOrbit: CommandSetting<CameraOrbitType>
    gizmoType: CommandSetting<'cube' | 'axis'>
  }
  projects: { defaultProjectName: CommandSetting<string> }
  layout: { paneOpenBehavior: CommandSetting<PaneOpenBehavior> }
}

export interface SettingsViaQueryString {
  theme: Themes
  highlightEdges: boolean
  viewportRendering: PostEffectType
  showScaleGrid: boolean
  cameraProjection: CameraProjectionType
  cameraOrbit: CameraOrbitType
  backfaceColor: string
}
export const baseUnits = {
  imperial: ['in', 'ft', 'yd'],
  metric: ['mm', 'cm', 'm'],
} as const
export type BaseUnit = UnitLength
export const baseUnitsUnion = Object.values(baseUnits).flatMap((v) => v)
export const baseUnitLabels = {
  in: 'Inches',
  ft: 'Feet',
  yd: 'Yards',
  mm: 'Millimeters',
  cm: 'Centimeters',
  m: 'Meters',
} as const
export const warningLevels: WarningLevel[] = [
  {
    type: 'Allow',
  },
  {
    type: 'Warn',
  },
  {
    type: 'Deny',
  },
]
export type Toggle = 'On' | 'Off'
export type SettingsPaths = Exclude<Paths<SettingsType, 1>, keyof SettingsType>
type SetEvent<T extends SettingsPaths> = {
  type: `set.${T}`
  data: {
    level: SettingsLevel
    /** Clearing an override restores inheritance from the parent level. */
    value: PathValue<SettingsType, T>['default'] | undefined
  }
}
export type SetEventTypes = SetEvent<SettingsPaths>
export type WildcardSetEvent<T extends SettingsPaths = SettingsPaths> = {
  type: `*`
  data: {
    path: T
    level: SettingsLevel
    value: PathValue<SettingsType, T>['default']
  }
}
export type DynamicBooleanSetEvent = {
  type: `set.${'modeling' | 'plugins'}.${string}`
  data: {
    level: SettingsLevel
    value: boolean
  }
}

/** Platform values for hiding settings */
export type HideOnPlatformValue = 'web' | 'desktop' | 'both'
export interface SettingComponentProps<T = unknown> {
  value: T
  updateValue: (newValue: T) => void
  category: string
  settingName: string
  settingsLevel: SettingsLevel
  settingsContext: SettingsType
  registry: Registry
}
export interface SettingProps<T = unknown> {
  /**
   * The default value of the setting, used if no user or project value is set
   */
  defaultValue: T
  /**
   * The name of the setting, used in the settings panel
   */
  title?: string
  /**
   * A description of the setting, used in the settings panel
   */
  description?: string
  /**
   * A function that validates the setting value.
   * You can use this to either do simple type checks,
   * or do more thorough validation that
   * can't be done with TypeScript types alone.
   * @param v - The value to validate
   * @returns {boolean} - Whether the value is valid
   * @example
   * ```ts
   * const mySetting = new Setting<number>({
   *   defaultValue: 0,
   *   validate: (v) => v >= 0, // Only allow positive numbers
   * })
   * ```
   */
  validate: (v: T) => boolean
  isEnabled?: (settings: any) => boolean // TODO any not too nice
  hideWhenDisabled?: boolean
  /**
   * A command argument configuration for the setting.
   * If this is provided, the setting will appear in the command bar.
   */
  commandConfig?: AtLeast<
    CommandArgumentConfig<T, SettingsCommandContext>,
    'inputType'
  >
  /**
   * Whether to hide the setting on a certain level.
   * This will be applied in both the settings panel and the command bar.
   */
  hideOnLevel?: SettingsLevel
  /**
   * Whether to hide the setting on a certain platform.
   * This will be applied in both the settings panel and the command bar.
   */
  hideOnPlatform?:
    | HideOnPlatformValue
    | (() => Promise<HideOnPlatformValue | null>)
  /**
   * Whether to hide the setting unless a user feature flag is enabled.
   * This will be applied in the settings panel, settings search, and command bar.
   */
  hideWithoutFeature?: Feature
  /**
   * Whether to hide the setting on a specific platform unless a user feature
   * flag is enabled. This is useful when a feature flag gates web-only access
   * to a desktop-default capability.
   */
  hideWithoutFeatureOnPlatform?: Partial<
    Record<Exclude<HideOnPlatformValue, 'both'>, Feature>
  >
  /**
   * A React component to use for the setting in the settings panel.
   * If this is not provided but a commandConfig is, the `inputType`
   * of the commandConfig will be used to determine the component.
   * If this is not provided and there is no commandConfig, the
   * setting will not be able to be edited directly by the user.
   */
  Component?: React.ComponentType<SettingComponentProps<T>>
  /**
   * For settings that are only read when an engine session starts. Returns
   * true while the given value is not the one the live session is using, so
   * the settings panel can offer a restart.
   */
  restartRequired?: (
    value: T,
    engineCommandManager: ConnectionManager
  ) => boolean
}

/** The levels available to set settings at.
 * `project` settings are specific and saved in the project directory.
 * `user` settings are global and saved in the app config directory.
 */
export type SettingsLevel = 'user' | 'project'

/**
 * A utility type to transform the settings object
 * such that instead of having leaves of type `Setting<T>`,
 * it has leaves of type `T`.
 */
type RecursiveSettingsPayloads<T> = {
  [P in keyof T]: T[P] extends Setting<infer U>
    ? U
    : Partial<RecursiveSettingsPayloads<T[P]>>
}
export type SaveSettingsPayload = RecursiveSettingsPayloads<SettingsType>

/**
 * Annotation names for default units are defined on rust side in
 * rust/kcl-lib/src/execution/annotations.rs
 */
export interface KclSettingsAnnotation {
  defaultLengthUnit?: UnitLength
  defaultAngleUnit?: UnitAngle
  experimentalFeatures?: WarningLevel
}
