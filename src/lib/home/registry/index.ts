import { libraryResource } from '@src/lib/projectLibraries/navigation'
import { lazy } from 'react'
import { contribute, factory, provide } from 'plankton'
import { computed, effect, signal } from '@preact/signals-core'
import {
  homeInvitation,
  projectSamplesFacet,
} from '@src/lib/home/registry/contract'
import { isDesktop } from '@src/lib/isDesktop'
import { downloadKclSample, everyKclSample } from '@src/lib/kclSamples'
import { authService } from '@src/lib/auth/registry/contract'
import { routerService } from '@src/lib/navigation/registry/contract'
import { settingsService } from '@src/registry/contracts/settings'
import { userFeaturesService } from '@src/registry/contracts/userFeatures'
import { observe, observeService } from '@src/registry/inputs'
import { libraryView } from '@src/lib/workspaces/presets'
import { startupWorkspace } from '@src/lib/workspaces/startup'
import {
  workspaceDefinitionsFacet,
  workspaceTabsService,
  navigationFacet,
  workspaceAreasFacet,
  type AreaContribution,
} from '@src/lib/workspaces/registry/contract'

const homeAreas: AreaContribution[] = [
  {
    id: 'home.welcome',
    scope: 'global',
    label: 'Welcome',
    icon: 'person',
    Component: lazy(() => import('@src/lib/home/Welcome')),
  },
  {
    id: 'home.libraries',
    scope: 'global',
    label: 'Libraries',
    icon: 'library',
    Component: lazy(() => import('@src/lib/home/Libraries')),
  },
]

export default [
  contribute(projectSamplesFacet, () =>
    everyKclSample.map(
      ({ title, pathFromProjectDirectoryToFirstFile: value }) => ({
        value,
        name: title,
        load: () =>
          downloadKclSample(value, { assetUrlPrefix: isDesktop() ? '.' : '' }),
      })
    )
  ),
  factory({
    dependencies: {
      router: observeService(routerService),
      tabs: observeService(workspaceTabsService),
      auth: observeService(authService),
      settings: observeService(settingsService),
      features: observeService(userFeaturesService),
      definitions: observe(workspaceDefinitionsFacet),
      areas: observe(workspaceAreasFacet),
    },
    create({ router, tabs, auth, settings, features, definitions, areas }) {
      const account = computed(() => auth.current.value?.user.value?.id)
      const invitedTab = signal<string>()
      const dismiss = () => {
        invitedTab.value = undefined
      }
      const prompt = computed(() => {
        const tabId = invitedTab.value
        if (!tabId) return
        const selection = tabs.current.value?.selection.value
        if (
          selection?.tabId !== tabId ||
          selection.workspace.id !== 'home.dashboard'
        )
          return
        const service = settings.current.value
        const setting = service?.current.value.layout.startupWorkspace
        if (!service || !setting) return
        if (
          startupWorkspace(
            setting.currentSignal.value,
            definitions.value,
            areas.value,
            features.current.value
          ) !== libraryView.id
        )
          return
        return {
          dismiss,
          makeDefault() {
            service.send({
              type: 'set.layout.startupWorkspace',
              data: { level: 'user', value: 'home.dashboard' },
            })
            dismiss()
          },
        }
      })
      return {
        // Each committed visit clears the previous offer. Only the invitation's
        // onCommit callback can open a new one, so history never replays it.
        start: () =>
          effect(() => {
            void router.current.value?.selection.value
            void account.value
            dismiss()
          }),
        items: [
          provide(homeInvitation, {
            prompt,
            tryHome(selection) {
              const user = account.peek()
              return selection.select('home.dashboard', undefined, () => {
                if (account.peek() === user) invitedTab.value = selection.tabId
              })
            },
          }),
        ],
      }
    },
  }),
  contribute(navigationFacet, () => libraryResource),
  ...homeAreas.map((area) => contribute(workspaceAreasFacet, () => area)),
]
