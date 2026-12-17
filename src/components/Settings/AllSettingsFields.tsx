import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { ZookeeperSettings } from '@src/lib/zookeeper/components/ZookeeperSettings'
import { WorkspaceSettings } from '@src/lib/workspaces/WorkspaceSettings'
import { ActionButton } from '@src/components/ActionButton'
import type { Feature } from '@kittycad/lib'
import { SettingsFieldInput } from '@src/components/Settings/SettingsFieldInput'
import { SettingsSection } from '@src/components/Settings/SettingsSection'
import { useApp } from '@src/lib/boot'
import { getSettingsFolderPaths } from '@src/lib/desktopFS'
import { isDesktop } from '@src/lib/isDesktop'
import { onboardingStartPath } from '@src/lib/onboardingPaths'
import { openExternalBrowserIfDesktop } from '@src/lib/openWindow'
import {
  canRevealInFileExplorer,
  canRevealPathInFileExplorer,
  revealInFileExplorer,
} from '@src/lib/revealInFileExplorer'
import type { Setting } from '@src/lib/settings/Setting'
import type {
  SetEventTypes,
  SettingsLevel,
} from '@src/lib/settings/settingsTypes'
import {
  formatSettingsLabel,
  shouldHideSetting,
  shouldShowSettingInput,
} from '@src/lib/settings/settingsUtils'
import { reportRejection } from '@src/lib/trap'
import { capitaliseFC, toSync } from '@src/lib/utils'
import { userFeaturesContextHas } from '@src/machines/userFeaturesMachine'
import { fileOperationsMountsFacet } from '@src/registry/contracts/fileOperations'
import {
  acceptOnboarding,
  reportOnboardingStartFailure,
  useOnboardingStartPending,
} from '@src/routes/Onboarding/utils'
import { APP_VERSION, getReleaseUrl } from '@src/routes/utils'
import type { ComponentType, ForwardedRef } from 'react'
import { forwardRef } from 'react'
// eslint-disable-next-line zds/no-react-router-hooks -- URL-state migration: settings filesystem path and hash-based highlighting (useLocation, useNavigate).
import { useLocation, useNavigate } from 'react-router-dom'
import { Fragment } from 'react/jsx-runtime'

interface AllSettingsFieldsProps {
  searchParamTab: SettingsLevel
  projectPath: string | undefined
  RestartButton?: ComponentType<{ setting: Setting<unknown> }>
}

export const AllSettingsFields = forwardRef(
  (
    { searchParamTab, projectPath, RestartButton }: AllSettingsFieldsProps,
    scrollRef: ForwardedRef<HTMLDivElement>
  ) => {
    const app = useApp()
    const { settings, layout, userFeatures } = app
    const location = useLocation()
    const navigate = useNavigate()
    const workspaceLibrary =
      app.registry.optional(workspaceTabsService)?.library
    const context = settings.useSettings()
    const userFeaturesContext = userFeatures.useContext()
    const isOnboardingStartPending = useOnboardingStartPending()
    const hasFeature = (feature: Feature) =>
      userFeaturesContextHas(userFeaturesContext, feature, false)
    const canRevealSettingsFolder =
      searchParamTab === 'project'
        ? canRevealPathInFileExplorer(
            projectPath,
            app.registry.get(fileOperationsMountsFacet)
          )
        : canRevealInFileExplorer()

    function restartOnboarding() {
      return acceptOnboarding({
        app,
        onboardingStatus: onboardingStartPath,
        navigate,
      })
    }

    return (
      <div className="relative overflow-y-auto">
        <div ref={scrollRef} className="flex flex-col gap-4 px-2">
          {Object.entries(context)
            .filter(([_, categorySettings]) =>
              // Filter out categories that don't have any non-hidden settings
              Object.values(categorySettings).some(
                (setting) =>
                  !shouldHideSetting(
                    setting,
                    searchParamTab,
                    context,
                    hasFeature
                  )
              )
            )
            .map(([category, categorySettings]) => (
              <Fragment key={category}>
                <h2
                  id={`category-${category}`}
                  className="text-xl mt-6 first-of-type:mt-0 capitalize font-bold"
                >
                  {formatSettingsLabel(category)}
                </h2>
                {Object.entries(categorySettings)
                  .filter((item: [string, Setting<unknown>]) =>
                    shouldShowSettingInput(
                      item[1],
                      searchParamTab,
                      context,
                      hasFeature
                    )
                  )
                  .map(([settingName, s]) => {
                    const setting = s as Setting
                    const parentValue =
                      setting[setting.getParentLevel(searchParamTab)]
                    return (
                      <SettingsSection
                        title={
                          setting.title ?? formatSettingsLabel(settingName)
                        }
                        id={settingName}
                        className={
                          location.hash === `#${settingName}`
                            ? 'bg-primary/5 dark:bg-chalkboard-90'
                            : ''
                        }
                        key={`${category}-${settingName}-${searchParamTab}`}
                        description={setting.description}
                        settingHasChanged={
                          setting[searchParamTab] !== undefined &&
                          setting[searchParamTab] !==
                            setting.getFallback(searchParamTab)
                        }
                        parentLevel={setting.getParentLevel(searchParamTab)}
                        onFallback={() =>
                          settings.send({
                            type: `set.${category}.${settingName}`,
                            data: {
                              level: searchParamTab,
                              value:
                                parentValue !== undefined
                                  ? parentValue
                                  : setting.getFallback(searchParamTab),
                            },
                          } as SetEventTypes)
                        }
                      >
                        <SettingsFieldInput
                          category={category}
                          settingName={settingName}
                          settingsLevel={searchParamTab}
                          setting={setting}
                        />
                        {RestartButton && <RestartButton setting={setting} />}
                      </SettingsSection>
                    )
                  })}
                {category === 'layout' &&
                  searchParamTab === 'user' &&
                  workspaceLibrary && (
                    <WorkspaceSettings library={workspaceLibrary} />
                  )}
              </Fragment>
            ))}
          {searchParamTab === 'user' && (
            <ZookeeperSettings files={app.fileOperations} />
          )}
          <h2 id="settings-resets" className="text-2xl mt-6 font-bold">
            Resets
          </h2>
          <SettingsSection
            title="Onboarding"
            description="Replay the onboarding process"
          >
            <ActionButton
              Element="button"
              aria-busy={isOnboardingStartPending}
              disabled={isOnboardingStartPending}
              onClick={() => {
                void restartOnboarding().catch(reportOnboardingStartFailure)
              }}
              className="disabled:cursor-wait disabled:opacity-70"
              iconStart={{
                icon: 'refresh',
                size: 'sm',
                className: `p-1 ${
                  isOnboardingStartPending ? 'animate-spin' : ''
                }`,
              }}
            >
              {isOnboardingStartPending
                ? 'Starting Onboarding...'
                : 'Replay Onboarding'}
            </ActionButton>
          </SettingsSection>
          <SettingsSection
            title="Reset settings"
            description={`Restore settings to their default values. Your settings are saved in
                    ${
                      isDesktop()
                        ? ' a file in the app data folder for your OS.'
                        : " your browser's local storage."
                    }
                  `}
          >
            <div className="flex flex-col items-start gap-4">
              {canRevealSettingsFolder && (
                <ActionButton
                  Element="button"
                  onClick={toSync(async () => {
                    const paths = await getSettingsFolderPaths(projectPath)
                    const finalPath = paths[searchParamTab]
                    if (!finalPath) {
                      return new Error('finalPath undefined')
                    }
                    revealInFileExplorer(finalPath)
                  }, reportRejection)}
                  iconStart={{
                    icon: 'folder',
                    size: 'sm',
                    className: 'p-1',
                  }}
                >
                  Show in Folder
                </ActionButton>
              )}
              <ActionButton
                Element="button"
                onClick={() => {
                  settings.send({
                    type: 'Reset settings',
                    level: searchParamTab,
                  })
                }}
                iconStart={{
                  icon: 'refresh',
                  size: 'sm',
                  className: 'p-1 text-chalkboard-10',
                  bgClassName: 'bg-destroy-70',
                }}
              >
                Reset {capitaliseFC(searchParamTab)}-Level Settings
              </ActionButton>
            </div>
          </SettingsSection>
          <SettingsSection
            title="Layout"
            description="Reset to the default layout"
          >
            <ActionButton
              Element="button"
              onClick={layout.reset}
              iconStart={{
                icon: 'refresh',
                size: 'sm',
                className: 'p-1',
              }}
            >
              Reset Layout
            </ActionButton>
          </SettingsSection>
          <h2 id="settings-about" className="text-2xl mt-6 font-bold">
            About Design Studio
          </h2>
          <div className="text-sm mb-12">
            {APP_VERSION && <p>App version {APP_VERSION}. </p>}
            <div className="flex gap-2 flex-wrap my-4">
              {APP_VERSION && (
                <ActionButton
                  Element="externalLink"
                  to={getReleaseUrl()}
                  iconStart={{ icon: 'file', className: 'p-1' }}
                >
                  View version on GitHub
                </ActionButton>
              )}
              <ActionButton
                Element="button"
                onClick={() => {
                  window.electron?.appCheckForUpdates().catch(reportRejection)
                }}
                iconStart={{
                  icon: 'refresh',
                  size: 'sm',
                  className: 'p-1',
                }}
              >
                Check for Updates
              </ActionButton>
            </div>
            <p className="max-w-2xl mt-6">
              Don't see the feature you want? Check to see if it's on{' '}
              <a
                onClick={openExternalBrowserIfDesktop(
                  'https://zoo.dev/roadmap'
                )}
                href="https://zoo.dev/roadmap"
                target="_blank"
                rel="noopener noreferrer"
              >
                our roadmap
              </a>{' '}
              or reach out. Your feedback will help us prioritize what to build
              next.
            </p>
          </div>
        </div>
      </div>
    )
  }
)
