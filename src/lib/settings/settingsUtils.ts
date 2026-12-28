import { readIdleTimeout } from '@src/lib/engineConnection/idleTimeout'
import type { Feature } from '@kittycad/lib'
import type { Configuration } from '@rust/kcl-lib/bindings/Configuration'
import type { NamedView } from '@rust/kcl-lib/bindings/NamedView'
import type { ProjectConfiguration } from '@rust/kcl-lib/bindings/ProjectConfiguration'
import type { JsonValue } from '@rust/kcl-lib/bindings/serde_json/JsonValue'
import { stringify } from 'smol-toml'
import { updateSettingsToml } from '@src/lib/settings/toml'
import {
  getInitialDefaultDir,
  overwriteProjectTomlWithNewSettings,
  readAppSettingsFile,
  readStoredUserSettings,
  readProjectSettingsFile,
  writeAppSettingsFile,
} from '@src/lib/desktop'
import { isDesktop } from '@src/lib/isDesktop'
import {
  getDefaultDirectoryProjectLibraryPath,
  isProjectLibrarySettings,
  mergeProjectLibrarySettings,
  type ProjectLibrarySetting,
} from '@src/lib/projectLibraries'
import type { ResolvedExtensionSettings } from '@src/lib/settings/extensionSettings'
import {
  createCatalogSettings,
  withDomainDefaults,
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
import type { SettingsActorType } from '@src/machines/settingsMachine'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { ProjectLibrarySettingDefaultPolicy } from '@src/registry/contracts/projectLibraries'
import { resolveProjectLibrarySettingDefaults } from '@src/registry/contracts/projectLibraries'
import { getViewportPostEffect } from '@src/lib/settings/viewportRendering'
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

export function configurationToSettingsPayload(
  configuration: DeepPartial<Configuration>,
  extensionSettings: ResolvedExtensionSettings = withDomainDefaults()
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
        streamIdleMode: readIdleTimeout(
          configuration?.settings?.app?.stream_idle_mode ??
            getTomlSettingsSection(configuration?.settings, 'app')
              ?.streamIdleMode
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
  extensionSettings: ResolvedExtensionSettings = withDomainDefaults()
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

  const appOnlySections = writeExtensionSettingsSections(
    configurationWithLegacyProjectDirectory,
    extensionSettings,
    'user'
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
    return namedView && typeof namedView === 'object' && key in namedView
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
  extensionSettings: ResolvedExtensionSettings = withDomainDefaults()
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
    readExtensionSettingsPayload(
      configuration?.settings,
      extensionSettings,
      'project'
    )
  )
}

export function settingsPayloadToProjectConfiguration(
  configuration: DeepPartial<SaveSettingsPayload>,
  extensionSettings: ResolvedExtensionSettings = withDomainDefaults()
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

  const appOnlySections = writeExtensionSettingsSections(
    configuration,
    extensionSettings,
    'project'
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
  projectPathOrOptions: string | SettingsLoadOptions | undefined = {}
): Promise<AppSettings> {
  const options =
    typeof projectPathOrOptions === 'string'
      ? { projectPath: projectPathOrOptions }
      : projectPathOrOptions
  const {
    defaultProjectLibraries = [],
    projectLibrarySettingDefaultPolicies = [],
    extensionSettings = withDomainDefaults(),
    projectPath,
    projectSignal,
  } = options

  // Load the app settings from the file system or localStorage.
  const appSettingsPayload = await readAppSettingsFile(fileOperations)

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

  let settingsNext = createCatalogSettings(extensionSettings)
  if (settingsNext.app?.projectDirectory)
    settingsNext.app.projectDirectory.default = initialDefaultDir
  if (settingsNext.app?.libraries) {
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
      projectPath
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
  projectPathOrOptions: string | SettingsLoadOptions | undefined = {}
): Promise<AppSettings> {
  const result = await readAndValidateSettings(
    fileOperations,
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
  const configuration = await readProjectSettingsFile(
    fileOperations,
    projectPath
  )
  projectSignal?.throwIfAborted()
  const id = configuration.settings?.meta?.id
  if (id && id !== uuidNIL) return result
  const nextId = v4()
  const contents = stringify(setProjectConfigurationId(configuration, nextId))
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

function ownedSettingsKeys(
  level: SettingsLevel,
  definitions: ResolvedExtensionSettings
) {
  const user = level === 'user'
  const keys: { sectionKey: string; tomlKey: string }[] = []
  for (const group of Object.values(definitions)) {
    for (const definition of Object.values(group)) {
      const binding = user ? definition.userToml : definition.projectToml
      if (binding) keys.push(binding)
    }
  }
  // Typed Studio sections have nested or legacy keys outside the flat codecs.
  const modeling = definitions.modeling
  const app = definitions.app
  function own(owner: unknown, sectionKey: string, ...names: string[]) {
    if (owner) for (const tomlKey of names) keys.push({ sectionKey, tomlKey })
  }
  own(modeling?.defaultUnit, 'modeling', 'base_unit')
  own(modeling?.highlightEdges, 'modeling', 'highlight_edges')
  own(modeling?.fixedSizeGrid, 'modeling', 'fixed_size_grid')
  if (user) {
    own(modeling?.cameraProjection, 'modeling', 'camera_projection')
    own(modeling?.cameraOrbit, 'modeling', 'camera_orbit')
    own(modeling?.enableSSAO, 'modeling', 'enable_ssao')
    own(modeling?.backfaceColor, 'modeling', 'backface_color')
    own(modeling?.showScaleGrid, 'modeling', 'show_scale_grid')
    own(app?.streamIdleMode, 'app', 'stream_idle_mode', 'streamIdleMode')
  } else {
    own(app?.zookeeperMode, 'app', 'zookeeper_mode')
    own(app?.namedViews, 'app', 'named_views')
  }
  return keys
}

/**
 * Given a settings object, serialize it to TOML
 * and write it to the appropriate location.
 */
export async function saveSettings(
  fileOperations: FileOperationsRegistryService,
  allSettings: SettingsType,
  extensionSettings: ResolvedExtensionSettings = withDomainDefaults(),
  projectPath?: string,
  projectSignal?: AbortSignal
) {
  if (!projectPath) {
    // Get the user settings.
    const userSettingsChanges = getChangedSettingsAtLevel(allSettings, 'user')
    const defaultDirectoryLibraryPath = allSettings.app?.libraries
      ? getDefaultDirectoryProjectLibraryPath(allSettings.app.libraries.current)
      : undefined
    const jsAppSettings = defaultDirectoryLibraryPath
      ? mergeSettingsPayloads(userSettingsChanges, {
          app: {
            projectDirectory: defaultDirectoryLibraryPath,
          },
        })
      : userSettingsChanges
    const appTomlString = updateSettingsToml(
      await readStoredUserSettings(fileOperations),
      settingsPayloadToConfiguration(jsAppSettings, extensionSettings),
      ownedSettingsKeys('user', extensionSettings),
      'user',
      Boolean(extensionSettings.app?.theme)
    )

    // Write the app settings.
    return writeAppSettingsFile(fileOperations, appTomlString)
  }

  projectSignal?.throwIfAborted()
  // Get the project settings.
  const jsProjectSettings = getChangedSettingsAtLevel(allSettings, 'project')
  const existingProjectSettings = await readProjectSettingsFile(
    fileOperations,
    projectPath
  )
  if (err(existingProjectSettings)) {
    return
  }

  const projectTomlString = updateSettingsToml(
    existingProjectSettings,
    settingsPayloadToProjectConfiguration(jsProjectSettings, extensionSettings),
    ownedSettingsKeys('project', extensionSettings),
    'project'
  )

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
      // An explicit project override pins the value even when it matches the user.
      if (
        settingValue[level] !== undefined &&
        (level === 'project' || settingValue.user !== settingValue.default)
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
  return s.getSnapshot().context.values.current.peek()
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
