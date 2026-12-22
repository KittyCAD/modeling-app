import { CustomIcon } from '@src/components/CustomIcon'
import Tooltip from '@src/components/Tooltip'

export function ModifiedSettingButton({
  title,
  resetLabel,
  onReset,
}: {
  title: string
  resetLabel: string
  onReset: () => void
}) {
  return (
    <button
      type="button"
      aria-label={`${title} (modified). ${resetLabel}`}
      onClick={onReset}
      className="group/reset shrink-0 m-0 -ml-1 grid h-5 w-5 place-items-center border-none p-0 text-primary hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-primary"
    >
      <span
        aria-hidden="true"
        className="h-1.5 w-1.5 rounded-full bg-primary group-hover/reset:hidden"
      />
      <CustomIcon
        name="refresh"
        aria-hidden="true"
        className="hidden w-4 h-4 group-hover/reset:block"
      />
      <Tooltip position="right">Modified. {resetLabel}</Tooltip>
    </button>
  )
}
