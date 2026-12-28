import { pluginPages } from '@src/lib/settings/preferences'
import { capitaliseFC } from '@src/lib/utils'
import { CustomIcon, type CustomIconName } from '@src/components/CustomIcon'
import { formatSettingsLabel } from '@src/lib/settings/settingsUtils'

// CSS text-transform alone leaves a lowercase accessible name.
export function categoryLabel(category: string) {
  if (category === 'plugins' || category === 'community')
    return pluginPages[category]
  return formatSettingsLabel(category).split(' ').map(capitaliseFC).join(' ')
}

const categoryIcons: Record<string, CustomIconName> = {
  keybindings: 'keyboard',
  plugins: 'function',
  community: 'person',
  app: 'gear',
  debug: 'bug',
  modeling: 'model',
  textEditor: 'code',
  projects: 'folder',
  commandBar: 'command',
  layout: 'layout',
  meta: 'file',
  zookeeper: 'sparkles',
  resets: 'refresh',
  about: 'questionMark',
}

interface SettingsSectionsListProps {
  search?: React.ReactNode
  groups: { label: string; items: string[] }[]
  label: (category: string) => string
  selected: string
  onSelect: (category: string) => void
}

export function SettingsSectionsList({
  search,
  groups,
  label,
  selected,
  onSelect,
}: SettingsSectionsListProps) {
  return (
    <nav
      aria-label="Settings categories"
      className="flex flex-col gap-3 bg-2/50 border-r b-5 px-2 py-4 min-h-0"
    >
      <h1 className="px-2 text-lg font-semibold">Settings</h1>
      <div className="text-sm">{search}</div>
      <div className="flex flex-col gap-0.5 overflow-y-auto">
        {groups.map(
          (group) =>
            group.items.length > 0 && (
              <div key={group.label} className="flex flex-col gap-0.5">
                {group.label && (
                  <h2 className="px-2 mt-4 mb-1 text-xs font-semibold text-2">
                    {group.label}
                  </h2>
                )}
                {group.items.map((category) => (
                  <button
                    key={category}
                    type="button"
                    aria-current={selected === category ? 'true' : undefined}
                    onClick={() => onSelect(category)}
                    className={`rounded-md flex items-center gap-2 m-0 px-2 py-1.5 border-none text-left text-sm focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${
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
                    {label(category)}
                  </button>
                ))}
              </div>
            )
        )}
      </div>
    </nav>
  )
}
