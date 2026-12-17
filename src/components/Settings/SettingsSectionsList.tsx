import { CustomIcon, type CustomIconName } from '@src/components/CustomIcon'
import { formatSettingsLabel } from '@src/lib/settings/settingsUtils'

const categoryIcons: Record<string, CustomIconName> = {
  app: 'gear',
  debug: 'bug',
  modeling: 'model',
  textEditor: 'code',
  projects: 'folder',
  commandBar: 'command',
  layout: 'layout',
  meta: 'file',
  resets: 'refresh',
  about: 'questionMark',
}

interface SettingsSectionsListProps {
  categories: string[]
  selected: string
  onSelect: (category: string) => void
}

export function SettingsSectionsList({
  categories,
  selected,
  onSelect,
}: SettingsSectionsListProps) {
  return (
    <nav
      aria-label="Settings categories"
      className="my-2 ml-2 flex w-44 flex-col gap-1 overflow-y-auto rounded-lg bg-default dark:bg-2 p-2"
    >
      {categories.map((category) => (
        <button
          key={category}
          type="button"
          aria-current={selected === category ? 'true' : undefined}
          onClick={() => onSelect(category)}
          className={`flex items-center gap-2 m-0 px-2 py-1.5 border-none capitalize text-left text-sm focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${
            selected === category
              ? 'bg-primary/20 hover:bg-primary/20 font-medium'
              : 'hover:bg-primary/10'
          }`}
        >
          <CustomIcon
            name={categoryIcons[category] ?? 'settings'}
            aria-hidden="true"
            className="w-5 h-5 shrink-0"
          />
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
