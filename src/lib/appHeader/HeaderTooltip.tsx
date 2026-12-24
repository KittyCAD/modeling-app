import Tooltip, { type TooltipProps } from '@src/components/Tooltip'

export function HeaderTooltip({
  children,
  position = 'bottom',
}: {
  children: string
  position?: TooltipProps['position']
}) {
  return (
    <Tooltip
      position={position}
      hoverDelayMs={450}
      wrapperClassName="!py-1"
      contentClassName="!rounded-[5px] !px-1.5 !py-0.5 text-xs font-normal !filter-none"
    >
      {children}
    </Tooltip>
  )
}
