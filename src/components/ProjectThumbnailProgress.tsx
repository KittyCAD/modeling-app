import { useSignals } from '@preact/signals-react/runtime'
import { Spinner } from '@src/components/Spinner'
import { isProjectThumbnailGenerating } from '@src/lib/projectThumbnailRevision'

export function ProjectThumbnailProgress({ path }: { path?: string }) {
  useSignals()
  if (!isProjectThumbnailGenerating(path)) return null
  return <ThumbnailProgress />
}

export function ThumbnailProgress() {
  return (
    <span
      role="status"
      aria-label="Updating thumbnail"
      className="pointer-events-none absolute inset-0 z-[1] grid place-items-center rounded-[inherit] bg-2/60 text-default backdrop-grayscale"
    >
      <Spinner
        aria-hidden="true"
        className="size-6 motion-reduce:[&>circle]:animate-none"
      />
    </span>
  )
}
