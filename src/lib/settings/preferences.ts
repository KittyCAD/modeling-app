import type { Feature } from '@kittycad/lib'
import type { SettingsType } from '@src/lib/settings/initialSettings'
import type { Setting } from '@src/lib/settings/Setting'

import {
  shouldShowSettingInput,
  shouldHideSetting,
} from '@src/lib/settings/settingsUtils'
import type { ZdsPluginActivationSetting } from '@src/lib/settings/registry/createZdsPlugin'
import type { PluginRecord } from 'plankton'

/** List each editor once, including project-only fields only in a project. */
export function availableCategories(
  context: SettingsType,
  hasOpenProject: boolean,
  hasFeature: (feature: Feature) => boolean
) {
  return Object.entries(context).flatMap(([name, settings]) => {
    if (name === 'plugins') return []
    const fields = Object.entries(settings).filter(
      ([, setting]) =>
        shouldShowSettingInput(setting, 'user', context, hasFeature) ||
        (hasOpenProject &&
          shouldShowSettingInput(setting, 'project', context, hasFeature))
    )
    return fields.length ? [{ name, fields }] : []
  })
}

export const pluginPages = {
  plugins: 'Core plugins',
  community: 'Community plugins',
} as const
export type PluginPage = keyof typeof pluginPages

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
    const setting = Object.entries(context[category] ?? {}).find(
      ([key]) => key === settingName
    )?.[1]
    if (setting && shouldHideSetting(setting, 'user', context, hasFeature))
      return []
    return [
      {
        page:
          activation && activation.origin !== 'local'
            ? ('plugins' as const)
            : ('community' as const),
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
