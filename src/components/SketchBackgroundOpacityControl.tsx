/** Shared background visibility control; its owner stores dimming rather than visibility. */
export function SketchBackgroundOpacityControl({
  dimming,
  onDimmingChange,
}: {
  dimming: number
  onDimmingChange: (dimming: number) => void
}) {
  const streamVisibilityPercent = Math.round((1 - dimming) * 100)
  return (
    <div className="px-2 py-1 border border-chalkboard-20 dark:border-chalkboard-80 rounded bg-chalkboard-10/80 dark:bg-chalkboard-100/80 backdrop-blur-sm">
      <div className="text-[10px] text-chalkboard-70 dark:text-chalkboard-40">
        Background Opacity
      </div>
      <input
        aria-label="Sketch background opacity"
        type="range"
        min="0"
        max="100"
        step="1"
        value={streamVisibilityPercent}
        onChange={(event) =>
          onDimmingChange((100 - Number(event.target.value)) / 100)
        }
        className="w-32 cursor-pointer"
      />
    </div>
  )
}
