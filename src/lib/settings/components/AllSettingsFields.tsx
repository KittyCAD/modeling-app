import {
  usePreferenceInputs,
  useZookeeperAccount,
} from '@src/lib/settings/components/usePreferences'
import {
  availableCategories,
  zookeeperPreferences,
  modelingGroups,
} from '@src/lib/settings/preferences'
import styles from './AllSettingsFields.module.css'
import { SimulationSettings } from '@src/lib/zookeeper/components/SimulationSettings'
import { ZookeeperSettings } from '@src/lib/zookeeper/components/ZookeeperSettings'
import { ActionButton } from '@src/components/ActionButton'
import { SettingsFieldInput } from '@src/lib/settings/components/SettingsFieldInput'
import { SettingsSection } from '@src/lib/settings/components/SettingsSection'
import { useApp } from '@src/lib/boot'
import { getSettingsFolderPaths } from '@src/lib/desktopFS'
import { isDesktop } from '@src/lib/isDesktop'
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
import { formatSettingsLabel } from '@src/lib/settings/settingsUtils'
import { reportRejection } from '@src/lib/trap'
import { capitaliseFC, toSync } from '@src/lib/utils'
import { fileOperationsMountsFacet } from '@src/registry/contracts/fileOperations'
import { APP_VERSION, getReleaseUrl } from '@src/routes/utils'
import type { ComponentType, ForwardedRef, ReactNode } from 'react'
import { forwardRef, useState } from 'react'
import { useSettingsNavigation } from '@src/lib/settings/SettingsNavigation'
import {
  categoryLabel,
  SettingsSectionsList,
} from '@src/lib/settings/components/SettingsSectionsList'

interface AllSettingsFieldsProps {
  personalPlugins?: ReactNode
  level: SettingsLevel | undefined
  projectPath: string | undefined
  projectReadOnly?: boolean
  RestartButton?: ComponentType<{ setting: Setting<unknown> }>
}

export const AllSettingsFields = forwardRef(
  (
    {
      personalPlugins,
      level: activeLevel,
      projectPath,
      projectReadOnly,
      RestartButton,
    }: AllSettingsFieldsProps,
    scrollRef: ForwardedRef<HTMLDivElement>
  ) => {
    const level = activeLevel ?? 'user'
    const app = useApp()
    const { accountId, token } = useZookeeperAccount()
    const { settings, layout } = app
    const { section, select } = useSettingsNavigation()
    const { context, hasFeature } = usePreferenceInputs()
    const canRevealSettingsFolder =
      level === 'project'
        ? canRevealPathInFileExplorer(
            projectPath,
            app.registry.get(fileOperationsMountsFacet)
          )
        : canRevealInFileExplorer()

    const visibleCategories = availableCategories(context, level, hasFeature)
    const categories = [
      ...visibleCategories.map(({ name }) => name),
      ...(level === 'user' ? ['zookeeper'] : []),
      ...(personalPlugins ? ['personalPlugins'] : []),
      'resets',
      'about',
    ]
    const target =
      section.target === 'workspaces' ? 'category-layout' : section.target
    const selected =
      (personalPlugins && target?.startsWith('personal.installed-')
        ? 'personalPlugins'
        : undefined) ??
      (level === 'user' &&
      zookeeperPreferences.some((item) => item.name === target)
        ? 'zookeeper'
        : undefined) ??
      categories.find((name) => target === sectionId(name)) ??
      visibleCategories.find(({ fields }) =>
        fields.some(([name]) => name === target)
      )?.name ??
      (categories.includes('app') ? 'app' : categories[0])

    // Keep the account-keyed editor alive after the first visit. Its file
    // watcher and unsaved draft belong to this dialog, even when hidden.
    const showInstructions = activeLevel === 'user' && selected === 'zookeeper'
    const [visitedInstructions, setVisitedInstructions] = useState(false)
    if (showInstructions && !visitedInstructions) setVisitedInstructions(true)

    const fields =
      visibleCategories.find(({ name }) => name === selected)?.fields ?? []

    function renderSetting([settingName, setting]: [string, Setting<unknown>]) {
      return (
        <SettingsSection
          stacked
          title={setting.title ?? formatSettingsLabel(settingName)}
          id={settingName}
          className={
            section.target === settingName
              ? 'bg-primary/5 dark:bg-chalkboard-90'
              : ''
          }
          key={`${selected}-${settingName}-${level}`}
          description={setting.description}
          settingHasChanged={setting[level] !== undefined}
          parentLevel={setting.getParentLevel(level)}
          onFallback={() =>
            settings.send({
              type: `set.${selected}.${settingName}`,
              data: {
                level,
                value: undefined,
              },
            } as SetEventTypes)
          }
        >
          <SettingsFieldInput
            category={selected}
            settingName={settingName}
            settingsLevel={level}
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
            select({ tab: level, target: sectionId(category) })
          }}
        />
        <div className="relative overflow-y-auto text-sm text-left">
          <div ref={scrollRef}>
            <fieldset
              disabled={level === 'project' && projectReadOnly}
              className="flex min-w-0 flex-col px-6 py-5"
            >
              <h2 id={sectionId(selected)} className="text-lg font-bold">
                {selected === 'about'
                  ? 'About Design Studio'
                  : categoryLabel(selected)}
              </h2>
              {selected === 'personalPlugins' && personalPlugins}
              {visitedInstructions && (
                <div className={styles.subsection} hidden={!showInstructions}>
                  {showInstructions && accountId && (
                    <SimulationSettings
                      key={accountId}
                      accountId={accountId}
                      token={token}
                    />
                  )}
                  <ZookeeperSettings
                    accountId={accountId}
                    files={app.fileOperations}
                  />
                </div>
              )}
              {!activeLevel || showInstructions ? null : selected ===
                'modeling' ? (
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
                  {selected === 'resets' && (
                    <>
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
                              variant="secondary"
                              size="sm"
                              Element="button"
                              onClick={toSync(async () => {
                                const paths =
                                  await getSettingsFolderPaths(projectPath)
                                const finalPath = paths[level]
                                if (!finalPath) {
                                  return new Error('finalPath undefined')
                                }
                                revealInFileExplorer(finalPath)
                              }, reportRejection)}
                              iconStart={{ icon: 'folder' }}
                            >
                              Show in Folder
                            </ActionButton>
                          )}
                          <ActionButton
                            variant="destructive"
                            size="sm"
                            Element="button"
                            onClick={() => {
                              settings.send({
                                type: 'Reset settings',
                                level,
                              })
                            }}
                            iconStart={{ icon: 'refresh' }}
                          >
                            Reset {capitaliseFC(level)}-Level Settings
                          </ActionButton>
                        </div>
                      </SettingsSection>
                      <SettingsSection
                        stacked
                        title="Layout"
                        description="Reset to the default layout"
                      >
                        <ActionButton
                          variant="secondary"
                          size="sm"
                          Element="button"
                          onClick={layout.reset}
                          iconStart={{ icon: 'refresh' }}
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
                            variant="secondary"
                            size="sm"
                            Element="externalLink"
                            to={getReleaseUrl()}
                            iconStart={{ icon: 'file' }}
                          >
                            View version on GitHub
                          </ActionButton>
                        )}
                        {isDesktop() && (
                          <ActionButton
                            variant="secondary"
                            size="sm"
                            Element="button"
                            onClick={() => {
                              window.electron
                                ?.appCheckForUpdates()
                                .catch(reportRejection)
                            }}
                            iconStart={{ icon: 'refresh' }}
                          >
                            Check for Updates
                          </ActionButton>
                        )}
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
