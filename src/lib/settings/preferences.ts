import type { Feature } from '@kittycad/lib'
import type { SettingsType } from '@src/lib/settings/initialSettings'
import type { Setting } from '@src/lib/settings/Setting'
import type { SettingsLevel } from '@src/lib/settings/settingsTypes'
import {
  shouldShowSettingInput,
  shouldHideSetting,
} from '@src/lib/settings/settingsUtils'
import type { ZdsPluginActivationSetting } from '@src/registry/createZdsPlugin'
import type { PluginRecord } from 'plankton'

/** Only a preference with an editor at this level is a navigation destination. */
export function availableCategories(
  context: SettingsType,
  level: SettingsLevel,
  hasFeature: (feature: Feature) => boolean
) {
  return Object.entries(context).flatMap(([name, settings]) => {
    if (name === 'plugins') return []
    const fields = Object.entries(settings).filter(([, setting]) =>
      shouldShowSettingInput(setting, level, context, hasFeature)
    )
    if (name === 'app') {
      const theme = fields.findIndex(([key]) => key === 'theme')
      const palette = fields.findIndex(([key]) => key === 'colorPalette')
      if (theme !== -1 && palette > theme + 1) {
        const [choice] = fields.splice(palette, 1)
        fields.splice(theme + 1, 0, choice)
      }
    }
    return fields.length ? [{ name, fields }] : []
  })
}

/** A plugin's activation key can differ from its ID, or live in Modeling. */
export function availablePlugins(
  context: SettingsType,
  hasFeature: (feature: Feature) => boolean,
  plugins: readonly PluginRecord[],
  activations: readonly ZdsPluginActivationSetting[]
) {
  return plugins.flatMap((plugin) => {
    const activation = activations.find((entry) => entry.pluginId === plugin.id)
    const category = activation?.category ?? 'plugins'
    const settingName = activation?.settingName ?? plugin.id
    const setting = Object.entries(context[category]).find(
      ([key]) => key === settingName
    )?.[1]
    if (setting && shouldHideSetting(setting, 'user', context, hasFeature))
      return []
    return [
      {
        plugin,
        category,
        settingName,
        setting,
        id: `plugin-${plugin.id}`,
      },
    ]
  })
}

export const zookeeperPreferences = [
  {
    name: 'zookeeperSimulations',
    displayName: 'Simulation permissions',
    description: 'Ask every time, Always Allow or Never run simulations',
    category: 'Zookeeper',
    level: 'user',
  },
  {
    name: 'zookeeperInstructions',
    displayName: 'System prompt',
    description: 'Personal instructions and the default Zookeeper prompt',
    category: 'Zookeeper',
    level: 'user',
  },
  {
    name: 'zookeeperWorkspaces',
    displayName: 'Allow proactive Workspace changes',
    description: 'Switch Workspaces and arrange Areas',
    category: 'Zookeeper',
    level: 'user',
  },
] as const

const modelingSections = {
  Units: ['defaultUnit'],
  'Camera & Navigation': [
    'cameraProjection',
    'cameraOrbit',
    'gizmoType',
    'enableTouchControls',
    'mouseControls',
  ],
  Rendering: [
    'useLocalRenderer',
    'viewportRendering',
    'enableSSAO',
    'backfaceColor',
    'highlightEdges',
  ],
  'Grid & Snapping': [
    'showScaleGrid',
    'showSketchGrid',
    'fixedSizeGrid',
    'majorGridSpacing',
    'minorGridsPerMajor',
    'snapToGrid',
    'snapsPerMinor',
  ],
} satisfies Record<string, (keyof SettingsType['modeling'])[]>

export function modelingGroups(fields: [string, Setting<unknown>][]) {
  const remaining = new Map(fields)
  const groups = []
  for (const [title, names] of Object.entries(modelingSections)) {
    const entries: typeof fields = []
    for (const name of names) {
      const setting = remaining.get(name)
      if (!setting) continue
      entries.push([name, setting])
      remaining.delete(name)
    }
    if (entries.length) groups.push({ title, entries })
  }
  if (remaining.size) groups.push({ title: 'Other', entries: [...remaining] })
  return groups
}
