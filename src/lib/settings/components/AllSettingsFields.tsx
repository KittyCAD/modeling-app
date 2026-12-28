import {
  useSettingsPages,
  useZookeeperAccount,
} from '@src/lib/settings/components/usePreferences'
import {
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
import type { SettingsLevel } from '@src/lib/settings/settingsTypes'
import { formatSettingsLabel } from '@src/lib/settings/settingsUtils'
import { reportRejection } from '@src/lib/trap'
import { capitaliseFC, toSync } from '@src/lib/utils'
import { fileOperationsMountsFacet } from '@src/registry/contracts/fileOperations'
import { APP_VERSION, getReleaseUrl } from '@src/routes/utils'
import type { ComponentType, ForwardedRef } from 'react'
import { forwardRef, useState } from 'react'
import { useSettingsNavigation } from '@src/lib/settings/SettingsNavigation'
import {
  categoryLabel,
  SettingsSectionsList,
} from '@src/lib/settings/components/SettingsSectionsList'

interface AllSettingsFieldsProps {
  search?: React.ReactNode
  level: SettingsLevel | undefined
  projectPath: string | undefined
  projectReadOnly?: boolean
  RestartButton?: ComponentType<{ setting: Setting<unknown> }>
}

export const AllSettingsFields = forwardRef(
  (
    {
      search,
      level: activeLevel,
      projectPath,
      projectReadOnly,
      RestartButton,
    }: AllSettingsFieldsProps,
    scrollRef: ForwardedRef<HTMLDivElement>
  ) => {
    const level =
      activeLevel ?? (projectPath !== undefined ? 'project' : 'user')
    const app = useApp()
    const { accountId, token } = useZookeeperAccount()
    const { settings, layout } = app
    const { section, select } = useSettingsNavigation()
    const { categories: visibleCategories } = useSettingsPages(
      projectPath !== undefined
    )
    const canRevealSettingsFolder =
      level === 'project'
        ? canRevealPathInFileExplorer(
            projectPath,
            app.registry.get(fileOperationsMountsFacet)
          )
        : canRevealInFileExplorer()

    const general = [
      ...visibleCategories
        .filter((item) => !item.group)
        .map(({ name }) => name),
      'zookeeper',
      'keybindings',
      'plugins',
      'community',
      'resets',
      'about',
    ]
    const groups = [
      { label: '', items: general },
      {
        label: 'Core plugin settings',
        items: visibleCategories
          .filter((item) => item.group === 'plugins')
          .map((item) => item.name),
      },
      {
        label: 'Community plugin settings',
        items: visibleCategories
          .filter((item) => item.group === 'community')
          .map((item) => item.name),
      },
    ]
    const categories = groups.flatMap((group) => group.items)
    const label = (name: string) =>
      visibleCategories.find((item) => item.name === name)?.title ??
      categoryLabel(name)
    const target =
      section.target === 'workspaces' ? 'category-layout' : section.target
    const selected =
      (zookeeperPreferences.some((item) => item.name === target)
        ? 'zookeeper'
        : undefined) ??
      categories.find((name) => target === sectionId(name)) ??
      visibleCategories.find(({ name: category, fields }) =>
        fields.some(
          ([name]) => name === target || category + '.' + name === target
        )
      )?.name ??
      (categories.includes('app') ? 'app' : categories[0])

    // Keep the account-keyed editor alive after the first visit. Its file
    // watcher and unsaved draft belong to this dialog, even when hidden.
    const showInstructions = !!activeLevel && selected === 'zookeeper'
    const [visitedInstructions, setVisitedInstructions] = useState(false)
    if (showInstructions && !visitedInstructions) setVisitedInstructions(true)

    const fields =
      visibleCategories.find(({ name }) => name === selected)?.fields ?? []

    function renderSetting([settingName, setting]: [string, Setting<unknown>]) {
      const preferred =
        setting.hideOnLevel === 'project'
          ? 'user'
          : setting.hideOnLevel === 'user'
            ? 'project'
            : level
      return (
        <ScopedField
          key={`${selected}-${settingName}-${preferred}`}
          category={selected}
          name={settingName}
          setting={setting}
          preferred={preferred}
          projectPath={projectPath}
          projectReadOnly={projectReadOnly}
          RestartButton={RestartButton}
        />
      )
    }

    return (
      <>
        <SettingsSectionsList
          search={search}
          groups={groups}
          label={label}
          selected={activeLevel ? selected : (section.tab ?? selected)}
          onSelect={(category) => {
            if (
              category === 'keybindings' ||
              category === 'plugins' ||
              category === 'community'
            )
              select({ tab: category })
            else select({ tab: level, target: sectionId(category) })
          }}
        />
        <div
          hidden={!activeLevel}
          className="relative overflow-y-auto text-sm text-left"
        >
          <div ref={scrollRef}>
            <fieldset className="flex min-w-0 flex-col px-6 py-5">
              <h2 id={sectionId(selected)} className="text-lg font-bold">
                {selected === 'about' ? 'About Design Studio' : label(selected)}
              </h2>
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
                      {projectPath !== undefined && (
                        <label className="flex items-center gap-2 pt-4 text-sm">
                          Reset settings for
                          <select
                            className="studio-field px-2 py-1"
                            value={level}
                            onChange={(event) =>
                              select({
                                tab:
                                  event.target.value === 'project'
                                    ? 'project'
                                    : 'user',
                                target: sectionId('resets'),
                              })
                            }
                          >
                            <option value="user">User</option>
                            <option value="project">This project</option>
                          </select>
                        </label>
                      )}
                      <SettingsSection
                        stacked
                        title="Reset settings"
                        description={
                          level === 'project'
                            ? 'Remove overrides for this project and use your user preferences.'
                            : isDesktop()
                              ? 'Restore user defaults in the app data folder. Project overrides stay in place.'
                              : 'Restore user defaults in this browser. Project overrides stay in place.'
                        }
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
                            disabled={level === 'project' && projectReadOnly}
                            variant="destructive"
                            size="sm"
                            Element="button"
                            onClick={() => {
                              settings.store.reset(level)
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

/** A shared field has one editor. Changing the editing scope never writes an override. */
function ScopedField({
  category,
  name,
  setting,
  preferred,
  projectPath,
  projectReadOnly,
  RestartButton,
}: Omit<AllSettingsFieldsProps, 'level'> & {
  category: string
  name: string
  setting: Setting<unknown>
  preferred: SettingsLevel
}) {
  const { settings } = useApp()
  const { section } = useSettingsNavigation()
  const [level, setLevel] = useState(preferred)
  const target =
    section.target === category + '.' + name ? section.target : name
  const title = setting.title ?? formatSettingsLabel(name)
  const shared = projectPath !== undefined && !setting.hideOnLevel
  const locked = level === 'project' && projectReadOnly
  const overridden = setting.project !== undefined
  const legacyOverride = overridden && setting.hideOnLevel === 'project'
  return (
    <SettingsSection
      id={target}
      className={section.target === target ? 'bg-primary/5' : ''}
      scopeControl={
        projectPath !== undefined && (
          <div className="flex flex-wrap items-center gap-2 mt-1.5 text-xs text-2">
            {shared ? (
              <select
                aria-label={`Edit ${title} for`}
                className="studio-field px-2 py-1 text-xs"
                value={level}
                onChange={(event) =>
                  setLevel(
                    event.target.value === 'project' ? 'project' : 'user'
                  )
                }
              >
                <option value="user">User</option>
                <option value="project">This project</option>
              </select>
            ) : (
              <span>
                {legacyOverride
                  ? 'User default'
                  : level === 'user'
                    ? 'User only'
                    : 'Project only'}
              </span>
            )}
            {legacyOverride && (
              <>
                <span>Overridden in this project</span>
                <ActionButton
                  Element="button"
                  size="sm"
                  variant="secondary"
                  disabled={projectReadOnly}
                  onClick={() =>
                    settings.edit(`${category}.${name}`, 'project', undefined)
                  }
                >
                  Clear project override
                </ActionButton>
              </>
            )}
            {shared && (
              <span>
                {overridden
                  ? level === 'project'
                    ? 'Project override'
                    : 'Overridden in this project'
                  : 'Project uses user preference'}
              </span>
            )}
            {locked && <span>View only</span>}
          </div>
        )
      }
      stacked
      title={title}
      description={setting.description}
      settingHasChanged={!locked && setting[level] !== undefined}
      parentLevel={setting.getParentLevel(level)}
      onFallback={() => settings.edit(`${category}.${name}`, level, undefined)}
    >
      <fieldset disabled={locked} className="min-w-0">
        <SettingsFieldInput
          key={level}
          category={category}
          settingName={name}
          settingsLevel={level}
          setting={setting}
        />
        {RestartButton && <RestartButton setting={setting} />}
      </fieldset>
    </SettingsSection>
  )
}
