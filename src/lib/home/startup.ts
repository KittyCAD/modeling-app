import { computed, effect, signal } from '@preact/signals-core'
import { PATHS } from '@src/lib/routePaths'
import type { StartupWorkspace } from '@src/lib/workspaces/registry/settings'
import type { ActiveWorkspace } from '@src/lib/workspaces/tabs'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'
import type { UserFeaturesRegistryService } from '@src/registry/contracts/userFeatures'
import type { Location } from 'react-router-dom'

export function startsInHome(
  preference: StartupWorkspace | undefined,
  features: UserFeaturesRegistryService | undefined
) {
  if (preference === 'home') return true
  if (preference === 'libraries') return false
  return features ? features.has('zds_homebase', false) : true
}

export function createHomeInvitation({
  location,
  accountId,
  settings,
  features,
}: {
  location: () => Location | undefined
  accountId: () => string | undefined
  settings: () => SettingsRegistryService | undefined
  features: () => UserFeaturesRegistryService | undefined
}) {
  type Request = { tabId: string; account: string | undefined }
  let pending: Request | undefined
  const currentAccount = computed(accountId)
  const invitedTab = signal<string>()

  function start() {
    // Only the next navigation can use the invitation. History never stores it.
    return effect(() => {
      const request = pending
      pending = undefined
      const destination = location()
      const account = currentAccount.value
      invitedTab.value =
        request &&
        request.account === account &&
        destination?.pathname === PATHS.HOME &&
        destination.state?.workspaceTabId === request.tabId
          ? request.tabId
          : undefined
    })
  }

  const prompt = computed(() => {
    const tabId = invitedTab.value
    if (!tabId) return
    const service = settings()
    const preference = service?.current.value.layout.startupWorkspace
    if (
      !service ||
      !preference ||
      startsInHome(preference.currentSignal.value, features())
    )
      return
    return {
      tabId,
      makeDefault: () => {
        service.send({
          type: 'set.layout.startupWorkspace',
          data: { level: 'user', value: 'home' },
        })
        invitedTab.value = undefined
      },
      dismiss: () => {
        invitedTab.value = undefined
      },
    }
  })

  return {
    start,
    prompt,
    async tryHome(selection: ActiveWorkspace) {
      const request = { tabId: selection.tabId, account: currentAccount.peek() }
      pending = request
      try {
        await selection.select('home.dashboard')
      } catch (error) {
        if (pending === request) pending = undefined
        return Promise.reject(error)
      }
    },
  }
}
