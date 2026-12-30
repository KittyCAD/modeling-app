import { composerSettings } from '@src/lib/composer/registry/settings'
import { join } from 'node:path'
import type { Configuration } from '@rust/kcl-lib/bindings/Configuration'
import type { ProjectConfiguration } from '@rust/kcl-lib/bindings/ProjectConfiguration'

import {
  parseAppSettings,
  parseProjectSettings,
  serializeConfiguration,
  serializeProjectConfiguration,
} from '@src/lang/wasm'
import { loadAndInitialiseWasmInstance } from '@src/lang/wasmUtilsNode'
import { EXPERIMENTAL_POINT_AND_CLICK_FLAG } from '@src/lib/constants'
import { defaultLayoutConfig } from '@src/lib/layout/configs/default'
import {
  LATEST_LAYOUT_VERSION,
  createLayoutWithMetadata,
} from '@src/lib/layout/utils'
import {
  DEFAULT_PROJECT_LIBRARY_TITLE,
  getDefaultCloudProjectLibrarySetting,
  getDefaultProjectLibrarySettings,
  LEGACY_PERSONAL_CLOUD_PROJECT_LIBRARY_PATH,
} from '@src/lib/projectLibraries'
import { projectLibrariesSettingsContribution } from '@src/lib/projectLibraries/settings/setting'
import { defineBooleanExtensionSetting } from '@src/lib/settings/extensionSettings'
import { createSettings } from '@src/lib/settings/initialSettings'
import type { Setting } from '@src/lib/settings/Setting'
import {
  clearSettingsAtLevel,
  configurationToSettingsPayload,
  formatSettingsLabel,
  getAllCurrentSettings,
  getChangedSettingsAtLevel,
  hiddenOnPlatform,
  jsAppSettings,
  mergeProjectConfiguration,
  projectConfigurationToSettingsPayload,
  replaceProjectSettingsPreservingMetadata,
  setSettingsAtLevel,
  settingsPayloadToConfiguration,
  settingsPayloadToProjectConfiguration,
} from '@src/lib/settings/settingsUtils'
import type { DeepPartial } from '@src/lib/types'
import { describe, expect, it } from 'vitest'

const pluginExtensionSettings = {
  plugins: {
    telemetry: defineBooleanExtensionSetting({
      defaultValue: true,
      description: 'Whether the telemetry plugin is enabled.',
      hideOnLevel: 'project',
      userToml: {
        sectionKey: 'plugins',
        tomlKey: 'telemetry',
      },
    }),
  },
}

const projectLibrariesExtensionSettings = projectLibrariesSettingsContribution

const createSettingsWithProjectLibraries = () =>
  createSettings(projectLibrariesExtensionSettings)

describe('viewport rendering settings', () => {
  it.each([true, false])(
    'preserves legacy user SSAO = %s with the default style',
    (enabled) => {
      const configuration = { settings: { modeling: { enable_ssao: enabled } } }
      const settings = createSettings()
      setSettingsAtLevel(
        settings,
        'user',
        configurationToSettingsPayload(configuration)
      )
      expect(settings.modeling.viewportRendering.current).toBe('default')
      expect(settings.modeling.enableSSAO.current).toBe(enabled)
    }
  )

  it.each(['ssao', 'noeffect'] as const)(
    'migrates the old %s style to shared SSAO',
    (style) => {
      const enabled = style === 'ssao'
      const configuration = {
        settings: {
          modeling: { viewport_rendering: style, enable_ssao: !enabled },
        },
      }
      const payload = configurationToSettingsPayload(configuration)
      expect(payload.modeling).toMatchObject({
        viewportRendering: 'default',
        enableSSAO: enabled,
      })
      expect(
        configurationToSettingsPayload(settingsPayloadToConfiguration(payload))
          .modeling
      ).toMatchObject({ viewportRendering: 'default', enableSSAO: enabled })
    }
  )

  it.each(['default', 'retrocad', 'phosphor'] as const)(
    'persists %s independently of shared SSAO',
    (viewportRendering) => {
      for (const enableSSAO of [true, false]) {
        const modeling = {
          viewportRendering,
          enableSSAO,
          useLocalRenderer: true,
        }
        const configuration = settingsPayloadToConfiguration({ modeling })
        expect(configuration.settings?.modeling?.enable_ssao).toBe(enableSSAO)
        expect(
          configurationToSettingsPayload(configuration).modeling
        ).toMatchObject(modeling)
      }
    }
  )

  it('keeps SSAO disabled when resetting the rendering style to default', () => {
    const configuration = settingsPayloadToConfiguration({
      modeling: { enableSSAO: false, viewportRendering: undefined },
    })
    expect(
      configurationToSettingsPayload(configuration).modeling
    ).toMatchObject({
      viewportRendering: 'default',
      enableSSAO: false,
    })
  })

  it.each([true, false])(
    'ignores legacy project SSAO = %s',
    async (enabled) => {
      const wasmInstance = await loadAndInitialiseWasmInstance(
        join(process.cwd(), 'public/kcl_wasm_lib_bg.wasm')
      )
      const configuration = parseProjectSettings(
        `[settings.modeling]\nenable_ssao = ${enabled}\nviewport_rendering = "phosphor"\n`,
        wasmInstance
      )
      if (configuration instanceof Error) throw configuration
      const settings = createSettings()
      settings.modeling.enableSSAO.user = !enabled
      const payload = projectConfigurationToSettingsPayload(configuration)
      setSettingsAtLevel(settings, 'project', payload)
      expect(payload.modeling?.enableSSAO).toBeUndefined()
      expect(payload.modeling?.viewportRendering).toBeUndefined()
      expect(settings.modeling.enableSSAO.current).toBe(!enabled)
      expect(settings.modeling.viewportRendering.current).toBe('default')
      const saved = settingsPayloadToProjectConfiguration({
        modeling: { enableSSAO: enabled },
      })
      expect(saved.settings?.modeling?.enable_ssao).toBeUndefined()
    }
  )

  it.each(['default', 'retrocad', 'phosphor'] as const)(
    'sends effective cloud SSAO for %s without changing the saved preference',
    (style) => {
      const settings = createSettings()
      settings.modeling.viewportRendering.user = style
      for (const local of [true, false]) {
        settings.modeling.useLocalRenderer.user = local
        for (const enabled of [true, false]) {
          settings.modeling.enableSSAO.user = enabled
          expect(jsAppSettings(settings).settings?.modeling?.enable_ssao).toBe(
            enabled && style === 'default'
          )
          expect(settings.modeling.enableSSAO.current).toBe(enabled)
          expect(
            settingsPayloadToConfiguration(getAllCurrentSettings(settings))
              .settings?.modeling?.enable_ssao
          ).toBe(enabled)
        }
      }
    }
  )
})

describe('testing settings initialization', () => {
  it.each(['multiple', 'single', 'invalid', undefined])(
    'parses tab open behavior %s with a multiple default',
    (value) => {
      const settings = createSettings()
      const payload = configurationToSettingsPayload({
        settings: {
          layout: value === undefined ? {} : { tab_open_behavior: value },
        },
      })
      setSettingsAtLevel(settings, 'user', payload)
      expect(settings.layout.paneOpenBehavior.current).toBe(
        value === 'single' ? 'single' : 'multiple'
      )
    }
  )

  it(`sets settings at the 'user' level`, () => {
    const settings = createSettings()
    const appConfiguration: DeepPartial<Configuration> = {
      settings: {
        app: {
          appearance: {
            theme: 'dark',
          },
        },
      },
    }

    const appSettingsPayload = configurationToSettingsPayload(appConfiguration)

    setSettingsAtLevel(settings, 'user', appSettingsPayload)

    expect(settings.app.theme.current).toBe('dark')
  })

  it(`doesn't read theme from project settings`, () => {
    const settings = createSettings()
    const appConfiguration: DeepPartial<Configuration> = {
      settings: {
        app: {
          appearance: {
            theme: 'dark',
          },
        },
        modeling: {
          base_unit: 'cm',
        },
      },
    }
    const projectConfiguration: DeepPartial<ProjectConfiguration> = {
      settings: {
        app: {
          appearance: {
            theme: 'light',
          },
        },
        modeling: {
          base_unit: 'ft',
        },
      },
    }

    const appSettingsPayload = configurationToSettingsPayload(appConfiguration)
    const projectSettingsPayload =
      projectConfigurationToSettingsPayload(projectConfiguration)

    setSettingsAtLevel(settings, 'user', appSettingsPayload)
    setSettingsAtLevel(settings, 'project', projectSettingsPayload)

    // The 'project'-level for `theme` setting should be ignored completely
    expect(settings.app.theme.current).toBe('dark')
    // But the 'project'-level for `defaultUnit` setting should be applied
    expect(settings.modeling.defaultUnit.current).toBe('ft')
  })

  it('treats an empty project libraries setting as an explicit non-default value', () => {
    const settings = createSettingsWithProjectLibraries()
    settings.app.libraries.default =
      getDefaultProjectLibrarySettings('/tmp/projects')

    expect(settings.app.libraries.current).toEqual([
      {
        title: DEFAULT_PROJECT_LIBRARY_TITLE,
        path: '/tmp/projects',
        type: 'directory',
      },
    ])

    setSettingsAtLevel(settings, 'user', {
      app: {
        libraries: [],
      },
    })

    expect(settings.app.libraries.current).toEqual([])
    expect(getChangedSettingsAtLevel(settings, 'user').app?.libraries).toEqual(
      []
    )
  })

  it('falls back to default project libraries after clearing user-level libraries', () => {
    const settings = createSettingsWithProjectLibraries()
    settings.app.libraries.default =
      getDefaultProjectLibrarySettings('/tmp/projects')

    setSettingsAtLevel(settings, 'user', {
      app: {
        libraries: [getDefaultCloudProjectLibrarySetting()],
      },
    })

    clearSettingsAtLevel(settings, 'user')

    expect(settings.app.libraries.current).toEqual([
      {
        title: DEFAULT_PROJECT_LIBRARY_TITLE,
        path: '/tmp/projects',
        type: 'directory',
      },
    ])
    expect(getChangedSettingsAtLevel(settings, 'user').app?.libraries).toBe(
      undefined
    )
  })
})

describe('testing getAllCurrentSettings', () => {
  it('returns the correct settings', () => {
    // Set up the settings
    const settings = createSettings()
    const appConfiguration: DeepPartial<Configuration> = {
      settings: {
        app: {
          appearance: {
            theme: 'dark',
          },
        },
        modeling: {
          base_unit: 'm',
        },
      },
    }
    const projectConfiguration: DeepPartial<ProjectConfiguration> = {
      settings: {
        modeling: {
          base_unit: 'ft',
        },
      },
    }

    const appSettingsPayload = configurationToSettingsPayload(appConfiguration)
    const projectSettingsPayload =
      projectConfigurationToSettingsPayload(projectConfiguration)

    setSettingsAtLevel(settings, 'user', appSettingsPayload)
    setSettingsAtLevel(settings, 'project', projectSettingsPayload)

    // Now the test: get all the settings' current resolved values
    const allCurrentSettings = getAllCurrentSettings(settings)
    // This one gets the 'user'-level theme because it's ignored at the project level
    // (see the test "doesn't read theme from project settings")
    expect(allCurrentSettings.app.theme).toBe('dark')
    expect(allCurrentSettings.modeling.defaultUnit).toBe('ft')
  })
})

describe('testing hiddenOnPlatform', () => {
  it('correctly identifies hidden settings on desktop', () => {
    const setting1 = { hideOnPlatform: 'both' } as Setting<unknown>
    const setting2 = { hideOnPlatform: 'desktop' } as Setting<unknown>
    const setting3 = { hideOnPlatform: 'web' } as Setting<unknown>
    const setting4 = { hideOnPlatform: undefined } as Setting<unknown>

    expect(hiddenOnPlatform(setting1, true)).toBe(true)
    expect(hiddenOnPlatform(setting2, true)).toBe(true)
    expect(hiddenOnPlatform(setting3, true)).toBe(false)
    expect(hiddenOnPlatform(setting4, true)).toBe(false)
  })

  it('correctly identifies hidden settings on web', () => {
    const setting1 = { hideOnPlatform: 'both' } as Setting
    const setting2 = { hideOnPlatform: 'desktop' } as Setting
    const setting3 = { hideOnPlatform: 'web' } as Setting
    const setting4 = { hideOnPlatform: undefined } as Setting

    expect(hiddenOnPlatform(setting1, false)).toBe(true)
    expect(hiddenOnPlatform(setting2, false)).toBe(false)
    expect(hiddenOnPlatform(setting3, false)).toBe(true)
    expect(hiddenOnPlatform(setting4, false)).toBe(false)
  })

  it('hides feature-gated settings unless the feature is enabled', () => {
    const setting = {
      hideWithoutFeature: EXPERIMENTAL_POINT_AND_CLICK_FLAG,
    } as Setting<unknown>

    expect(hiddenOnPlatform(setting, true)).toBe(true)
    expect(hiddenOnPlatform(setting, false, () => false)).toBe(true)
    expect(
      hiddenOnPlatform(
        setting,
        false,
        (feature) => feature === EXPERIMENTAL_POINT_AND_CLICK_FLAG
      )
    ).toBe(false)
  })

  it('can scope feature-gated settings to web', () => {
    const setting = {
      hideWithoutFeatureOnPlatform: {
        web: EXPERIMENTAL_POINT_AND_CLICK_FLAG,
      },
    } as Setting<unknown>

    expect(hiddenOnPlatform(setting, true)).toBe(false)
    expect(hiddenOnPlatform(setting, false, () => false)).toBe(true)
    expect(
      hiddenOnPlatform(
        setting,
        false,
        (feature) => feature === EXPERIMENTAL_POINT_AND_CLICK_FLAG
      )
    ).toBe(false)
  })

  it('shows Local Libraries settings only on desktop', () => {
    const settings = createSettingsWithProjectLibraries()
    const libraries = settings.app.libraries as Setting

    expect(hiddenOnPlatform(libraries, true, () => false)).toBe(false)
    expect(hiddenOnPlatform(libraries, false, () => false)).toBe(true)
  })
})

// This tests if default project level settings can override non-default user level settings.
// Eg.:
// user.debug.showPanel = true
// project.debug.showPanel = false (the default is false)
// Then we expect debug.showPanel to resolve to false.
// We used to have a bug where this project level default value was not serialized,
// this regression test protects against that.

describe('project settings serialization regression', () => {
  it('does not allow a project to opt a user into sending KCL to Engine', async () => {
    const wasmInstance = await loadAndInitialiseWasmInstance(
      join(process.cwd(), 'public/kcl_wasm_lib_bg.wasm')
    )
    const config = parseProjectSettings(
      '[settings.modeling]\nexecute_kcl_on_engine = true\n',
      wasmInstance
    )
    if (config instanceof Error) throw config
    const settings = createSettings()
    settings.modeling.executeKclOnEngine.user = false
    const payload = projectConfigurationToSettingsPayload(config)
    setSettingsAtLevel(settings, 'project', payload)
    expect(payload.modeling?.executeKclOnEngine).toBeUndefined()
    expect(settings.modeling.executeKclOnEngine.current).toBe(false)
  })

  it('preserves app-owned user settings through wasm round-trip', async () => {
    const WASM_PATH = join(process.cwd(), 'public/kcl_wasm_lib_bg.wasm')
    const wasmInstance = await loadAndInitialiseWasmInstance(WASM_PATH)

    const serializedToml = serializeConfiguration(
      settingsPayloadToConfiguration(
        {
          app: {
            allowOrbitInSketchMode: true,
            shininess: 'polished',
            chatColorScheme: 'blue',
            reduceMotion: true,
            machineApi: true,
            showAllFiles: true,
            projectDirectory: '/tmp/projects',
            libraries: [
              {
                title: DEFAULT_PROJECT_LIBRARY_TITLE,
                path: '/tmp/projects',
                type: 'directory',
              },
            ],
          },
          debug: {
            showPanel: true,
            showModelingMachineState: true,
          },
          projects: {
            defaultProjectName: 'plugin-template',
          },
          modeling: {
            mouseControls: 'OnShape',
            gizmoType: 'axis',
            enableTouchControls: false,
            useLocalRenderer: false,
            executeKclOnEngine: true,
            showSketchGrid: true,
            snapToGrid: true,
            majorGridSpacing: 2.5,
            minorGridsPerMajor: 5,
            snapsPerMinor: 3,
          },
          commandBar: {
            includeSettings: false,
          },
          textEditor: {
            textWrapping: false,
            blinkingCursor: false,
          },
          layout: {
            paneOpenBehavior: 'single',
            configs: {
              default: createLayoutWithMetadata(defaultLayoutConfig),
            },
          },
        },
        projectLibrariesExtensionSettings
      ),
      wasmInstance
    )
    if (serializedToml instanceof Error) {
      throw serializedToml
    }

    expect(serializedToml).toContain('allow_orbit_in_sketch_mode = true')
    expect(serializedToml).toContain('shininess = "polished"')
    expect(serializedToml).toContain('chat_color_scheme = "blue"')
    expect(serializedToml).toContain('reduce_motion = true')
    expect(serializedToml).toContain('machine_api = true')
    expect(serializedToml).toContain('show_all_files = true')
    expect(serializedToml).toContain('[[settings.app.libraries]]')
    expect(serializedToml).toContain('[settings.debug]')
    expect(serializedToml).toContain('show_panel = true')
    expect(serializedToml).toContain('show_modeling_machine_state = true')
    expect(serializedToml).toContain('mouse_controls = "onshape"')
    expect(serializedToml).toContain('gizmo_type = "axis"')
    expect(serializedToml).toContain('enable_touch_controls = false')
    expect(serializedToml).toContain('use_local_renderer = false')
    expect(serializedToml).toContain('execute_kcl_on_engine = true')
    expect(serializedToml).toContain('show_sketch_grid = true')
    expect(serializedToml).toContain('snap_to_grid = true')
    expect(serializedToml).toContain('major_grid_spacing = 2.5')
    expect(serializedToml).toContain('minor_grids_per_major = 5')
    expect(serializedToml).toContain('snaps_per_minor = 3')
    expect(serializedToml).toContain('[settings.project]')
    expect(serializedToml).toContain('directory = "/tmp/projects"')
    expect(serializedToml).toContain('default_project_name = "plugin-template"')
    expect(serializedToml).toContain('[settings.command_bar]')
    expect(serializedToml).toContain('include_settings = false')
    expect(serializedToml).toContain('[settings.text_editor]')
    expect(serializedToml).toContain('text_wrapping = false')
    expect(serializedToml).toContain('blinking_cursor = false')
    expect(serializedToml).toContain('[settings.layout.configs]')
    expect(serializedToml).toContain('tab_open_behavior = "single"')
    expect(serializedToml).toContain('default = ')
    expect(serializedToml).not.toContain('[settings.zds')

    const parsedConfiguration = parseAppSettings(serializedToml, wasmInstance)
    if (parsedConfiguration instanceof Error) {
      throw parsedConfiguration
    }

    const parsedPayload = configurationToSettingsPayload(
      parsedConfiguration,
      projectLibrariesExtensionSettings
    )
    expect(parsedPayload.app?.allowOrbitInSketchMode).toBe(true)
    expect(parsedPayload.app?.shininess).toBe('polished')
    expect(parsedPayload.app?.chatColorScheme).toBe('blue')
    expect(parsedPayload.app?.reduceMotion).toBe(true)
    expect(parsedPayload.app?.machineApi).toBe(true)
    expect(parsedPayload.app?.showAllFiles).toBe(true)
    expect(parsedPayload.app?.projectDirectory).toBe('/tmp/projects')
    expect(parsedPayload.app?.libraries).toEqual([
      {
        title: DEFAULT_PROJECT_LIBRARY_TITLE,
        path: '/tmp/projects',
        type: 'directory',
      },
    ])
    expect(parsedPayload.debug?.showPanel).toBe(true)
    expect(parsedPayload.debug?.showModelingMachineState).toBe(true)
    expect(parsedPayload.projects?.defaultProjectName).toBe('plugin-template')
    expect(parsedPayload.modeling?.mouseControls).toBe('OnShape')
    expect(parsedPayload.modeling?.gizmoType).toBe('axis')
    expect(parsedPayload.modeling?.enableTouchControls).toBe(false)
    expect(parsedPayload.modeling?.executeKclOnEngine).toBe(true)
    expect(parsedPayload.modeling?.showSketchGrid).toBe(true)
    expect(parsedPayload.modeling?.snapToGrid).toBe(true)
    expect(parsedPayload.modeling?.majorGridSpacing).toBe(2.5)
    expect(parsedPayload.modeling?.minorGridsPerMajor).toBe(5)
    expect(parsedPayload.modeling?.snapsPerMinor).toBe(3)
    expect(parsedPayload.commandBar?.includeSettings).toBe(false)
    expect(parsedPayload.textEditor?.textWrapping).toBe(false)
    expect(parsedPayload.textEditor?.blinkingCursor).toBe(false)
    expect(parsedPayload.layout?.configs?.default.version).toBe(
      LATEST_LAYOUT_VERSION
    )
    expect(parsedPayload.layout?.paneOpenBehavior).toBe('single')
    expect(parsedPayload.layout?.configs?.default.layout.id).toBe(
      defaultLayoutConfig.id
    )
  })

  it('uses the default directory library as the legacy project directory when parsing settings', () => {
    const parsedPayload = configurationToSettingsPayload(
      {
        settings: {
          app: {
            libraries: [
              {
                title: 'Projects',
                path: '/library-projects',
                type: 'directory',
              },
            ],
          },
          project: {
            directory: '/legacy-projects',
          },
        },
      },
      projectLibrariesExtensionSettings
    )

    expect(parsedPayload.app?.projectDirectory).toBe('/library-projects')
  })

  it('mirrors the default directory library into the legacy project directory when serializing settings', async () => {
    const WASM_PATH = join(process.cwd(), 'public/kcl_wasm_lib_bg.wasm')
    const wasmInstance = await loadAndInitialiseWasmInstance(WASM_PATH)

    const serializedToml = serializeConfiguration(
      settingsPayloadToConfiguration(
        {
          app: {
            projectDirectory: '/legacy-projects',
            libraries: [
              {
                title: 'Projects',
                path: '/library-projects',
                type: 'directory',
              },
            ],
          },
        },
        projectLibrariesExtensionSettings
      ),
      wasmInstance
    )
    if (serializedToml instanceof Error) {
      throw serializedToml
    }

    expect(serializedToml).toContain('[settings.project]')
    expect(serializedToml).toContain('directory = "/library-projects"')
  })

  it('omits the default personal cloud library path when serializing settings', async () => {
    const WASM_PATH = join(process.cwd(), 'public/kcl_wasm_lib_bg.wasm')
    const wasmInstance = await loadAndInitialiseWasmInstance(WASM_PATH)

    const serializedToml = serializeConfiguration(
      settingsPayloadToConfiguration(
        {
          app: {
            libraries: [
              {
                title: 'Personal Cloud',
                path: LEGACY_PERSONAL_CLOUD_PROJECT_LIBRARY_PATH,
                type: 'cloud',
              },
            ],
          },
        },
        projectLibrariesExtensionSettings
      ),
      wasmInstance
    )
    if (serializedToml instanceof Error) {
      throw serializedToml
    }

    expect(serializedToml).toContain('[[settings.app.libraries]]')
    expect(serializedToml).toContain('title = "Personal Cloud"')
    expect(serializedToml).toContain('type = "cloud"')
    expect(serializedToml).not.toContain('path =')

    const parsedConfiguration = parseAppSettings(serializedToml, wasmInstance)
    if (parsedConfiguration instanceof Error) {
      throw parsedConfiguration
    }

    const parsedPayload = configurationToSettingsPayload(
      parsedConfiguration,
      projectLibrariesExtensionSettings
    )
    expect(parsedPayload.app?.libraries).toEqual([
      getDefaultCloudProjectLibrarySetting(),
    ])
  })

  it('restores the Composer dictation choice from user TOML', async () => {
    const wasm = await loadAndInitialiseWasmInstance(
      join(process.cwd(), 'public/kcl_wasm_lib_bg.wasm')
    )
    const toml = serializeConfiguration(
      settingsPayloadToConfiguration(
        {
          composer: { onDeviceDictation: true },
        },
        composerSettings
      ),
      wasm
    )
    if (toml instanceof Error) throw toml
    const parsed = parseAppSettings(toml, wasm)
    if (parsed instanceof Error) throw parsed
    const settings = createSettings(composerSettings)
    expect(settings.composer.onDeviceDictation.current).toBe(false)
    setSettingsAtLevel(
      settings,
      'user',
      configurationToSettingsPayload(parsed, composerSettings)
    )
    expect(settings.composer.onDeviceDictation.current).toBe(true)
  })

  it('preserves extension-contributed plugin settings through wasm round-trip', async () => {
    const WASM_PATH = join(process.cwd(), 'public/kcl_wasm_lib_bg.wasm')
    const wasmInstance = await loadAndInitialiseWasmInstance(WASM_PATH)

    const serializedToml = serializeConfiguration(
      settingsPayloadToConfiguration(
        {
          plugins: {
            telemetry: false,
          },
        },
        pluginExtensionSettings
      ),
      wasmInstance
    )
    if (serializedToml instanceof Error) {
      throw serializedToml
    }

    expect(serializedToml).toContain('[settings.plugins]')
    expect(serializedToml).toContain('telemetry = false')

    const parsedConfiguration = parseAppSettings(serializedToml, wasmInstance)
    if (parsedConfiguration instanceof Error) {
      throw parsedConfiguration
    }

    const parsedPayload = configurationToSettingsPayload(
      parsedConfiguration,
      pluginExtensionSettings
    )
    expect(parsedPayload.plugins?.telemetry).toBe(false)
  })

  it('preserves explicit project defaults when user values differ', async () => {
    const WASM_PATH = join(process.cwd(), 'public/kcl_wasm_lib_bg.wasm')
    const wasmInstance = await loadAndInitialiseWasmInstance(WASM_PATH)

    let settings = createSettings()

    // Set User-level value to the non-default true
    setSettingsAtLevel(settings, 'user', {
      debug: { showPanel: true },
    })

    // Project-level value is set to the default value
    setSettingsAtLevel(settings, 'project', {
      debug: { showPanel: false },
    })

    const changedProjectSettings = getChangedSettingsAtLevel(
      settings,
      'project'
    )
    expect(changedProjectSettings.debug?.showPanel).toBe(false)

    const serializedToml = serializeProjectConfiguration(
      settingsPayloadToProjectConfiguration(changedProjectSettings),
      wasmInstance
    )
    if (serializedToml instanceof Error) {
      throw serializedToml
    }

    // Explicit project overrides should be present in serialized TOML.
    expect(serializedToml).toContain('show_panel = false')

    const parsedProjectConfiguration = parseProjectSettings(
      serializedToml,
      wasmInstance
    )
    if (parsedProjectConfiguration instanceof Error) {
      throw parsedProjectConfiguration
    }

    const parsedProjectPayload = projectConfigurationToSettingsPayload(
      parsedProjectConfiguration
    )
    // Technically this is enough to check for:
    // parsed debug.showPanel should be false
    expect(parsedProjectPayload.debug?.showPanel).toBe(false)

    // Double check: reapply parsed settings and verify project-level takes precedence
    settings = createSettings()
    setSettingsAtLevel(settings, 'user', {
      debug: { showPanel: true },
    })
    setSettingsAtLevel(settings, 'project', parsedProjectPayload)

    expect(settings.debug.showPanel.user).toBe(true)
    expect(settings.debug.showPanel.project).toBe(false)
    expect(settings.debug.showPanel.current).toBe(false)
  })

  it('preserves cloud metadata when project settings are reserialized', async () => {
    const WASM_PATH = join(process.cwd(), 'public/kcl_wasm_lib_bg.wasm')
    const wasmInstance = await loadAndInitialiseWasmInstance(WASM_PATH)

    const existingProjectConfiguration: DeepPartial<ProjectConfiguration> = {
      settings: {
        meta: {
          id: 'e8f5178c-5227-4567-bb5a-f52b3caef5ea',
        },
      },
      cloud: {
        'dev.zoo.dev': {
          project_id: 'e9632dae-19ca-49ea-bcc1-ee8e34ff9de3',
        },
      },
    }

    const changedProjectSettings = settingsPayloadToProjectConfiguration({
      debug: {
        showPanel: true,
      },
    })

    const mergedProjectConfiguration = mergeProjectConfiguration(
      existingProjectConfiguration,
      changedProjectSettings
    )
    const serializedToml = serializeProjectConfiguration(
      mergedProjectConfiguration,
      wasmInstance
    )
    if (serializedToml instanceof Error) {
      throw serializedToml
    }

    expect(serializedToml).toContain('show_panel = true')
    expect(serializedToml).toContain(
      '[cloud."dev.zoo.dev"]\nproject_id = "e9632dae-19ca-49ea-bcc1-ee8e34ff9de3"'
    )

    const parsedProjectConfiguration = parseProjectSettings(
      serializedToml,
      wasmInstance
    )
    if (parsedProjectConfiguration instanceof Error) {
      throw parsedProjectConfiguration
    }

    expect(parsedProjectConfiguration.cloud?.['dev.zoo.dev']?.project_id).toBe(
      'e9632dae-19ca-49ea-bcc1-ee8e34ff9de3'
    )
  })

  it('does not let a project opt into uploading its source', () => {
    const modeling = { execute_kcl_on_engine: true, highlight_edges: true }
    const payload = projectConfigurationToSettingsPayload({
      settings: { modeling },
    })
    expect(payload.modeling?.executeKclOnEngine).toBeUndefined()
  })

  it('preserves project-scoped app-owned settings through wasm round-trip', async () => {
    const WASM_PATH = join(process.cwd(), 'public/kcl_wasm_lib_bg.wasm')
    const wasmInstance = await loadAndInitialiseWasmInstance(WASM_PATH)

    const serializedToml = serializeProjectConfiguration(
      settingsPayloadToProjectConfiguration({
        app: {
          allowOrbitInSketchMode: true,
        },
        debug: {
          showPanel: false,
          showModelingMachineState: true,
        },
        modeling: {
          showSketchGrid: true,
          snapToGrid: true,
          majorGridSpacing: 2.5,
          minorGridsPerMajor: 5,
          snapsPerMinor: 3,
        },
        commandBar: {
          includeSettings: false,
        },
        textEditor: {
          textWrapping: false,
          blinkingCursor: true,
        },
      }),
      wasmInstance
    )
    if (serializedToml instanceof Error) {
      throw serializedToml
    }

    expect(serializedToml).toContain('allow_orbit_in_sketch_mode = true')
    expect(serializedToml).toContain('[settings.debug]')
    expect(serializedToml).toContain('show_panel = false')
    expect(serializedToml).toContain('show_modeling_machine_state = true')
    expect(serializedToml).toContain('show_sketch_grid = true')
    expect(serializedToml).toContain('snap_to_grid = true')
    expect(serializedToml).toContain('major_grid_spacing = 2.5')
    expect(serializedToml).toContain('minor_grids_per_major = 5')
    expect(serializedToml).toContain('snaps_per_minor = 3')
    expect(serializedToml).toContain('[settings.command_bar]')
    expect(serializedToml).toContain('include_settings = false')
    expect(serializedToml).toContain('[settings.text_editor]')
    expect(serializedToml).toContain('text_wrapping = false')
    expect(serializedToml).toContain('blinking_cursor = true')

    const parsedProjectConfiguration = parseProjectSettings(
      serializedToml,
      wasmInstance
    )
    if (parsedProjectConfiguration instanceof Error) {
      throw parsedProjectConfiguration
    }

    const parsedProjectPayload = projectConfigurationToSettingsPayload(
      parsedProjectConfiguration
    )
    expect(parsedProjectPayload.app?.allowOrbitInSketchMode).toBe(true)
    expect(parsedProjectPayload.debug?.showPanel).toBe(false)
    expect(parsedProjectPayload.debug?.showModelingMachineState).toBe(true)
    expect(parsedProjectPayload.modeling?.showSketchGrid).toBe(true)
    expect(parsedProjectPayload.modeling?.snapToGrid).toBe(true)
    expect(parsedProjectPayload.modeling?.majorGridSpacing).toBe(2.5)
    expect(parsedProjectPayload.modeling?.minorGridsPerMajor).toBe(5)
    expect(parsedProjectPayload.modeling?.snapsPerMinor).toBe(3)
    expect(parsedProjectPayload.commandBar?.includeSettings).toBe(false)
    expect(parsedProjectPayload.textEditor?.textWrapping).toBe(false)
    expect(parsedProjectPayload.textEditor?.blinkingCursor).toBe(true)
  })

  it('drops cleared project settings while preserving project metadata', async () => {
    const WASM_PATH = join(process.cwd(), 'public/kcl_wasm_lib_bg.wasm')
    const wasmInstance = await loadAndInitialiseWasmInstance(WASM_PATH)

    const existingProjectConfiguration: DeepPartial<ProjectConfiguration> = {
      settings: {
        meta: {
          id: 'e8f5178c-5227-4567-bb5a-f52b3caef5ea',
        },
        modeling: {
          base_unit: 'cm',
        },
        app: {
          named_views: {
            '0656fb1a-9640-473e-b334-591dc70c0138': {
              name: 'uuid1',
              eye_offset: 1,
              fov_y: 1,
              ortho_scale_enabled: false,
              ortho_scale_factor: 1,
              pivot_position: [0, 0, 0],
              pivot_rotation: [0, 0, 0, 1],
              world_coord_system: 'right_handed_up_z',
              is_ortho: false,
              version: 1,
            },
          },
        },
      },
      cloud: {
        'dev.zoo.dev': {
          project_id: 'e9632dae-19ca-49ea-bcc1-ee8e34ff9de3',
        },
      },
    }

    const rewrittenProjectConfiguration =
      replaceProjectSettingsPreservingMetadata(
        existingProjectConfiguration,
        settingsPayloadToProjectConfiguration({})
      )
    const serializedToml = serializeProjectConfiguration(
      rewrittenProjectConfiguration,
      wasmInstance
    )
    if (serializedToml instanceof Error) {
      throw serializedToml
    }

    expect(serializedToml).not.toContain('base_unit = "cm"')
    expect(serializedToml).not.toContain('named_views')
    expect(serializedToml).toContain(
      'id = "e8f5178c-5227-4567-bb5a-f52b3caef5ea"'
    )
    expect(serializedToml).toContain(
      '[cloud."dev.zoo.dev"]\nproject_id = "e9632dae-19ca-49ea-bcc1-ee8e34ff9de3"'
    )
  })

  it('preserves debug settings through the app debug section', async () => {
    const WASM_PATH = join(process.cwd(), 'public/kcl_wasm_lib_bg.wasm')
    const wasmInstance = await loadAndInitialiseWasmInstance(WASM_PATH)

    const parsedConfiguration = parseAppSettings(
      '[settings.debug]\nshow_panel = true\nshow_modeling_machine_state = false\n',
      wasmInstance
    )
    if (parsedConfiguration instanceof Error) {
      throw parsedConfiguration
    }

    const parsedPayload = configurationToSettingsPayload(parsedConfiguration)
    expect(parsedPayload.debug?.showPanel).toBe(true)
    expect(parsedPayload.debug?.showModelingMachineState).toBe(false)
  })

  it('loads the saved renderer choice from the modeling section', async () => {
    const WASM_PATH = join(process.cwd(), 'public/kcl_wasm_lib_bg.wasm')
    const wasmInstance = await loadAndInitialiseWasmInstance(WASM_PATH)

    const parsedConfiguration = parseAppSettings(
      '[settings.modeling]\nuse_local_renderer = false\n',
      wasmInstance
    )
    if (parsedConfiguration instanceof Error) {
      throw parsedConfiguration
    }

    const parsedPayload = configurationToSettingsPayload(parsedConfiguration)
    expect(parsedPayload.modeling?.useLocalRenderer).toBe(false)
  })

  it('preserves debug settings through the project debug section', async () => {
    const WASM_PATH = join(process.cwd(), 'public/kcl_wasm_lib_bg.wasm')
    const wasmInstance = await loadAndInitialiseWasmInstance(WASM_PATH)

    const parsedProjectConfiguration = parseProjectSettings(
      '[settings.debug]\nshow_panel = false\nshow_modeling_machine_state = true\n',
      wasmInstance
    )
    if (parsedProjectConfiguration instanceof Error) {
      throw parsedProjectConfiguration
    }

    const parsedProjectPayload = projectConfigurationToSettingsPayload(
      parsedProjectConfiguration
    )
    expect(parsedProjectPayload.debug?.showPanel).toBe(false)
    expect(parsedProjectPayload.debug?.showModelingMachineState).toBe(true)
  })
})

describe('formatSettingsLabel', () => {
  it('capitalizes known initialisms', () => {
    expect(formatSettingsLabel('machineApi')).toBe('machine API')
    expect(formatSettingsLabel('siteUrl')).toBe('site URL')
    expect(formatSettingsLabel('projectId')).toBe('project ID')
    expect(formatSettingsLabel('showUi')).toBe('show UI')
  })
})
