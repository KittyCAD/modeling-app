import { ModifiedSettingButton } from '@src/lib/settings/components/ModifiedSettingButton'
import type { SettingsLevel } from '@src/lib/settings/settingsTypes'

interface SettingsSectionProps extends React.HTMLProps<HTMLDivElement> {
  scopeControl?: React.ReactNode
  stacked?: boolean
  title: string
  description?: string
  className?: string
  parentLevel?: SettingsLevel | 'default'
  onFallback?: () => void
  settingHasChanged?: boolean
  headingId?: string
  headingClassName?: string
}

export function SettingsSection({
  scopeControl,
  stacked = false,
  title,
  id,
  description,
  className = '',
  children,
  parentLevel,
  settingHasChanged,
  onFallback,
  headingId,
  headingClassName = 'text-sm font-medium capitalize',
}: SettingsSectionProps) {
  const resetLabel =
    parentLevel === 'user' ? 'Reset to user preference' : 'Reset to default'
  return (
    <section
      data-testid={id}
      id={id}
      className={`grid items-start ${
        stacked
          ? 'grid-cols-1 gap-1.5 pt-4 pb-[18px] border-b b-5 last:border-b-0'
          : 'grid-cols-2 gap-5 py-2'
      } ${className}`}
    >
      <div>
        <div className="flex items-center gap-2">
          <h2 id={headingId} className={headingClassName}>
            {title}
          </h2>
          {onFallback && parentLevel && settingHasChanged && (
            <ModifiedSettingButton
              title={title}
              resetLabel={resetLabel}
              onReset={onFallback}
            />
          )}
        </div>
        {scopeControl}
        {description && (
          <p className="mt-1 max-w-[78ch] text-xs text-2">{description}</p>
        )}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  )
}
