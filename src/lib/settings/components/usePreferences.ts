import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import {
  availablePlugins,
  availableCategories,
} from '@src/lib/settings/preferences'
import { userFeaturesContextHas } from '@src/machines/userFeaturesMachine'
import { zdsPluginActivationSettingsFacet } from '@src/lib/settings/registry/createZdsPlugin'
import { plugins } from 'plankton'
import type { Feature } from '@kittycad/lib'
import { useMemo, useCallback } from 'react'

export function useZookeeperAccount() {
  const auth = useApp().auth.useAuthState()
  return {
    accountId: auth.matches('loggedIn') ? auth.context.user?.id : undefined,
    token: auth.context.token,
  }
}

export function usePreferenceInputs() {
  const { settings, userFeatures } = useApp()
  const context = settings.useSettings()
  const features = userFeatures.useContext()
  const hasFeature = useCallback(
    (feature: Feature) => userFeaturesContextHas(features, feature, false),
    [features]
  )
  return { context, hasFeature }
}

export function usePluginPreferences({
  context,
  hasFeature,
}: ReturnType<typeof usePreferenceInputs>) {
  useSignals()
  const { registry } = useApp()
  const installed = registry.observe(plugins).value
  const activations = registry.observe(zdsPluginActivationSettingsFacet).value
  return useMemo(
    () => availablePlugins(context, hasFeature, installed, activations),
    [context, hasFeature, installed, activations]
  )
}

/** Use committed plugin state for both navigation and search. The saved toggle
 * can remain on after a failed load, when its page must stay unavailable. */
export function useSettingsPages(hasOpenProject: boolean) {
  useSignals()
  const { registry } = useApp()
  const inputs = usePreferenceInputs()
  const preferences = usePluginPreferences(inputs)
  const activations = registry.observe(zdsPluginActivationSettingsFacet).value
  const owners = new Map<
    string,
    { group: (typeof preferences)[number]['page']; title?: string }
  >()
  const managed = new Set<string>()
  for (const activation of activations) {
    const item = preferences.find(
      (item) => item.plugin.id === activation.pluginId
    )
    for (const category of activation.settingsCategories ?? []) {
      managed.add(category)
      if (item && registry.required(item.plugin.service).active.value)
        owners.set(category, {
          group: item.page,
          title:
            activation.settingsCategories?.length === 1
              ? item.plugin.title
              : undefined,
        })
    }
  }
  const categories = availableCategories(
    inputs.context,
    hasOpenProject,
    inputs.hasFeature
  ).flatMap(({ name, fields }) => {
    const owner = owners.get(name)
    if (!owner && managed.has(name)) return []
    const editors = fields.filter(
      ([key]) =>
        !activations.some((a) => a.category === name && a.settingName === key)
    )
    if (!editors.length) return []
    return [
      {
        name,
        fields: editors,
        group: owner?.group,
        title: owner?.title,
      },
    ]
  })
  return { categories, preferences }
}
