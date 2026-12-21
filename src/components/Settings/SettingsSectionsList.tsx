import type { Feature } from '@kittycad/lib'
import { useApp } from '@src/lib/boot'
import type { SettingsLevel } from '@src/lib/settings/settingsTypes'
import {
  formatSettingsLabel,
  shouldHideSetting,
} from '@src/lib/settings/settingsUtils'
import { userFeaturesContextHas } from '@src/machines/userFeaturesMachine'

interface SettingsSectionsListProps {
  searchParamTab: SettingsLevel
  scrollRef: React.RefObject<HTMLDivElement | null>
}

export function SettingsSectionsList({
  searchParamTab,
  scrollRef,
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
          className="capitalize text-left border-none px-1 hover:bg-3/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
        >
          {formatSettingsLabel(category)}
        </button>
      ))}
      {searchParamTab === 'user' && (
        <button
          onClick={() =>
            scrollRef.current
              ?.querySelector('#category-zookeeper')
              ?.scrollIntoView({ block: 'start', behavior: 'instant' })
          }
          className="capitalize text-left border-none px-1"
        >
          Zookeeper
        </button>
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
