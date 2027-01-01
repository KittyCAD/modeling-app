import { CustomIcon } from '@src/components/CustomIcon'

export function PrintButton({
  className,
  open,
}: {
  className: string
  open: () => void
}) {
  return (
    <button
      type="button"
      className={className}
      aria-label="Print"
      title="3D Printing with OrcaSlicer"
      data-testid="open-3d-printing"
      onClick={open}
    >
      <CustomIcon name="printer3d" className="h-4 w-4" aria-hidden="true" />
      <span className="hidden sm:inline">Print</span>
    </button>
  )
}
