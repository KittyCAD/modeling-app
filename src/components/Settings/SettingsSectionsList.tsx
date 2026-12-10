import type { Feature } from '@kittycad/lib'
import { useApp } from '@src/lib/boot'
import type { SettingsLevel } from '@src/lib/settings/settingsTypes'
import {
  formatSettingsLabel,
  shouldHideSetting,
} from '@src/lib/settings/settingsUtils'
import { userFeaturesContextHas } from '@src/machines/userFeaturesMachine'
import type { SettingsPage } from '@src/registry/contracts/settingsPages'
import { Link } from 'react-router-dom'

interface SettingsSectionsListProps {
  searchParamTab: SettingsLevel
  scrollRef: React.RefObject<HTMLDivElement | null>
  pluginPages?: readonly SettingsPage[]
}

export function SettingsSectionsList({
  searchParamTab,
  scrollRef,
  pluginPages = [],
}: SettingsSectionsListProps) {
  const { settings, userFeatures } = useApp()
  const context = settings.useSettings()
  const userFeaturesContext = userFeatures.useContext()
  const hasFeature = (feature: Feature) =>
    userFeaturesContextHas(userFeaturesContext, feature, false)

  const visibleCategories = Object.entries(context).filter(
    ([_, categorySettings]) =>
      // Filter out categories that don't have any non-hidden settings
      Object.values(categorySettings).some(
        (setting) =>
          !shouldHideSetting(setting, searchParamTab, context, hasFeature)
      )
  )

  return (
    <div className="flex w-32 flex-col gap-3 pr-2 py-1 border-0 border-r border-r-chalkboard-20 dark:border-r-chalkboard-90">
      {visibleCategories.map(([category]) => (
        <button
          key={category}
          onClick={() =>
            scrollRef.current
              ?.querySelector(`#category-${category}`)
              ?.scrollIntoView({
                block: 'center',
                behavior: 'instant',
              })
          }
          className="capitalize text-left border-none px-1"
        >
          {formatSettingsLabel(category)}
        </button>
      ))}
      {pluginPages.length > 0 && (
        <nav
          aria-label="Community plugins"
          className="flex flex-col gap-2 px-1"
        >
          <span className="text-xs font-semibold text-2">
            Community plugins
          </span>
          {pluginPages.map((page) => (
            <Link
              key={page.id}
              className="break-words"
              to={`?tab=user#${encodeURIComponent(page.id)}`}
            >
              {page.title}
            </Link>
          ))}
        </nav>
      )}
      <button
        onClick={() =>
          scrollRef.current?.querySelector(`#settings-resets`)?.scrollIntoView({
            block: 'center',
            behavior: 'instant',
          })
        }
        className="capitalize text-left border-none px-1"
      >
        Resets
      </button>
      <button
        onClick={() =>
          scrollRef.current?.querySelector(`#settings-about`)?.scrollIntoView({
            block: 'center',
            behavior: 'instant',
          })
        }
        className="capitalize text-left border-none px-1"
      >
        About
      </button>
    </div>
  )
}
