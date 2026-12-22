import { openSettings } from '@src/lib/settings/navigation'
import {
  routerService,
  type RouterRegistryService,
} from '@src/lib/navigation/registry/contract'
import { observeService } from '@src/registry/inputs'
import { factory } from 'plankton'

export type AccountSettingsSection = 'user' | 'keybindings'

export function openAccountSettings(
  section: AccountSettingsSection,
  navigation: RouterRegistryService
) {
  void openSettings(navigation, { tab: section })
}

export const accountSettingsNavigation = factory({
  key: 'settings.account-navigation',
  dependencies: {
    router: observeService(routerService),
  },
  create: ({ router }) => ({
    exports: {
      open: (section: AccountSettingsSection) => {
        const navigation = router.current.value
        if (!navigation) return

        openAccountSettings(section, navigation)
      },
    },
  }),
})
