import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import { availablePlugins } from '@src/lib/settings/preferences'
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
