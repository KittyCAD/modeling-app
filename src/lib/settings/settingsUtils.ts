import type { Feature } from '@kittycad/lib'
import type { Configuration } from '@rust/kcl-lib/bindings/Configuration'
import type { NamedView } from '@rust/kcl-lib/bindings/NamedView'
import type { ProjectConfiguration } from '@rust/kcl-lib/bindings/ProjectConfiguration'
import type { JsonValue } from '@rust/kcl-lib/bindings/serde_json/JsonValue'
import {
  serializeConfiguration,
  serializeProjectConfiguration,
} from '@src/lang/wasm'
import {
  cameraSystemToMouseControl,
  mouseControlsToCameraSystem,
} from '@src/lib/cameraControls'
import {
  getInitialDefaultDir,
  overwriteProjectTomlWithNewSettings,
  readAppSettingsFile,
  readProjectSettingsFile,
  writeAppSettingsFile,
} from '@src/lib/desktop'
import { isDesktop } from '@src/lib/isDesktop'
import type {
  LayoutsWithMetadata,
  LayoutWithMetadata,
} from '@src/lib/layout/types'
import {
  createLayoutWithMetadata,
  parseLayoutJsonWithMigrations,
  parseLayoutWithMigrations,
} from '@src/lib/layout/utils'
import {
  getDefaultDirectoryProjectLibraryPath,
  isProjectLibrarySettings,
  mergeProjectLibrarySettings,
  type ProjectLibrarySetting,
} from '@src/lib/projectLibraries'
import type { ResolvedExtensionSettings } from '@src/lib/settings/extensionSettings'
import {
  createSettings,
  type SettingsType,
} from '@src/lib/settings/initialSettings'
import { Setting } from '@src/lib/settings/Setting'
import type {
  SaveSettingsPayload,
  SettingsLevel,
} from '@src/lib/settings/settingsTypes'
import { appThemeToTheme } from '@src/lib/theme'
import { err } from '@src/lib/trap'
import type { DeepPartial } from '@src/lib/types'
import { isArray } from '@src/lib/utils'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { SettingsActorType } from '@src/machines/settingsMachine'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { ProjectLibrarySettingDefaultPolicy } from '@src/registry/contracts/projectLibraries'
import { resolveProjectLibrarySettingDefaults } from '@src/registry/contracts/projectLibraries'
import {
  getViewportPostEffect,
  isViewportRendering,
  viewportRenderingFromStoredValue,
} from '@src/lib/settings/viewportRendering'
import decamelize from 'decamelize'
import { NIL as uuidNIL, v4 } from 'uuid'

const INITIALISM_MAPPING: Record<string, string> = {
  api: 'API',
  id: 'ID',
  ssao: 'SSAO',
  ui: 'UI',
  url: 'URL',
}

export function formatSettingsLabel(key: string): string {
  return decamelize(key, { separator: ' ' })
    .split(' ')
    .map((word) =>
      word in INITIALISM_MAPPING ? INITIALISM_MAPPING[word] : word
    )
    .join(' ')
}

type OmitNull<T> = T extends null ? undefined : T
const toUndefinedIfNull = <T>(a: T): OmitNull<T> =>
  (a === null ? undefined : a) as OmitNull<T>

function compactRecord<T extends Record<string, unknown>>(
  value: T
): Partial<T> | undefined {
  const compacted = Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined)
  ) as Partial<T>

  return Object.keys(compacted).length > 0 ? compacted : undefined
}

type TomlJsonObject = { [key: string]: JsonValue }

function asTomlJsonObject(value: unknown): TomlJsonObject | undefined {
  if (!value || typeof value !== 'object' || isArray(value)) {
    return undefined
  }

  return value as TomlJsonObject
}

function getTomlSettingsSection(
  settings: unknown,
  key: string
): TomlJsonObject | undefined {
  const settingsObject = asTomlJsonObject(settings)
  return asTomlJsonObject(settingsObject?.[key])
}

/** Read the user preference from the configuration sent to KCL. */
export function executeKclOnEngine(configuration: unknown): boolean {
  const settings = getTomlSettingsSection(configuration, 'settings')
  return (
    getTomlSettingsSection(settings, 'modeling')?.execute_kcl_on_engine === true
  )
}

type AppOnlySettingsFieldSelector = {
  category: keyof SaveSettingsPayload
  field: string
}

type AppOnlySettingCodec = {
  fromToml: (value: JsonValue | undefined) => unknown
  toToml: (value: unknown) => JsonValue | undefined
}

type AppOnlySettingsFieldDefinition = {
  selector: AppOnlySettingsFieldSelector
  tomlKey: string
  codec: AppOnlySettingCodec
}

type AppOnlySettingsSectionDefinition = {
  sectionKey: string
  fields: readonly AppOnlySettingsFieldDefinition[]
}

function getSettingsPayloadFieldValue(
  payload: DeepPartial<SaveSettingsPayload>,
  selector: AppOnlySettingsFieldSelector
): unknown {
  const payloadRecord = payload as Record<string, Record<string, unknown>>
  return payloadRecord[selector.category]?.[selector.field]
}

function setSettingsPayloadFieldValue(
  payload: DeepPartial<SaveSettingsPayload>,
  selector: AppOnlySettingsFieldSelector,
  value: unknown
) {
  const payloadRecord = payload as Record<string, Record<string, unknown>>
  payloadRecord[selector.category] = {
    ...(payloadRecord[selector.category] ?? {}),
    [selector.field]: value,
  }
}

function defineAppOnlySection(
  sectionKey: string,
  fields: readonly AppOnlySettingsFieldDefinition[]
): AppOnlySettingsSectionDefinition {
  return { sectionKey, fields }
}

function defineAppOnlyField(
  selector: AppOnlySettingsFieldSelector,
  tomlKey: string,
  codec: AppOnlySettingCodec
): AppOnlySettingsFieldDefinition {
  return { selector, tomlKey, codec }
}

function defineBooleanAppOnlyField(
  selector: AppOnlySettingsFieldSelector,
  tomlKey: string
): AppOnlySettingsFieldDefinition {
  return defineAppOnlyField(selector, tomlKey, {
    fromToml: (value) => (typeof value === 'boolean' ? value : undefined),
    toToml: (value) => (typeof value === 'boolean' ? value : undefined),
  })
}

function defineNumberAppOnlyField(
  selector: AppOnlySettingsFieldSelector,
  tomlKey: string
): AppOnlySettingsFieldDefinition {
  return defineAppOnlyField(selector, tomlKey, {
    fromToml: (value) => (typeof value === 'number' ? value : undefined),
    toToml: (value) => (typeof value === 'number' ? value : undefined),
  })
}

function defineStringAppOnlyField(
  selector: AppOnlySettingsFieldSelector,
  tomlKey: string
): AppOnlySettingsFieldDefinition {
  return defineAppOnlyField(selector, tomlKey, {
    fromToml: (value) => (typeof value === 'string' ? value : undefined),
    toToml: (value) => (typeof value === 'string' ? value : undefined),
  })
}

function defineMappedAppOnlyField(
  selector: AppOnlySettingsFieldSelector,
  tomlKey: string,
  codec: AppOnlySettingCodec
): AppOnlySettingsFieldDefinition {
  return defineAppOnlyField(selector, tomlKey, codec)
}

function parseLayoutSettingValue(value: unknown): LayoutWithMetadata | Error {
  if (typeof value === 'string') {
    return parseLayoutJsonWithMigrations(value)
  }

  return parseLayoutWithMigrations(value)
}

function defineLayoutsAppOnlyField(
  selector: AppOnlySettingsFieldSelector,
  tomlKey: string
): AppOnlySettingsFieldDefinition {
  return defineAppOnlyField(selector, tomlKey, {
    fromToml: (value) => {
      const layoutsValue =
        typeof value === 'string'
          ? (() => {
              try {
                return JSON.parse(value)
              } catch {
                return undefined
              }
            })()
          : value
      if (!layoutsValue || typeof layoutsValue !== 'object') {
        return undefined
      }

      const layouts = Object.entries(layoutsValue).reduce<LayoutsWithMetadata>(
        (parsedLayouts, [name, layoutValue]) => {
          const parsed = parseLayoutSettingValue(layoutValue)
          if (!err(parsed)) {
            parsedLayouts[name] = parsed
          }
          return parsedLayouts
        },
        {}
      )

      return Object.keys(layouts).length > 0 ? layouts : undefined
    },
    toToml: (value) => {
      if (!value || typeof value !== 'object') {
        return undefined
      }

      const layouts = Object.entries(value).reduce<Record<string, string>>(
        (serializedLayouts, [name, layoutValue]) => {
          if (
            !layoutValue ||
            typeof layoutValue !== 'object' ||
            !('layout' in layoutValue) ||
            !layoutValue.layout
          ) {
            return serializedLayouts
          }

          const layoutWithMetadata =
            'version' in layoutValue && typeof layoutValue.version === 'string'
              ? (layoutValue as LayoutWithMetadata)
              : createLayoutWithMetadata(
                  layoutValue.layout as LayoutWithMetadata['layout']
                )
          serializedLayouts[name] = JSON.stringify(layoutWithMetadata)
          return serializedLayouts
        },
        {}
      )

      return Object.keys(layouts).length > 0 ? layouts : undefined
    },
  })
}

function readAppOnlySettingsPayload(
  settings: unknown,
  sections: readonly AppOnlySettingsSectionDefinition[]
): DeepPartial<SaveSettingsPayload> {
  const payload = {} as DeepPartial<SaveSettingsPayload>

  for (const sectionDef of sections) {
    const section = getTomlSettingsSection(settings, sectionDef.sectionKey)

    for (const fieldDef of sectionDef.fields) {
      const value = fieldDef.codec.fromToml(section?.[fieldDef.tomlKey])
      if (value !== undefined) {
        setSettingsPayloadFieldValue(payload, fieldDef.selector, value)
      }
    }
  }

  return payload
}

function writeAppOnlySettingsSections(
  payload: DeepPartial<SaveSettingsPayload>,
  sections: readonly AppOnlySettingsSectionDefinition[]
): Partial<Record<string, TomlJsonObject>> {
  return Object.fromEntries(
    sections
      .map((sectionDef) => {
        const section = compactRecord(
          Object.fromEntries(
            sectionDef.fields.map((fieldDef) => [
              fieldDef.tomlKey,
              fieldDef.codec.toToml(
                getSettingsPayloadFieldValue(payload, fieldDef.selector)
              ),
            ])
          )
        ) as TomlJsonObject | undefined

        return section ? [sectionDef.sectionKey, section] : undefined
      })
      .filter((entry) => entry !== undefined)
      .map((entry) => entry as [string, TomlJsonObject])
  )
}

function readExtensionSettingsPayload(
  settings: unknown,
  extensionSettings: ResolvedExtensionSettings,
  level: 'user' | 'project'
): DeepPartial<SaveSettingsPayload> {
  const payload = {} as DeepPartial<SaveSettingsPayload>
  const payloadRecord = payload as Record<string, Record<string, unknown>>

  for (const [category, settingDefs] of Object.entries(extensionSettings)) {
    for (const [settingName, definition] of Object.entries(settingDefs)) {
      const binding =
        level === 'user' ? definition.userToml : definition.projectToml
      if (!binding) {
        continue
      }

      const section = getTomlSettingsSection(settings, binding.sectionKey)
      const value = binding.fromToml(section?.[binding.tomlKey])
      if (value === undefined) {
        continue
      }

      if (!payloadRecord[category]) {
        payloadRecord[category] = {}
      }

      payloadRecord[category][settingName] = value
    }
  }

  return payload
}

function writeExtensionSettingsSections(
  payload: DeepPartial<SaveSettingsPayload>,
  extensionSettings: ResolvedExtensionSettings,
  level: 'user' | 'project'
): Partial<Record<string, TomlJsonObject>> {
  const groupedSections = new Map<string, TomlJsonObject>()
  const payloadRecord = payload as Record<string, Record<string, unknown>>

  for (const [category, settingDefs] of Object.entries(extensionSettings)) {
    for (const [settingName, definition] of Object.entries(settingDefs)) {
      const binding =
        level === 'user' ? definition.userToml : definition.projectToml
      if (!binding) {
        continue
      }

      const categoryValues = payloadRecord[category]
      const value = binding.toToml(categoryValues?.[settingName])
      if (value === undefined) {
        continue
      }

      const section = groupedSections.get(binding.sectionKey) ?? {}
      section[binding.tomlKey] = value
      groupedSections.set(binding.sectionKey, section)
    }
  }

  return Object.fromEntries(groupedSections.entries())
}

function mergeSettingsPayloads(
  ...payloads: DeepPartial<SaveSettingsPayload>[]
): DeepPartial<SaveSettingsPayload> {
  return payloads.reduce(
    (merged, payload) => {
      const mergedRecord = merged as Record<string, Record<string, unknown>>
      for (const [category, value] of Object.entries(payload)) {
        if (!value) {
          continue
        }

        mergedRecord[category] = {
          ...(mergedRecord[category] ?? {}),
          ...(value as Record<string, unknown>),
        }
      }

      return merged
    },
    {} as DeepPartial<SaveSettingsPayload>
  )
}

function withLegacyProjectDirectoryMirroredFromLibraries(
  payload: DeepPartial<SaveSettingsPayload>
): DeepPartial<SaveSettingsPayload> {
  const libraries = payload.app?.libraries
  if (!isProjectLibrarySettings(libraries)) {
    return payload
  }

  const defaultDirectoryLibraryPath =
    getDefaultDirectoryProjectLibraryPath(libraries)
  if (!defaultDirectoryLibraryPath) {
    return payload
  }

  return mergeSettingsPayloads(payload, {
    app: {
      projectDirectory: defaultDirectoryLibraryPath,
    },
  })
}

function mergeTomlSections(
  ...sections: (Record<string, unknown> | undefined)[]
): Record<string, unknown> | undefined {
  return compactRecord(
    Object.assign({}, ...sections.filter((section) => section !== undefined))
  )
}

function mergeSettingsSectionMaps(
  ...sectionMaps: Partial<Record<string, TomlJsonObject>>[]
): Partial<Record<string, TomlJsonObject>> {
  const merged = new Map<string, TomlJsonObject>()

  for (const sectionMap of sectionMaps) {
    for (const [sectionKey, sectionValue] of Object.entries(sectionMap)) {
      merged.set(sectionKey, {
        ...(merged.get(sectionKey) ?? {}),
        ...sectionValue,
      })
    }
  }

  return Object.fromEntries(merged.entries())
}

// App-owned settings sections are serialized through Rust as opaque TOML
// sections or flattened fields so the app can evolve them without expanding
// the CLI/KCL schema. This registry is the migration path for future
// plugin-owned settings bundles as well.
const USER_APP_ONLY_SETTINGS_SECTIONS = [
  defineAppOnlySection('app', [
    defineStringAppOnlyField(
      { category: 'app', field: 'shininess' },
      'shininess'
    ),
    defineStringAppOnlyField(
      { category: 'app', field: 'chatColorScheme' },
      'chat_color_scheme'
    ),
    defineBooleanAppOnlyField(
      { category: 'app', field: 'reduceMotion' },
      'reduce_motion'
    ),
    defineBooleanAppOnlyField(
      { category: 'app', field: 'allowOrbitInSketchMode' },
      'allow_orbit_in_sketch_mode'
    ),
    defineBooleanAppOnlyField(
      { category: 'app', field: 'machineApi' },
      'machine_api'
    ),
    defineBooleanAppOnlyField(
      { category: 'app', field: 'showAllFiles' },
      'show_all_files'
    ),
  ]),
  defineAppOnlySection('debug', [
    defineBooleanAppOnlyField(
      { category: 'debug', field: 'showPanel' },
      'show_panel'
    ),
    defineBooleanAppOnlyField(
      { category: 'debug', field: 'showModelingMachineState' },
      'show_modeling_machine_state'
    ),
  ]),
  defineAppOnlySection('modeling', [
    defineMappedAppOnlyField(
      { category: 'modeling', field: 'viewportRendering' },
      'viewport_rendering',
      {
        fromToml: viewportRenderingFromStoredValue,
        toToml: (value) => (isViewportRendering(value) ? value : 'default'),
      }
    ),
    defineMappedAppOnlyField(
      { category: 'modeling', field: 'mouseControls' },
      'mouse_controls',
      {
        fromToml: (value) =>
          typeof value === 'string'
            ? mouseControlsToCameraSystem(value as never)
            : undefined,
        toToml: (value) =>
          typeof value === 'string'
            ? cameraSystemToMouseControl(value as never)
            : undefined,
      }
    ),
    defineStringAppOnlyField(
      { category: 'modeling', field: 'gizmoType' },
      'gizmo_type'
    ),
    defineBooleanAppOnlyField(
      { category: 'modeling', field: 'enableTouchControls' },
      'enable_touch_controls'
    ),
    defineBooleanAppOnlyField(
      { category: 'modeling', field: 'useLocalRenderer' },
      'use_local_renderer'
    ),
    defineBooleanAppOnlyField(
      { category: 'modeling', field: 'executeKclOnEngine' },
      'execute_kcl_on_engine'
    ),
    defineBooleanAppOnlyField(
      { category: 'modeling', field: 'showSketchGrid' },
      'show_sketch_grid'
    ),
    defineBooleanAppOnlyField(
      { category: 'modeling', field: 'snapToGrid' },
      'snap_to_grid'
    ),
    defineNumberAppOnlyField(
      { category: 'modeling', field: 'majorGridSpacing' },
      'major_grid_spacing'
    ),
    defineNumberAppOnlyField(
      { category: 'modeling', field: 'minorGridsPerMajor' },
      'minor_grids_per_major'
    ),
    defineNumberAppOnlyField(
      { category: 'modeling', field: 'snapsPerMinor' },
      'snaps_per_minor'
    ),
  ]),
  defineAppOnlySection('project', [
    defineStringAppOnlyField(
      { category: 'app', field: 'projectDirectory' },
      'directory'
    ),
    defineStringAppOnlyField(
      { category: 'projects', field: 'defaultProjectName' },
      'default_project_name'
    ),
  ]),
  defineAppOnlySection('command_bar', [
    defineBooleanAppOnlyField(
      { category: 'commandBar', field: 'includeSettings' },
      'include_settings'
    ),
  ]),
  defineAppOnlySection('text_editor', [
    defineBooleanAppOnlyField(
      { category: 'textEditor', field: 'textWrapping' },
      'text_wrapping'
    ),
    defineBooleanAppOnlyField(
      { category: 'textEditor', field: 'blinkingCursor' },
      'blinking_cursor'
    ),
  ]),
  defineAppOnlySection('layout', [
    defineMappedAppOnlyField(
      { category: 'layout', field: 'paneOpenBehavior' },
      'tab_open_behavior',
      {
        fromToml: (value) =>
          value === 'multiple' || value === 'single' ? value : undefined,
        toToml: (value) =>
          value === 'multiple' || value === 'single' ? value : undefined,
      }
    ),
    defineLayoutsAppOnlyField(
      { category: 'layout', field: 'configs' },
      'configs'
    ),
  ]),
] as const

const PROJECT_APP_ONLY_SETTINGS_SECTIONS = [
  defineAppOnlySection('app', [
    defineBooleanAppOnlyField(
      { category: 'app', field: 'allowOrbitInSketchMode' },
      'allow_orbit_in_sketch_mode'
    ),
  ]),
  defineAppOnlySection('debug', [
    defineBooleanAppOnlyField(
      { category: 'debug', field: 'showPanel' },
      'show_panel'
    ),
    defineBooleanAppOnlyField(
      { category: 'debug', field: 'showModelingMachineState' },
      'show_modeling_machine_state'
    ),
  ]),
  defineAppOnlySection('modeling', [
    defineBooleanAppOnlyField(
      { category: 'modeling', field: 'showSketchGrid' },
      'show_sketch_grid'
    ),
    defineBooleanAppOnlyField(
      { category: 'modeling', field: 'snapToGrid' },
      'snap_to_grid'
    ),
    defineNumberAppOnlyField(
      { category: 'modeling', field: 'majorGridSpacing' },
      'major_grid_spacing'
    ),
    defineNumberAppOnlyField(
      { category: 'modeling', field: 'minorGridsPerMajor' },
      'minor_grids_per_major'
    ),
    defineNumberAppOnlyField(
      { category: 'modeling', field: 'snapsPerMinor' },
      'snaps_per_minor'
    ),
  ]),
  defineAppOnlySection('command_bar', [
    defineBooleanAppOnlyField(
      { category: 'commandBar', field: 'includeSettings' },
      'include_settings'
    ),
  ]),
  defineAppOnlySection('text_editor', [
    defineBooleanAppOnlyField(
      { category: 'textEditor', field: 'textWrapping' },
      'text_wrapping'
    ),
    defineBooleanAppOnlyField(
      { category: 'textEditor', field: 'blinkingCursor' },
      'blinking_cursor'
    ),
  ]),
] as const

/**
 * Convert from a rust settings struct into the JS settings struct.
 * We do this because the JS settings type has all the fancy shit
 * for hiding and showing settings.
 **/
export function configurationToSettingsPayload(
  configuration: DeepPartial<Configuration>,
  extensionSettings: ResolvedExtensionSettings = {}
): DeepPartial<SaveSettingsPayload> {
  const storedStyle = getTomlSettingsSection(
    configuration?.settings,
    'modeling'
  )?.viewport_rendering
  const enableSSAO =
    storedStyle === 'ssao'
      ? true
      : storedStyle === 'noeffect'
        ? false
        : toUndefinedIfNull(configuration?.settings?.modeling?.enable_ssao)
  const payload = mergeSettingsPayloads(
    {
      app: {
        theme: configuration?.settings?.app?.appearance?.theme
          ? appThemeToTheme(configuration?.settings?.app?.appearance?.theme)
          : undefined,
        streamIdleMode: toUndefinedIfNull(
          configuration?.settings?.app?.stream_idle_mode
        ),
      },
      modeling: {
        defaultUnit: toUndefinedIfNull(
          configuration?.settings?.modeling?.base_unit
        ),
        cameraProjection: toUndefinedIfNull(
          configuration?.settings?.modeling?.camera_projection
        ),
        cameraOrbit: toUndefinedIfNull(
          configuration?.settings?.modeling?.camera_orbit
        ),
        highlightEdges: toUndefinedIfNull(
          configuration?.settings?.modeling?.highlight_edges
        ),
        enableSSAO,
        backfaceColor: toUndefinedIfNull(
          configuration?.settings?.modeling?.backface_color
        ),
        showScaleGrid: toUndefinedIfNull(
          configuration?.settings?.modeling?.show_scale_grid
        ),
        fixedSizeGrid: toUndefinedIfNull(
          configuration?.settings?.modeling?.fixed_size_grid
        ),
      },
    },
    readAppOnlySettingsPayload(
      configuration?.settings,
      USER_APP_ONLY_SETTINGS_SECTIONS
    ),
    readExtensionSettingsPayload(
      configuration?.settings,
      extensionSettings,
      'user'
    )
  )

  return withLegacyProjectDirectoryMirroredFromLibraries(payload)
}

export function settingsPayloadToConfiguration(
  configuration: DeepPartial<SaveSettingsPayload>,
  extensionSettings: ResolvedExtensionSettings = {}
): DeepPartial<Configuration> {
  const configurationWithLegacyProjectDirectory =
    withLegacyProjectDirectoryMirroredFromLibraries(configuration)
  const appearance = compactRecord({
    theme: toUndefinedIfNull(
      configurationWithLegacyProjectDirectory?.app?.theme
    ),
  })

  const typedAppSection = compactRecord({
    appearance,
    stream_idle_mode: toUndefinedIfNull(
      configurationWithLegacyProjectDirectory?.app?.streamIdleMode
    ),
  })

  const typedModelingSection = compactRecord({
    base_unit: toUndefinedIfNull(
      configurationWithLegacyProjectDirectory?.modeling?.defaultUnit
    ),
    camera_projection: toUndefinedIfNull(
      configurationWithLegacyProjectDirectory?.modeling?.cameraProjection
    ),
    camera_orbit: toUndefinedIfNull(
      configurationWithLegacyProjectDirectory?.modeling?.cameraOrbit
    ),
    highlight_edges: toUndefinedIfNull(
      configurationWithLegacyProjectDirectory?.modeling?.highlightEdges
    ),
    enable_ssao: toUndefinedIfNull(
      configurationWithLegacyProjectDirectory?.modeling?.enableSSAO
    ),
    backface_color: toUndefinedIfNull(
      configurationWithLegacyProjectDirectory?.modeling?.backfaceColor
    ),
    show_scale_grid: toUndefinedIfNull(
      configurationWithLegacyProjectDirectory?.modeling?.showScaleGrid
    ),
    fixed_size_grid: toUndefinedIfNull(
      configurationWithLegacyProjectDirectory?.modeling?.fixedSizeGrid
    ),
  })

  const appOnlySections = mergeSettingsSectionMaps(
    writeAppOnlySettingsSections(
      configurationWithLegacyProjectDirectory,
      USER_APP_ONLY_SETTINGS_SECTIONS
    ),
    writeExtensionSettingsSections(
      configurationWithLegacyProjectDirectory,
      extensionSettings,
      'user'
    )
  )

  const settings = compactRecord({
    ...appOnlySections,
    app: mergeTomlSections(appOnlySections.app, typedAppSection) as
      | TomlJsonObject
      | undefined,
    modeling: mergeTomlSections(
      appOnlySections.modeling,
      typedModelingSection
    ) as TomlJsonObject | undefined,
  })

  return {
    ...(settings ? { settings } : {}),
  }
}

export function isNamedView(
  namedView: DeepPartial<NamedView> | undefined
): namedView is NamedView {
  const namedViewKeys = [
    'name',
    'eye_offset',
    'fov_y',
    'ortho_scale_enabled',
    'ortho_scale_factor',
    'pivot_position',
    'pivot_rotation',
    'world_coord_system',
    'version',
  ] as const

  return namedViewKeys.every((key) => {
    return namedView && key in namedView
  })
}

function deepPartialNamedViewsToNamedViews(
  maybeViews: { [key: string]: NamedView | undefined } | undefined
): { [key: string]: NamedView } {
  const namedViews: { [key: string]: NamedView } = {}

  if (!maybeViews) {
    return namedViews
  }

  for (const [key, maybeView] of Object.entries(maybeViews)) {
    if (isNamedView(maybeView)) {
      namedViews[key] = maybeView
    }
  }
  return namedViews
}

export function projectConfigurationToSettingsPayload(
  configuration: DeepPartial<ProjectConfiguration>,
  extensionSettings: ResolvedExtensionSettings = {}
): DeepPartial<SaveSettingsPayload> {
  return mergeSettingsPayloads(
    {
      meta: {
        id: configuration?.settings?.meta?.id,
      },
      app: {
        namedViews: deepPartialNamedViewsToNamedViews(
          configuration?.settings?.app?.named_views
        ),
        zookeeperMode: (() => {
          const v = configuration?.settings?.app?.zookeeper_mode
          return typeof v === 'string' && v.length > 0 ? v : undefined
        })(),
      },
      modeling: {
        defaultUnit: configuration?.settings?.modeling?.base_unit ?? undefined,
        highlightEdges: configuration?.settings?.modeling?.highlight_edges,
        fixedSizeGrid: toUndefinedIfNull(
          configuration?.settings?.modeling?.fixed_size_grid
        ),
      },
    },
    readAppOnlySettingsPayload(
      configuration?.settings,
      PROJECT_APP_ONLY_SETTINGS_SECTIONS
    ),
    readExtensionSettingsPayload(
      configuration?.settings,
      extensionSettings,
      'project'
    )
  )
}

export function settingsPayloadToProjectConfiguration(
  configuration: DeepPartial<SaveSettingsPayload>,
  extensionSettings: ResolvedExtensionSettings = {}
): DeepPartial<ProjectConfiguration> {
  const namedViews = deepPartialNamedViewsToNamedViews(
    configuration?.app?.namedViews
  )

  const meta = compactRecord({
    id: configuration?.meta?.id,
  })

  const typedAppSection = compactRecord({
    zookeeper_mode: configuration?.app?.zookeeperMode,
    named_views: Object.keys(namedViews).length > 0 ? namedViews : undefined,
  })

  const typedModelingSection = compactRecord({
    base_unit: configuration?.modeling?.defaultUnit,
    highlight_edges: configuration?.modeling?.highlightEdges,
    fixed_size_grid: configuration?.modeling?.fixedSizeGrid,
  })

  const appOnlySections = mergeSettingsSectionMaps(
    writeAppOnlySettingsSections(
      configuration,
      PROJECT_APP_ONLY_SETTINGS_SECTIONS
    ),
    writeExtensionSettingsSections(configuration, extensionSettings, 'project')
  )

  const settings = compactRecord({
    meta,
    ...appOnlySections,
    app: mergeTomlSections(appOnlySections.app, typedAppSection) as
      | TomlJsonObject
      | undefined,
    modeling: mergeTomlSections(
      appOnlySections.modeling,
      typedModelingSection
    ) as TomlJsonObject | undefined,
  })

  return {
    ...(settings ? { settings } : {}),
  }
}

export function mergeProjectConfiguration(
  existingConfiguration: DeepPartial<ProjectConfiguration>,
  updatedConfiguration: DeepPartial<ProjectConfiguration>
): DeepPartial<ProjectConfiguration> {
  const existingSettings =
    asTomlJsonObject(existingConfiguration.settings) ?? {}
  const updatedSettings = asTomlJsonObject(updatedConfiguration.settings) ?? {}
  const settings = compactRecord({
    ...existingSettings,
    ...updatedSettings,
    meta: mergeTomlSections(
      asTomlJsonObject(existingConfiguration.settings?.meta),
      asTomlJsonObject(updatedConfiguration.settings?.meta)
    ),
    app: mergeTomlSections(
      asTomlJsonObject(existingConfiguration.settings?.app),
      asTomlJsonObject(updatedConfiguration.settings?.app)
    ),
    modeling: mergeTomlSections(
      asTomlJsonObject(existingConfiguration.settings?.modeling),
      asTomlJsonObject(updatedConfiguration.settings?.modeling)
    ),
  }) as DeepPartial<ProjectConfiguration>['settings']

  return {
    ...existingConfiguration,
    ...updatedConfiguration,
    settings,
  }
}

export function replaceProjectSettingsPreservingMetadata(
  existingConfiguration: DeepPartial<ProjectConfiguration>,
  updatedConfiguration: DeepPartial<ProjectConfiguration>
): DeepPartial<ProjectConfiguration> {
  const updatedSettings = asTomlJsonObject(updatedConfiguration.settings)
  const meta = mergeTomlSections(
    asTomlJsonObject(existingConfiguration.settings?.meta),
    asTomlJsonObject(updatedConfiguration.settings?.meta)
  )

  const settings = compactRecord({
    ...updatedSettings,
    meta,
  }) as DeepPartial<ProjectConfiguration>['settings'] | undefined

  return {
    ...existingConfiguration,
    settings,
  }
}

function setProjectConfigurationId(
  projectConfiguration: DeepPartial<ProjectConfiguration>,
  id: string
): DeepPartial<ProjectConfiguration> {
  return mergeProjectConfiguration(projectConfiguration, {
    settings: {
      meta: {
        id,
      },
    },
  })
}

export interface AppSettings {
  settings: SettingsType
  configuration: DeepPartial<Configuration>
}

export interface SettingsLoadOptions {
  defaultProjectLibraries?: readonly ProjectLibrarySetting[]
  projectLibrarySettingDefaultPolicies?: readonly ProjectLibrarySettingDefaultPolicy[]
  extensionSettings?: ResolvedExtensionSettings
  projectPath?: string
  projectReadOnly?: boolean
  projectSignal?: AbortSignal
}

/** Read and validate settings without creating or rewriting a project's identity. */
export async function readAndValidateSettings(
  fileOperations: FileOperationsRegistryService,
  initPromise: Promise<ModuleType> | ModuleType,
  projectPathOrOptions: string | SettingsLoadOptions | undefined = {}
): Promise<AppSettings> {
  const options =
    typeof projectPathOrOptions === 'string'
      ? { projectPath: projectPathOrOptions }
      : projectPathOrOptions
  const {
    defaultProjectLibraries = [],
    projectLibrarySettingDefaultPolicies = [],
    extensionSettings = {},
    projectPath,
    projectSignal,
  } = options
  // Make sure we have wasm initialized.
  const wasmInstance = await initPromise

  // Load the app settings from the file system or localStorage.
  const appSettingsPayload = await readAppSettingsFile(
    fileOperations,
    wasmInstance
  )

  if (err(appSettingsPayload)) {
    return Promise.reject(appSettingsPayload)
  }

  const appSettings = configurationToSettingsPayload(
    appSettingsPayload,
    extensionSettings
  )
  const initialDefaultDir = await getInitialDefaultDir()
  const legacyProjectDirectory =
    typeof appSettings.app?.projectDirectory === 'string'
      ? appSettings.app.projectDirectory
      : undefined

  const policyDefaultProjectLibraries = resolveProjectLibrarySettingDefaults(
    projectLibrarySettingDefaultPolicies,
    {
      initialDefaultDir,
      legacyProjectDirectory,
      isDesktop: isDesktop(),
    }
  )

  let settingsNext = createSettings(extensionSettings)
  settingsNext.app.projectDirectory.default = initialDefaultDir
  if (settingsNext.app.libraries) {
    settingsNext.app.libraries.default = mergeProjectLibrarySettings(
      policyDefaultProjectLibraries,
      defaultProjectLibraries
    )
  }

  settingsNext = setSettingsAtLevel(settingsNext, 'user', appSettings)

  // Load the project settings if they exist
  if (projectPath) {
    projectSignal?.throwIfAborted()
    const projectSettings = await readProjectSettingsFile(
      fileOperations,
      projectPath,
      wasmInstance
    )

    projectSignal?.throwIfAborted()
    if (err(projectSettings)) {
      return Promise.reject(new Error('Invalid project settings'))
    }

    const projectSettingsPayload = projectSettings
    settingsNext = setSettingsAtLevel(
      settingsNext,
      'project',
      projectConfigurationToSettingsPayload(
        projectSettingsPayload,
        extensionSettings
      )
    )
  }

  // Resolve all async hideOnPlatform values before returning
  // This makes everything synchronous from this point on
  await resolveAsyncHideOnPlatform(settingsNext)

  // Return the settings object
  return {
    settings: settingsNext,
    configuration: appSettingsPayload,
  }
}

/**
 * Legacy route adapter: keep its existing local-ID initialization while callers
 * migrate to the reader above. Zookeeper's conversation store currently relies
 * on that ID being present before it connects.
 * TODO: initialize identity at explicit remote use in the cloud/Zookeeper concern,
 * then remove this adapter. Merely reading a local project's settings needs no ID.
 */
export async function loadAndValidateSettings(
  fileOperations: FileOperationsRegistryService,
  initPromise: Promise<ModuleType> | ModuleType,
  projectPathOrOptions: string | SettingsLoadOptions | undefined = {}
): Promise<AppSettings> {
  const result = await readAndValidateSettings(
    fileOperations,
    initPromise,
    projectPathOrOptions
  )
  const options =
    typeof projectPathOrOptions === 'string'
      ? { projectPath: projectPathOrOptions }
      : projectPathOrOptions
  const { projectPath, projectReadOnly, projectSignal } = options
  const existingId = result.settings.meta.id.project
  if (!projectPath || projectReadOnly || (existingId && existingId !== uuidNIL))
    return result
  projectSignal?.throwIfAborted()
  const wasm = await initPromise
  const configuration = await readProjectSettingsFile(
    fileOperations,
    projectPath,
    wasm
  )
  projectSignal?.throwIfAborted()
  const id = configuration.settings?.meta?.id
  if (id && id !== uuidNIL) return result
  const nextId = v4()
  const contents = serializeProjectConfiguration(
    setProjectConfigurationId(configuration, nextId),
    wasm
  )
  if (contents instanceof Error) return Promise.reject(contents)
  projectSignal?.throwIfAborted()
  await overwriteProjectTomlWithNewSettings(
    fileOperations,
    projectPath,
    contents,
    projectSignal
  )
  result.settings.meta.id.project = nextId
  return result
}

/**
 * Resolves all async hideOnPlatform functions in settings and replaces them with resolved values.
 * This is called once during settings loading to make everything synchronous afterward.
 */
async function resolveAsyncHideOnPlatform(
  settings: SettingsType
): Promise<void> {
  const settingsToResolve: Array<{ setting: Setting<unknown> }> = []

  // Collect all settings with async hideOnPlatform functions
  for (const categorySettings of Object.values(settings)) {
    for (const setting of Object.values(categorySettings)) {
      if (
        setting instanceof Setting &&
        typeof setting.hideOnPlatform === 'function'
      ) {
        settingsToResolve.push({ setting })
      }
    }
  }

  if (settingsToResolve.length === 0) {
    return
  }

  // Resolve all async hideOnPlatform values in parallel
  await Promise.all(
    settingsToResolve.map(async ({ setting }) => {
      const hideOnPlatform = setting.hideOnPlatform
      if (typeof hideOnPlatform === 'function') {
        try {
          const resolved = await hideOnPlatform()
          // Replace the function with the resolved value
          // Convert null to undefined since the type doesn't allow null
          setting.hideOnPlatform = resolved === null ? undefined : resolved
        } catch (error) {
          console.error('Error resolving hideOnPlatform:', error)
          // Default to hidden on error
          setting.hideOnPlatform = 'both'
        }
      }
    })
  )
}

/**
 * Given a settings object, serialize it to TOML
 * and write it to the appropriate location.
 *
 * Relies on WASM for TOML serialization.
 */
export async function saveSettings(
  fileOperations: FileOperationsRegistryService,
  initPromise: Promise<ModuleType>,
  allSettings: SettingsType,
  extensionSettings: ResolvedExtensionSettings = {},
  projectPath?: string,
  projectSignal?: AbortSignal
) {
  // Make sure we have wasm initialized.
  const wasmInstance = await initPromise

  // Get the user settings.
  const userSettingsChanges = getChangedSettingsAtLevel(allSettings, 'user')
  const defaultDirectoryLibraryPath = allSettings.app.libraries
    ? getDefaultDirectoryProjectLibraryPath(allSettings.app.libraries.current)
    : undefined
  const jsAppSettings = defaultDirectoryLibraryPath
    ? mergeSettingsPayloads(userSettingsChanges, {
        app: {
          projectDirectory: defaultDirectoryLibraryPath,
        },
      })
    : userSettingsChanges
  const appTomlString = serializeConfiguration(
    settingsPayloadToConfiguration(jsAppSettings, extensionSettings),
    wasmInstance
  )
  if (err(appTomlString)) {
    return
  }

  // Write the app settings.
  await writeAppSettingsFile(fileOperations, appTomlString)

  if (!projectPath) {
    // If we're not saving project settings, we're done.
    return
  }

  projectSignal?.throwIfAborted()
  // Get the project settings.
  const jsProjectSettings = getChangedSettingsAtLevel(allSettings, 'project')
  const existingProjectSettings = await readProjectSettingsFile(
    fileOperations,
    projectPath,
    wasmInstance
  )
  if (err(existingProjectSettings)) {
    return
  }

  const mergedProjectSettings = replaceProjectSettingsPreservingMetadata(
    existingProjectSettings,
    settingsPayloadToProjectConfiguration(jsProjectSettings, extensionSettings)
  )
  const projectTomlString = serializeProjectConfiguration(
    mergedProjectSettings,
    wasmInstance
  )
  if (err(projectTomlString)) {
    return
  }

  projectSignal?.throwIfAborted()
  // Write the project settings.
  await overwriteProjectTomlWithNewSettings(
    fileOperations,
    projectPath,
    projectTomlString,
    projectSignal
  )
}

export function getChangedSettingsAtLevel(
  allSettings: SettingsType,
  level: SettingsLevel
): Partial<SaveSettingsPayload> {
  const changedSettings = {} as Record<string, Record<string, unknown>>
  for (const [category, settingsCategory] of Object.entries(allSettings)) {
    for (const [setting, settingValue] of Object.entries(settingsCategory)) {
      if (!(settingValue instanceof Setting)) {
        continue
      }
      // If setting is different its ancestors' non-undefined values,
      // then it has been changed from the default
      if (
        settingValue[level] !== undefined &&
        ((level === 'project' &&
          (settingValue.user !== undefined
            ? settingValue.project !== settingValue.user
            : settingValue.project !== settingValue.default)) ||
          (level === 'user' && settingValue.user !== settingValue.default))
      ) {
        if (!changedSettings[category]) {
          changedSettings[category] = {}
        }
        changedSettings[category][setting] = settingValue[level]
      }
    }
  }

  return changedSettings
}

export function getAllCurrentSettings(
  allSettings: SettingsType,
  { reactive = false }: { reactive?: boolean } = {}
): SaveSettingsPayload {
  const currentSettings = {} as SaveSettingsPayload
  const currentSettingsRecord = currentSettings as Record<
    string,
    Record<string, unknown>
  >
  for (const [category, settingsCategory] of Object.entries(allSettings)) {
    for (const [setting, settingValue] of Object.entries(settingsCategory)) {
      if (!(settingValue instanceof Setting)) {
        continue
      }
      currentSettingsRecord[category] = {
        ...currentSettingsRecord[category],
        [setting]: reactive
          ? settingValue.currentSignal.value
          : settingValue.current,
      }
    }
  }

  return currentSettings
}

export function clearSettingsAtLevel(
  allSettings: SettingsType,
  level: SettingsLevel
) {
  for (const settingsCategory of Object.values(allSettings)) {
    for (const settingValue of Object.values(settingsCategory)) {
      if (!(settingValue instanceof Setting)) {
        continue
      }
      settingValue[level] = undefined
    }
  }

  return allSettings
}

export function setSettingsAtLevel(
  allSettings: SettingsType,
  level: SettingsLevel,
  newSettings: Partial<SaveSettingsPayload>
) {
  const settingsRecord = allSettings as Record<string, Record<string, Setting>>
  for (const [category, settingsCategory] of Object.entries(newSettings)) {
    if (!settingsRecord[category]) {
      continue // ignore unrecognized categories
    }
    for (const [settingKey, settingValue] of Object.entries(settingsCategory)) {
      if (!(settingKey in settingsRecord[category])) {
        continue // ignore unrecognized settings
      }
      settingsRecord[category][settingKey][level] = settingValue
    }
  }

  return allSettings
}

type SettingVisibility = Pick<
  Setting,
  | 'hideWhenDisabled'
  | 'isEnabled'
  | 'hideOnPlatform'
  | 'hideOnLevel'
  | 'hideWithoutFeature'
  | 'hideWithoutFeatureOnPlatform'
>

/**
 * Synchronous version of shouldHideSetting
 * Async hideOnPlatform functions should have been resolved in loadAndValidateSettings,
 * so this works synchronously.
 */
export function shouldHideSetting(
  setting: SettingVisibility,
  settingsLevel: SettingsLevel,
  settings: SettingsType,
  hasFeature?: (feature: Feature) => boolean
): boolean {
  if (setting.hideWhenDisabled && !setting.isEnabled(settings)) return true
  // Async functions should have been resolved in loadAndValidateSettings,
  // but if we encounter one (shouldn't happen), default to hidden
  const hideOnPlatform = setting.hideOnPlatform
  if (typeof hideOnPlatform === 'function') {
    return true
  }

  if (hiddenWithoutFeature(setting, isDesktop(), hasFeature)) {
    return true
  }

  return (
    setting.hideOnLevel === settingsLevel ||
    hideOnPlatform === 'both' ||
    (hideOnPlatform && isDesktop()
      ? hideOnPlatform === 'desktop'
      : hideOnPlatform === 'web')
  )
}

/**
 * Synchronous version of shouldShowSettingInput
 * Async hideOnPlatform functions should have been resolved in loadAndValidateSettings,
 * so this works synchronously.
 */
export function shouldShowSettingInput(
  setting: Setting<unknown>,
  settingsLevel: SettingsLevel,
  settings: SettingsType,
  hasFeature?: (feature: Feature) => boolean
): boolean {
  const isHidden = shouldHideSetting(
    setting,
    settingsLevel,
    settings,
    hasFeature
  )
  if (isHidden) {
    return false
  }

  return !!(
    setting.Component ||
    typeof setting.default === 'string' ||
    typeof setting.default === 'boolean' ||
    typeof setting.default === 'number' ||
    (setting.commandConfig?.inputType &&
      ['string', 'options', 'boolean', 'number'].some(
        (t) => setting.commandConfig?.inputType === t
      ))
  )
}

/**
 * Get the appropriate input type to show given a
 * command's config. Highly dependent on the filtering logic from
 * shouldShowSettingInput being applied
 */
export function getSettingInputType(setting: Setting) {
  if (setting.Component) {
    return 'component'
  }
  if (setting.commandConfig) {
    return setting.commandConfig.inputType as
      | 'string'
      | 'options'
      | 'boolean'
      | 'number'
  }
  return typeof setting.default as 'string' | 'boolean' | 'number'
}

export function getSettingsFromActorContext(
  s: SettingsActorType
): SettingsType {
  const {
    currentProject: _,
    commandBarActor: _cmd,
    wasmInstancePromise,
    pendingConfirmation: _pendingConfirmation,
    ...settings
  } = s.getSnapshot().context
  return settings
}

export function jsAppSettings(
  s: SettingsType | SettingsActorType,
  options: { reactive?: boolean } = {}
) {
  const settings = 'send' in s ? getSettingsFromActorContext(s) : s
  const payload = getAllCurrentSettings(settings, options)
  // Rust uses SSAO for streaming only. The local renderer reads the saved
  // preference directly, including while a renderer restart is pending.
  const read = <T>(setting: Setting<T>): T =>
    options.reactive ? setting.currentSignal.value : setting.current
  payload.modeling.enableSSAO =
    getViewportPostEffect(
      read(settings.modeling.viewportRendering),
      read(settings.modeling.enableSSAO)
    ) === 'ssao'
  return settingsPayloadToConfiguration(payload)
}

/**
 * Synchronous check if a setting is hidden on the given platform.
 * For async hideOnPlatform functions, this returns false (not hidden) since
 * we can't resolve them synchronously. The actual visibility will be resolved
 * asynchronously and commands will be updated reactively.
 */
export function hiddenOnPlatform(
  setting: Setting,
  desktop: boolean,
  hasFeature?: (feature: Feature) => boolean
): boolean {
  const hideOnPlatform = setting.hideOnPlatform

  if (hiddenWithoutFeature(setting, desktop, hasFeature)) {
    return true
  }

  // Async functions should have been resolved in loadAndValidateSettings,
  // but if we encounter one (shouldn't happen), default to hidden
  if (typeof hideOnPlatform === 'function') {
    return true // Hidden until resolved
  }

  // Handle sync values (including resolved async values)
  if (hideOnPlatform === null || hideOnPlatform === undefined) {
    return false // Not hidden
  }

  return (
    hideOnPlatform === 'both' ||
    hideOnPlatform === (desktop ? 'desktop' : 'web')
  )
}

function hiddenWithoutFeature(
  setting: SettingVisibility,
  desktop: boolean,
  hasFeature?: (feature: Feature) => boolean
): boolean {
  if (setting.hideWithoutFeature && !hasFeature?.(setting.hideWithoutFeature)) {
    return true
  }

  const platformFeature =
    setting.hideWithoutFeatureOnPlatform?.[desktop ? 'desktop' : 'web']
  return !!platformFeature && !hasFeature?.(platformFeature)
}
