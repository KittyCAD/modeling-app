import styles from './AllSettingsFields.module.css'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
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
import { SettingsSectionsList } from '@src/components/Settings/SettingsSectionsList'

interface AllSettingsFieldsProps {
  searchParamTab: SettingsLevel
  projectPath: string | undefined
  projectReadOnly?: boolean
  RestartButton?: ComponentType<{ setting: Setting<unknown> }>
}

export const AllSettingsFields = forwardRef(
  (
    {
      searchParamTab,
      projectPath,
      projectReadOnly,
      RestartButton,
    }: AllSettingsFieldsProps,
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

    const visibleCategories = Object.entries(context).filter(
      ([category, fields]) =>
        category !== 'plugins' &&
        Object.values(fields).some(
          (setting) =>
            !shouldHideSetting(setting, searchParamTab, context, hasFeature)
        )
    )
    const categories = [
      ...visibleCategories.map(([name]) => name),
      'resets',
      'about',
    ]
    const target =
      location.hash === '#workspaces'
        ? 'category-layout'
        : decodeURIComponent(location.hash.slice(1))
    const selected =
      categories.find((name) => target === sectionId(name)) ??
      visibleCategories.find(([, fields]) =>
        Object.hasOwn(fields, target)
      )?.[0] ??
      (categories.includes('app') ? 'app' : categories[0])

    const categorySettings = visibleCategories.find(
      ([name]) => name === selected
    )?.[1]

    const fields = Object.entries(categorySettings ?? {}).filter(
      ([, setting]) =>
        shouldShowSettingInput(setting, searchParamTab, context, hasFeature)
    )

    function renderSetting([settingName, setting]: [string, Setting<unknown>]) {
      const parentValue = setting[setting.getParentLevel(searchParamTab)]
      return (
        <SettingsSection
          stacked
          title={setting.title ?? formatSettingsLabel(settingName)}
          id={settingName}
          className={
            location.hash === `#${settingName}`
              ? 'bg-primary/5 dark:bg-chalkboard-90'
              : ''
          }
          key={`${selected}-${settingName}-${searchParamTab}`}
          description={setting.description}
          settingHasChanged={
            setting[searchParamTab] !== undefined &&
            setting[searchParamTab] !== setting.getFallback(searchParamTab)
          }
          parentLevel={setting.getParentLevel(searchParamTab)}
          onFallback={() =>
            settings.send({
              type: `set.${selected}.${settingName}`,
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
            category={selected}
            settingName={settingName}
            settingsLevel={searchParamTab}
            setting={setting}
          />
          {RestartButton && <RestartButton setting={setting} />}
        </SettingsSection>
      )
    }

    return (
      <>
        <SettingsSectionsList
          categories={categories}
          selected={selected}
          onSelect={(category) => {
            void navigate(
              { search: location.search, hash: sectionId(category) },
              { replace: true }
            )
          }}
        />
        <div
          key={selected}
          className="relative overflow-y-auto text-sm text-left"
        >
          <div ref={scrollRef}>
            <fieldset
              disabled={searchParamTab === 'project' && projectReadOnly}
              className="flex min-w-0 flex-col px-6 py-5"
            >
              <h2
                id={sectionId(selected)}
                className="text-lg capitalize font-bold"
              >
                {selected === 'about'
                  ? 'About Design Studio'
                  : formatSettingsLabel(selected)}
              </h2>
              {selected === 'modeling' ? (
                modelingGroups(fields).map(({ title, entries }) => (
                  <section
                    key={title}
                    aria-label={title}
                    className="mt-8 first-of-type:mt-4"
                  >
                    <h3 className="pl-3 text-[15px] leading-6 font-semibold">
                      {title}
                    </h3>
                    <div className={styles.subsection}>
                      {entries.map(renderSetting)}
                    </div>
                  </section>
                ))
              ) : (
                <div className={styles.subsection}>
                  {fields.map(renderSetting)}
                  {selected === 'layout' &&
                    searchParamTab === 'user' &&
                    workspaceLibrary && (
                      <WorkspaceSettings library={workspaceLibrary} />
                    )}
                  {selected === 'resets' && (
                    <>
                      <SettingsSection
                        stacked
                        title="Onboarding"
                        description="Replay the onboarding process"
                      >
                        <ActionButton
                          Element="button"
                          aria-busy={isOnboardingStartPending}
                          disabled={isOnboardingStartPending}
                          onClick={() => {
                            void restartOnboarding().catch(
                              reportOnboardingStartFailure
                            )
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
                        stacked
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
                                const paths =
                                  await getSettingsFolderPaths(projectPath)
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
                        stacked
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
                    </>
                  )}
                  {selected === 'about' && (
                    <div className="pt-4 text-sm mb-12">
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
                            window.electron
                              ?.appCheckForUpdates()
                              .catch(reportRejection)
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
                        or reach out. Your feedback will help us prioritize what
                        to build next.
                      </p>
                    </div>
                  )}
                </div>
              )}
            </fieldset>
          </div>
        </div>
      </>
    )
  }
)

function sectionId(category: string) {
  return category === 'resets' || category === 'about'
    ? `settings-${category}`
    : `category-${category}`
}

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
}

function modelingGroups(fields: [string, Setting<unknown>][]) {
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
